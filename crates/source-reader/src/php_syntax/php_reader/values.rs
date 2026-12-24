//! Reads the values of a PHP file: its arrays, its reads and what its operators return.

use tree_sitter::Node;

use super::declarations::is_name_kind;
use super::texts::to_unquoted_text;
use super::{ChildReading, OpenNode, PhpReader};
use crate::php_syntax::facts::{
    CONSTANT_EXPRESSION, FactId, MAXIMUM_LIST_VALUES, NO_FACT, PhpExpression, TRUE_TEXT, UNKNOWN_EXPRESSION,
};
use crate::php_syntax::node_kinds::{PHP_FIELDS, PhpKind, to_field};
use crate::php_syntax::written_names::NameKind;
use crate::read_result::to_line_number;
use crate::syntax_tree::to_line;

/// Lists the variables that hold values of the request.
const REQUEST_VARIABLES: [&str; 6] = ["_GET", "_POST", "_REQUEST", "_COOKIE", "_FILES", "_SERVER"];

/// Lists the variables that only a page reads outside every function.
const PAGE_VARIABLES: [&str; 4] = ["_GET", "_POST", "_REQUEST", "_FILES"];

/// Lists the variables of a request that also hold values of the server itself.
const SERVER_VARIABLES: [&str; 2] = ["_FILES", "_SERVER"];

/// Lists the keys whose values the server writes itself, such as its own paths and the path of an uploaded file.
const SERVER_KEYS: [&str; 10] = [
    "DOCUMENT_ROOT",
    "HTTPS",
    "REMOTE_ADDR",
    "REQUEST_TIME",
    "REQUEST_TIME_FLOAT",
    "SCRIPT_FILENAME",
    "SCRIPT_NAME",
    "SERVER_ADDR",
    "SERVER_PORT",
    "tmp_name",
];

/// Names the item of `pathinfo` that holds the folder of a path.
const FOLDER_KEY: &str = "dirname";

/// Limits the values of one choice.
const MAXIMUM_CHOICES: usize = 8;

/// Lists the casts that keep the value as it is. Any other cast gives a number or a truth value.
const VALUE_CASTS: [&str; 4] = ["string", "binary", "array", "object"];

