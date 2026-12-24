//! Reads the assignments of a PHP file: what its variables and its properties hold.

use tree_sitter::Node;

use super::{ChildReading, OpenNode, PhpReader};
use crate::php_syntax::facts::{CONSTANT_EXPRESSION, FactId, NO_FACT, PhpExpression, UNKNOWN_EXPRESSION};
use crate::php_syntax::node_kinds::{PHP_FIELDS, PhpKind, to_field, to_php_kind};
use crate::php_syntax::written_names::is_method_name;
use crate::syntax_tree::{SyntaxWalk, WalkStep, list_syntax_children};

/// Lists the methods that return what a request holds, as a list with a name for each value.
const REQUEST_LIST_METHODS: [&str; 9] = [
    "all",
    "except",
    "getParsedBody",
    "getQueryParams",
    "only",
    "post",
    "query",
    "toArray",
    "validated",
];

/// Lists the functions that write into the variable or the property that they get, with the argument's index.
const WRITING_FUNCTIONS: [(&str, usize); 10] = [
    ("array_push", 0),
    ("array_unshift", 0),
    ("array_splice", 0),
    ("array_walk", 0),
    ("array_walk_recursive", 0),
    ("exec", 1),
    ("parse_str", 1),
    ("mb_parse_str", 1),
    ("preg_match", 2),
    ("preg_match_all", 2),
];

/// Lists the writing functions that only add their later arguments to the list.
const ADDING_FUNCTIONS: [&str; 2] = ["array_push", "array_unshift"];

/// Lists the words for the class around the code before `::`.
const OWN_CLASS_WORDS: [&str; 2] = ["self", "static"];

impl<'source, 'tree> PhpReader<'source, 'tree> {
    /// Reads an assignment and returns the assigned value.
    pub(super) fn read_assignment(
        &mut self,
        open_node: &OpenNode<'tree>,
        child_readings: &[ChildReading<'tree>],
    ) -> FactId {
        let [target_child, .., value_child] = child_readings else {
            return UNKNOWN_EXPRESSION;
        };

        // read the assigned value. an assignment is a value too, as in `while ($row = $rows->next())`
        let assigned_value = if open_node.kind == PhpKind::Assignment {
            self.child_value(value_child)
        } else {
            self.read_operator_assignment(open_node.node, target_child, value_child)
        };
        self.assign_value(target_child.node, assigned_value);
        assigned_value
    }

    /// Returns the value of an assignment such as `$sql .= ' limit 10'`.
    fn read_operator_assignment(
        &mut self,
        assignment_node: Node<'tree>,
        target_child: &ChildReading<'tree>,
        value_child: &ChildReading<'tree>,
    ) -> FactId {
        let operator_text =
            to_field(assignment_node, PHP_FIELDS.operator).map_or("", |operator_node| self.node_text(operator_node));
        let operator_text = operator_text.strip_suffix('=').unwrap_or(operator_text);
        self.read_operator(operator_text, target_child, value_child)
            .unwrap_or(CONSTANT_EXPRESSION)
    }

    /// Returns what an operator gives if that can be more than a number or a truth value.
    pub(super) fn read_operator(
        &mut self,
        operator_text: &str,
        left_child: &ChildReading<'tree>,
        right_child: &ChildReading<'tree>,
    ) -> Option<FactId> {
        match operator_text {
            "." => {
                let text_parts = [self.read_text_part(left_child), self.read_text_part(right_child)];
                Some(self.fact_builder.join_text_parts(&text_parts))
            }

            // choose between both sides. the right one counts only if the left one has no value
            "??" => {
                let choice_values = [self.child_value(left_child), self.child_value(right_child)];
                Some(self.add_choice(&choice_values))
            }
            "+" => Some(self.read_sum(left_child, right_child)),

            // choose between two texts, which give a text. a number or a constant such as a flag on one side gives a
            // number
            "|" | "&" | "^" => {
                let read_operands = [left_child, right_child]
                    .map(|child_reading| (child_reading.kind, self.child_value(child_reading)));
                let file_facts = &self.fact_builder.file_facts;
                let has_number = read_operands.iter().any(|(operand_kind, operand_value)| {
                    let is_flag = matches!(
                        file_facts.expression(*operand_value),
                        PhpExpression::Constant
                            | PhpExpression::ConstantName { .. }
                            | PhpExpression::ClassConstant { .. }
                    );
                    *operand_kind == PhpKind::Number || is_flag
                });
                (!has_number).then(|| self.add_choice(&read_operands.map(|(_, operand_value)| operand_value)))
            }
            _ => None,
        }
    }

    /// Returns the value of `+`, which is a list of the items of both sides or a number.
    fn read_sum(&mut self, left_child: &ChildReading<'tree>, right_child: &ChildReading<'tree>) -> FactId {
        let operand_values = [self.child_value(left_child), self.child_value(right_child)];
        let is_array = |operand_value: &FactId| {
            matches!(
                self.fact_builder.file_facts.expression(*operand_value),
                PhpExpression::Array(_)
            )
        };

        // look for a list on either side. the facts do not tell `$_GET` from `$_GET['count']`, so a sum of either is a
        // list unless one side is a number
        let has_number = [left_child, right_child]
            .iter()
            .any(|child_reading| child_reading.kind == PhpKind::Number)
            || operand_values.contains(&CONSTANT_EXPRESSION);
        let can_be_list = |operand_value: &FactId| {
            self.fact_builder.uses_request_value(*operand_value) || self.returns_request_list(*operand_value)
        };

        // return a number for every other sum
        if !operand_values.iter().any(is_array) && (has_number || !operand_values.iter().any(can_be_list)) {
            return CONSTANT_EXPRESSION;
        }

        // spread both lists into a new one
        let [left_items, right_items] =
            operand_values.map(|list_value| self.fact_builder.share_expression(PhpExpression::Spread(list_value)));
        self.add_array(&[UNKNOWN_EXPRESSION, left_items, UNKNOWN_EXPRESSION, right_items])
    }

    /// Says whether a value is a call such as `$request->all()`.
    fn returns_request_list(&self, list_value: FactId) -> bool {
        match self.fact_builder.file_facts.expression(list_value) {
            PhpExpression::Call { method_name, .. } => {
                is_method_name(self.fact_builder.name_text(method_name), &REQUEST_LIST_METHODS)
            }
            _ => false,
        }
    }

    /// Gives a variable, a property or an item of a list its value.
    pub(super) fn assign_value(&mut self, target_node: Node<'tree>, assigned_value: FactId) {
        match to_php_kind(target_node) {
            PhpKind::Variable => self.assign_variable(self.to_variable_name(target_node), assigned_value),

            // take the variable out of a reference such as `&$order`
            PhpKind::Wrapper => {
                if let Some(variable_node) = target_node.named_child(0)
                    && to_php_kind(variable_node) == PhpKind::Variable
                {
                    self.assign_variable(self.to_variable_name(variable_node), assigned_value);
                }
            }

            // only the class around the code keeps what its properties hold
            PhpKind::MemberRead | PhpKind::StaticRead => {
                if let Some((owner_type, property_name)) = self.find_own_property(target_node, assigned_value) {
                    self.fact_builder
                        .assign_property(owner_type, property_name, assigned_value);
                }
            }

            // change the list that holds the item
            PhpKind::Subscript => {
                if let Some(list_node) = target_node.named_child(0) {
                    self.add_list_item(list_node, target_node.named_child(1), assigned_value);
                }
            }
            PhpKind::ListPattern => self.assign_pattern(target_node, assigned_value),
            _ => {}
        }
    }

    /// Gives every part of a list such as `[$first, [$this->second]]` one value of the assigned list.
    fn assign_pattern(&mut self, pattern_node: Node<'tree>, assigned_list: FactId) {
        let element_value = self.add_value_part(PhpExpression::Element(assigned_list), assigned_list);
        let mut syntax_walk = SyntaxWalk::new(pattern_node);
        while let Some(walk_step) = syntax_walk.next() {
            let WalkStep::Enter(syntax_node) = walk_step else {
                continue;
            };

            // give each part a value, also in a list inside the list
            let is_assigned_part = matches!(
                to_php_kind(syntax_node),
                PhpKind::Variable | PhpKind::MemberRead | PhpKind::StaticRead | PhpKind::Subscript
            );
            if is_assigned_part {
                self.assign_value(syntax_node, element_value);
                syntax_walk.skip_node();
            }
        }
    }

    /// Gives a variable its value.
    fn assign_variable(&mut self, variable_name: &'source str, assigned_value: FactId) {
        let doc_comment_type = self.scoped_variables.doc_comment_type(variable_name);
        let variable_value = self.join_declared_type(doc_comment_type, assigned_value);
        self.scoped_variables.set_variable(variable_name, variable_value);
    }

    /// Finds the property of the object or the class around the code that gets a value. Returns its type and its name.
    /// Lists the property of any other object or class instead.
    pub(super) fn find_own_property(
        &mut self,
        member_node: Node<'tree>,
        given_value: FactId,
    ) -> Option<(FactId, FactId)> {
        let object_text = self.node_text(member_node.named_child(0)?);
        let name_node = to_field(member_node, PHP_FIELDS.name)?;

        // look for the object or the class around the code before the name
        let member_kind = to_php_kind(member_node);
        let is_own_property = match member_kind {
            PhpKind::MemberRead => object_text == "$this",
            PhpKind::StaticRead => {
                let type_name = self.open_types.last().and_then(|open_type| open_type.name);
                let mut own_class_words = OWN_CLASS_WORDS.iter();
                Some(object_text) == type_name
                    || own_class_words.any(|class_word| object_text.eq_ignore_ascii_case(class_word))
            }
            _ => return None,
        };

        // read the name of the property. `$this->$name` can write any property of the type
        let owner_type = self.current_type();
        let property_name = match (member_kind, to_php_kind(name_node)) {
            (PhpKind::MemberRead, PhpKind::Name) => self.node_text(name_node),
            (PhpKind::StaticRead, PhpKind::Variable) => self.to_variable_name(name_node),
            _ => {
                let own_type = self.fact_builder.file_facts.types.get_mut(owner_type as usize);
                if let Some(own_type) = own_type.filter(|_| is_own_property) {
                    own_type.can_write_any_property = true;
                }
                return None;
            }
        };

        // return the own property, which code outside every type does not have
        let property_name_id = self.fact_builder.intern(property_name);
        if is_own_property {
            return (owner_type != NO_FACT).then_some((owner_type, property_name_id));
        }
        self.list_changed_property(property_name_id, given_value, member_kind == PhpKind::MemberRead);
        None
    }

    /// Lists a property that the code sets on another object or class, as in `$tool->path = $path`.
    fn list_changed_property(&mut self, property_name: FactId, given_value: FactId, is_on_object: bool) {
        // leave out a fixed value, because no visitor can choose it
        let is_fixed_value = matches!(
            self.fact_builder.file_facts.expression(given_value),
            PhpExpression::Constant
                | PhpExpression::Text(_)
                | PhpExpression::ConstantName { .. }
                | PhpExpression::ClassConstant { .. }
        );
        if is_fixed_value {
            return;
        }
        self.fact_builder.add_changed_property(property_name);

        // mark the property of the type around the code, because the object can be one of the same type
        if is_on_object {
            let owner_type = self.current_type();
            self.fact_builder.mark_set_on_other_object(owner_type, property_name);
        }
    }

    /// Closes the innermost block. The block may not have run, so each variable that it assigned holds its value from
    /// before the block or its last value in it.
    pub(super) fn close_block(&mut self) {
        for (variable_name, last_value) in self.scoped_variables.close_block() {
            self.join_last_value(variable_name, last_value);
        }
    }

    /// Gives a variable the value from before some code or the last one in it, because the code may not have run.
    pub(super) fn join_last_value(&mut self, variable_name: &'source str, last_value: FactId) {
        let earlier_value = self.scoped_variables.find_variable(variable_name).unwrap_or(last_value);
        let is_appended_list = matches!(
            self.fact_builder.file_facts.expression(last_value),
            PhpExpression::AppendedList { earlier_list, .. } if earlier_list == earlier_value
        );

        // keep both values. a list that the code adds to already holds the list from before the code
        let variable_value = if is_appended_list {
            last_value
        } else {
            self.add_choice(&[earlier_value, last_value])
        };
        self.scoped_variables.set_variable(variable_name, variable_value);
    }

    /// Reads what the call of a function leaves in the variable or the property that it gets by reference.
    pub(super) fn read_written_argument(
        &mut self,
        function_name: &str,
        arguments_child: Option<&ChildReading<'tree>>,
        argument_list: FactId,
    ) {
        let writing_function = WRITING_FUNCTIONS
            .iter()
            .find(|(listed_function, _)| *listed_function == function_name);
        let (Some((_, argument_index)), Some(arguments_child)) = (writing_function, arguments_child) else {
            return;
        };

        // find the variable, the property or the item that the function writes into
        let argument_nodes = list_syntax_children(arguments_child.node);
        let argument_node = argument_nodes.get(*argument_index);
        let Some(target_node) = argument_node.and_then(|argument_node| argument_node.named_child(0)) else {
            return;
        };

        // add each later argument as an item
        if ADDING_FUNCTIONS.contains(&function_name) {
            let argument_values = self.fact_builder.file_facts.list_values(argument_list).to_vec();
            for added_value in argument_values.into_iter().skip(1) {
                self.add_list_item(target_node, None, added_value);
            }
            return;
        }

        // choose between the earlier value and an unknown one, because any other function can write anything
        let is_variable = to_php_kind(target_node) == PhpKind::Variable;
        let earlier_value = is_variable
            .then(|| self.scoped_variables.find_variable(self.to_variable_name(target_node)))
            .flatten();
        let written_value = self.add_choice(&[earlier_value.unwrap_or(UNKNOWN_EXPRESSION), UNKNOWN_EXPRESSION]);
        self.assign_value(target_node, written_value);
    }
}

#[cfg(test)]
mod tests {
    use crate::php_syntax::described_facts::read_facts;