impl<'source, 'tree> PhpReader<'source, 'tree> {
    /// Returns the name of a variable with no `$`.
    pub(super) fn to_variable_name(&self, variable_node: Node<'tree>) -> &'source str {
        self.node_text(variable_node).trim_start_matches('$')
    }

    /// Returns the value of a child. Names, variables and literals get their value here, because many are never read.
    pub(super) fn child_value(&mut self, child_reading: &ChildReading<'tree>) -> FactId {
        match child_reading.kind {
            PhpKind::Variable => self.read_variable(child_reading.node),
            PhpKind::Name | PhpKind::LongName => self.read_named_constant(child_reading.node),
            PhpKind::OwnScope => self.class_value(child_reading),
            PhpKind::Text => self.read_known_text(child_reading.node),
            // keep a short number, because it can count folders, as in `dirname(__DIR__, 2)`
            PhpKind::Number if self.node_text(child_reading.node).len() == 1 => {
                let name_id = self.fact_builder.intern(self.node_text(child_reading.node));
                self.fact_builder.share_expression(PhpExpression::Text(name_id))
            }
            PhpKind::Number | PhpKind::Constant => CONSTANT_EXPRESSION,
            // return no value for a node that holds a list
            PhpKind::Arguments | PhpKind::Sequence | PhpKind::ListPattern => UNKNOWN_EXPRESSION,
            _ => child_reading.value,
        }
    }

    /// Returns the value of the last child from an index on, or none if there is no such child.
    pub(super) fn last_value(&mut self, child_readings: &[ChildReading<'tree>], first_index: usize) -> FactId {
        let later_children = child_readings.get(first_index..).unwrap_or_default();
        later_children
            .last()
            .map_or(NO_FACT, |child_reading| self.child_value(child_reading))
    }

    /// Returns the value of a variable at the walk's position.
    fn read_variable(&mut self, variable_node: Node<'tree>) -> FactId {
        // return no object for `$this` outside every type
        let variable_name = self.to_variable_name(variable_node);
        let type_id = self.current_type();
        if variable_name == "this" && type_id == NO_FACT {
            return UNKNOWN_EXPRESSION;
        }
        if variable_name == "this" {
            return self.fact_builder.share_expression(PhpExpression::OwnObject(type_id));
        }

        // return one shared value for every place that reads the request
        if REQUEST_VARIABLES.contains(&variable_name) {
            // mark a file whose own code reads the request as a page
            if self.open_functions.is_empty() && type_id == NO_FACT && PAGE_VARIABLES.contains(&variable_name) {
                let request_line = &mut self.fact_builder.file_facts.request_line;
                request_line.get_or_insert(to_line_number(to_line(variable_node)));
            }
            let has_server_keys = SERVER_VARIABLES.contains(&variable_name);
            let request_value = PhpExpression::RequestValue { has_server_keys };
            return self.fact_builder.share_expression(request_value);
        }

        // read what the code put into the variable
        if let Some(variable_value) = self.scoped_variables.find_variable(variable_name) {
            return variable_value;
        }

        // find a shared database, which the file's own code reaches with no `global` statement
        let shared_database = self
            .open_functions
            .is_empty()
            .then(|| self.find_shared_database(variable_name));
        shared_database.flatten().unwrap_or(UNKNOWN_EXPRESSION)
    }

    /// Returns the value of a constant that belongs to no class.
    fn read_named_constant(&mut self, name_node: Node<'tree>) -> FactId {
        // compare the names of PHP in upper case, because PHP ignores their letter case
        let constant_name = self.node_text(name_node);
        let name_expression = match constant_name.to_ascii_uppercase().as_str() {
            "__DIR__" => PhpExpression::OwnFolder,
            "__FILE__" => PhpExpression::OwnPath,
            "__CLASS__" => PhpExpression::OwnClass(self.current_type()),
            _ => {
                let name_ids = self.resolve_name(NameKind::Constant, constant_name);
                PhpExpression::ConstantName {
                    constant_name: name_ids.name_id,
                    namespace_name: name_ids.namespace_id,
                }
            }
        };
        self.fact_builder.share_expression(name_expression)
    }

    /// Returns the class that a name, `self`, `static`, `parent` or a value stands for.
    pub(super) fn class_value(&mut self, child_reading: &ChildReading<'tree>) -> FactId {
        if !is_name_kind(child_reading.kind) && child_reading.kind != PhpKind::OwnScope {
            return self.child_value(child_reading);
        }

        // resolve the three words for the class around the code or for its parent
        let class_name = self.node_text(child_reading.node);
        let is_class_word = |class_word: &str| class_name.eq_ignore_ascii_case(class_word);
        let class_expression = if is_class_word("self") || is_class_word("static") {
            PhpExpression::OwnClass(self.current_type())
        } else if is_class_word("parent") {
            PhpExpression::ParentClass(self.current_type())
        } else {
            // link the file to the class of any other name
            let class_id = self.intern_class(class_name);
            self.fact_builder.add_class_name(class_id);
            PhpExpression::ClassName(class_id)
        };
        self.fact_builder.share_expression(class_expression)
    }

    /// Returns the value that a node makes of the values of its children, such as a text, a choice or an array.
    pub(super) fn read_value(&mut self, open_node: &OpenNode<'tree>, child_readings: &[ChildReading<'tree>]) -> FactId {
        match open_node.kind {
            PhpKind::Wrapper => child_readings
                .last()
                .map_or(UNKNOWN_EXPRESSION, |child_reading| self.child_value(child_reading)),
            PhpKind::Binary => self.read_binary(open_node.node, child_readings),
            PhpKind::Unary => CONSTANT_EXPRESSION,
            PhpKind::Cast => self.read_cast(child_readings),
            PhpKind::Conditional => {
                // choose between the last two parts. `a ?: b` has no middle one
                let first_choice_index = child_readings.len().saturating_sub(2);
                let choice_values: Vec<FactId> = child_readings[first_choice_index..]
                    .iter()
                    .map(|child_reading| self.child_value(child_reading))
                    .collect();
                self.add_choice(&choice_values)
            }

            // choose between the arms of a `match`
            PhpKind::MatchArms => {
                let choice_values: Vec<FactId> = child_readings
                    .iter()
                    .map(|child_reading| self.child_value(child_reading))
                    .collect();
                self.add_choice(&choice_values)
            }

            // take the choice between the arms as the value of the `match`
            PhpKind::Match => child_readings
                .last()
                .map_or(UNKNOWN_EXPRESSION, |arms_child| arms_child.value),
            PhpKind::MixedText => self.read_mixed_text(child_readings),
            PhpKind::Array => self.read_array(child_readings),
            PhpKind::Argument => self.read_argument(child_readings),
            PhpKind::Spread => {
                let list_value = child_readings
                    .last()
                    .map_or(UNKNOWN_EXPRESSION, |child_reading| self.child_value(child_reading));
                self.fact_builder.share_expression(PhpExpression::Spread(list_value))
            }
            PhpKind::Subscript => self.read_subscript(child_readings),
            PhpKind::ClassConstant => self.read_class_constant(child_readings),
            _ => UNKNOWN_EXPRESSION,
        }
    }

    /// Returns what an operator between two values gives.
    fn read_binary(&mut self, binary_node: Node<'tree>, child_readings: &[ChildReading<'tree>]) -> FactId {
        let [left_child, .., right_child] = child_readings else {
            return UNKNOWN_EXPRESSION;
        };

        // read an operator whose result can be more than a number
        let operator_text =
            to_field(binary_node, PHP_FIELDS.operator).map_or("", |operator_node| self.node_text(operator_node));
        if let Some(operator_value) = self.read_operator(operator_text, left_child, right_child) {
            return operator_value;
        }

        // give up on `|>`, which passes the value on to a function that the reader does not follow
        if operator_text == "|>" {
            return UNKNOWN_EXPRESSION;
        }

        // return a number or a truth value for any other operator. `instanceof` names a class
        if operator_text.eq_ignore_ascii_case("instanceof") {
            self.class_value(right_child);
        }
        CONSTANT_EXPRESSION
    }