    #[test]
    fn follows_every_way_to_change_a_list() {
        let source_text = r"<?php
function change(Repo $repo) {
    $list = ['a'];
    array_push($list, $repo->text(), ...$repo->all());
    show($list);
    $list = ['a'];
    foreach ($list as $key => &$item) { $item = $repo->text(); }
    show($list);
    $list = ['a'];
    foreach ($list as $item) { $item = $repo->text(); }
    show($list);
    $matches = [];
    preg_match('/a/', $repo->text(), $matches);
    show($matches);
    $list = ['a'] + $repo->all();
    $list += ['b' => 5];
    show($list, 5 + $repo->count());
    global $list;
    $list[] = 'a';
    show($list);
}
";
        assert_eq!(
            read_facts(source_text).list_shown_values(),
            [
                "5 |show([?, 'a', ?, (Repo)->text(), ?, ...(Repo)->all()]) @change",
                "8 |show(choice([?, 'a'], [?, 'a', ?, (Repo)->text()])) @change",
                "11 |show([?, 'a']) @change",
                "14 |show(choice([], ?)) @change",
                "17 |show([?, ...[?, ...[?, 'a'], ?, ...(Repo)->all()], ?, ...['b', '5']], constant) @change",
                "20 |show(?) @change",
            ]
        );
    }

    #[test]
    fn shares_the_list_of_a_closure_with_the_code_around_it() {
        let source_text = r"<?php
function collect(Repo $repo) {
    [$copied, $shared, $total] = [1, 2, 3];
    $copied = [];
    $shared = [];
    $total = 0;
    $repo->each(function ($row) use ($copied, &$shared, &$total) {
        $copied[] = $row;
        $shared[] = $row;
        $total = $row;
    });
    show($copied);
    show($shared);
    show($total);
}
";
        assert_eq!(
            read_facts(source_text).list_shown_values(),
            [
                "12 |show([]) @collect",
                "13 |show([]+parameter 0 of each) @collect",
                "14 |show(choice('0', parameter 0 of each)) @collect",
            ]
        );
    }

    #[test]
    fn keeps_the_lists_that_properties_get() {
        let source_text = r"<?php
class Search {
    private array $conditions = ['a'];
    private static $names = [];
    private $low;
    private $high = null;
    public function run(Repo $repo): void {
        $this->conditions[] = $repo->text();
        $this->conditions['b'][] = 'c';
        Search::$names['x'] = $repo->name();
        [$this->low, [$this->high, $data['z']]] = $repo->range();
        foreach ($repo->all() as $row) { static::$names[] = $row; }
        $this->$name = $repo->any();
        Other::$names[] = 'd';
        Other::$words[] = $repo->text();
        $repo->low = $repo->text();
        $repo->high = 'e';
        $repo->total = Repo::LIMIT;
    }
}
function change(Repo $repo) { $repo->count += $repo->count(); $repo->text = trim($repo->text); }
";
        let read_facts = read_facts(source_text);
        assert_eq!(read_facts.list_changed_property_names(), ["words", "low", "text"]);
        assert_eq!(
            read_facts.list_properties(),
            [
                "Search->conditions:  = [?, 'a'] then [?, (Repo)->text()] and more",
                "Search->names:  = [] then ['x', (Repo)->name()] and more",
                "Search->low:  = ? then (Repo)->range()[] and on another object",
                "Search->high:  = constant then (Repo)->range()[]",
            ]
        );
    }
}