    /// Returns the value of a cast.
    fn read_cast(&mut self, child_readings: &[ChildReading<'tree>]) -> FactId {
        let [type_child, .., value_child] = child_readings else {
            return UNKNOWN_EXPRESSION;
        };

        // keep the value of a cast to a text or an array
        let cast_name = self.node_text(type_child.node);
        let mut value_casts = VALUE_CASTS.iter();
        if value_casts.any(|cast_type| cast_name.eq_ignore_ascii_case(cast_type)) {
            self.child_value(value_child)
        } else {
            CONSTANT_EXPRESSION
        }
    }

    /// Returns one value for several that the code chooses from. A choice inside a choice adds its own values. Past the
    /// limit, a value that can change takes the place of one that the code writes itself.
    pub(super) fn add_choice(&mut self, choice_values: &[FactId]) -> FactId {
        let mut known_choices: Vec<FactId> = Vec::new();
        for choice_value in choice_values {
            // keep each value once
            for inner_choice in self.fact_builder.file_facts.list_choices(choice_value) {
                if known_choices.contains(inner_choice) {
                    continue;
                }

                // add the value while there are few choices
                if known_choices.len() < MAXIMUM_CHOICES {
                    known_choices.push(*inner_choice);
                    continue;
                }

                // look for a written value only if the new one is none
                let file_facts = &self.fact_builder.file_facts;
                let is_written_value = |choice_value: &FactId| file_facts.expression(*choice_value).is_written();
                let mut changeable_choices = known_choices.iter_mut();
                let written_choice = changeable_choices.rfind(|choice_value| is_written_value(choice_value));

                // replace a written value with one that can change: the unknown value or a value of the request
                if let Some(written_choice) = written_choice.filter(|_| !is_written_value(inner_choice)) {
                    *written_choice = *inner_choice;
                }
            }
        }

        // return a single value as it is
        if let [only_choice] = known_choices[..] {
            return only_choice;
        }
        let choice_list = self.fact_builder.file_facts.add_list(&known_choices);
        self.fact_builder.add_expression(PhpExpression::Choice(choice_list))
    }

    /// Returns a part of a value. A part of an unknown value is unknown too.
    pub(super) fn add_value_part(&mut self, part_expression: PhpExpression, whole_value: FactId) -> FactId {
        if whole_value == UNKNOWN_EXPRESSION {
            return UNKNOWN_EXPRESSION;
        }
        self.fact_builder.add_expression(part_expression)
    }

    /// Returns an array from its keys and values. If every item is unknown, one of them stands for all.
    pub(super) fn add_array(&mut self, array_items: &[FactId]) -> FactId {
        // keep only the first key and value of an array with no known item
        let has_known_item = array_items.iter().any(|item_value| *item_value != UNKNOWN_EXPRESSION);
        let first_item = array_items.get(..2).unwrap_or_default();
        let kept_items = if has_known_item {
            array_items
        } else {
            first_item
        };

        // keep the items as a list, and let the array hold its index
        let item_list = self.fact_builder.file_facts.add_list(kept_items);
        self.fact_builder.add_expression(PhpExpression::Array(item_list))
    }

    /// Returns the value of an array. An array past the limit ends with a value that can change.
    fn read_array(&mut self, child_readings: &[ChildReading<'tree>]) -> FactId {
        let mut array_items = Vec::new();
        for item_child in child_readings {
            if item_child.kind != PhpKind::ArrayItem {
                continue;
            }

            // stop at the limit
            if array_items.len() >= MAXIMUM_LIST_VALUES {
                array_items.extend([UNKNOWN_EXPRESSION, UNKNOWN_EXPRESSION]);
                break;
            }

            // add the key and the value. an item with no key has the unknown value as its key
            array_items.extend([item_child.key, item_child.value]);
        }
        self.add_array(&array_items)
    }

    /// Returns the key and the value of an array's item.
    pub(super) fn read_array_item(&mut self, child_readings: &[ChildReading<'tree>]) -> (FactId, FactId) {
        match child_readings {
            [value_child] => (UNKNOWN_EXPRESSION, self.child_value(value_child)),

            // read `'allowed_classes' => true` as an option that is turned on. any other number or truth value has no
            // text
            [key_child, .., value_child] if self.node_text(value_child.node).eq_ignore_ascii_case("true") => {
                (self.child_value(key_child), self.fact_builder.add_text(TRUE_TEXT))
            }
            [key_child, .., value_child] => (self.child_value(key_child), self.child_value(value_child)),
            [] => (UNKNOWN_EXPRESSION, UNKNOWN_EXPRESSION),
        }
    }

    /// Returns the value of an argument. A label names the parameter.
    fn read_argument(&mut self, child_readings: &[ChildReading<'tree>]) -> FactId {
        match child_readings {
            // read the label and the value. a constant with no label is the only child
            [label_child, value_child] if label_child.kind == PhpKind::Name => {
                let argument_name = self.fact_builder.intern(self.node_text(label_child.node));
                let argument_value = self.child_value(value_child);
                self.fact_builder.add_expression(PhpExpression::NamedArgument {
                    argument_name,
                    argument_value,
                })
            }
            _ => child_readings
                .last()
                .map_or(UNKNOWN_EXPRESSION, |child_reading| self.child_value(child_reading)),
        }
    }

    /// Returns the value at one index of an array. A part of a request is a value of the request, unless the server
    /// sets it.
    fn read_subscript(&mut self, child_readings: &[ChildReading<'tree>]) -> FactId {
        let list_value = child_readings
            .first()
            .map_or(UNKNOWN_EXPRESSION, |child_reading| self.child_value(child_reading));

        // take each uploaded file of a loop as the list of files, because it has the same keys
        let file_facts = &self.fact_builder.file_facts;
        let request_value = match file_facts.expression(list_value) {
            PhpExpression::ItemOf(request_value) => request_value,
            _ => list_value,
        };

        // return a fixed value for a key that the server writes
        let is_quoted_child =
            |child_reading: &&ChildReading| matches!(child_reading.kind, PhpKind::Text | PhpKind::MixedText);
        let quoted_key = child_readings.get(1).filter(is_quoted_child);
        let key_text = quoted_key.map_or("", |child_reading| to_unquoted_text(self.node_text(child_reading.node)));
        if SERVER_KEYS.contains(&key_text) && self.has_server_keys(request_value) {
            return CONSTANT_EXPRESSION;
        }

        // return the request value for every other part, because a visitor sends it
        if matches!(file_facts.expression(list_value), PhpExpression::RequestValue { .. }) {
            return list_value;
        }

        // read `pathinfo($path)['dirname']` as the folder of the path
        if let PhpExpression::FunctionCall {
            function_name,
            argument_list,
            ..
        } = file_facts.expression(list_value)
            && key_text == FOLDER_KEY
        {
            // leave out every other function
            let function_text = self.fact_builder.name_text(function_name);
            if function_text.eq_ignore_ascii_case("pathinfo") {
                return self.add_folder_of_path(argument_list);
            }
        }

        // look for the item in the array. only a key in quotes is known, and a backslash can write any character
        let known_key = quoted_key.filter(|_| !key_text.contains('\\'));
        let item_key = known_key.map_or(UNKNOWN_EXPRESSION, |child_reading| self.child_value(child_reading));
        self.find_list_item(list_value, item_key)
    }

    /// Returns the value of `Order::class`, of a constant or of a case.
    fn read_class_constant(&mut self, child_readings: &[ChildReading<'tree>]) -> FactId {
        let [class_child, .., name_child] = child_readings else {
            return UNKNOWN_EXPRESSION;
        };

        // give up on `$order::class`, the name of a class that only the running code knows
        let class_value = self.class_value(class_child);
        let constant_name = self.node_text(name_child.node);
        let is_written_class = is_name_kind(class_child.kind) || class_child.kind == PhpKind::OwnScope;
        let is_class_name = constant_name.eq_ignore_ascii_case("class");
        if class_value == UNKNOWN_EXPRESSION || (is_class_name && !is_written_class) {
            return UNKNOWN_EXPRESSION;
        }

        // read any other name as a constant or a case of the class
        if is_class_name {
            return class_value;
        }
        let constant_name = self.fact_builder.intern(constant_name);
        self.fact_builder.share_expression(PhpExpression::ClassConstant {
            class_value,
            constant_name,
        })
    }
}
