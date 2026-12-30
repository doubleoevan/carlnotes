//! Reads the types that a Swift file writes. An optional type counts as the type inside it, and a type that stands for
//! any type of a protocol counts as the protocol.

use tree_sitter::Node;

use crate::swift_syntax::FUNCTION_TYPE_NAME;
use crate::swift_syntax::is_type_text;
use crate::swift_syntax::node_kinds::{SwiftKind, to_swift_kind};
use crate::swift_syntax::swift_reader::SwiftReader;
use crate::swift_syntax::swift_reader::declarations::without_backticks;
use crate::typed_languages::MAXIMUM_TYPE_DEPTH;
use crate::typed_languages::facts::{ARRAY_TYPE_NAME, FactId, NO_FACT};

/// Names the type around the code.
const OWN_TYPE_NAME: &str = "Self";

/// Limits the parts of a type's name.
const MAXIMUM_NAME_PARTS: usize = 8;

/// Limits the parts of a type that joins protocols.
const MAXIMUM_JOINED_PROTOCOLS: usize = 32;

/// Limits the text between the angles after a name.
const MAXIMUM_ARGUMENT_LENGTH: usize = 1_000;

/// Lists the types that only say how a call can fail. A list of type arguments keeps the argument before one.
const FAILURE_TYPES: [&str; 2] = ["Never", "Error"];

impl<'source, 'tree> SwiftReader<'source, 'tree, '_> {
    /// Returns the index of a written type, or nothing for a tuple and a type parameter.
    pub(super) fn read_written_type(&mut self, type_node: Node<'tree>) -> FactId {
        // Different functions can use the same type parameter with unrelated constraints.
        if !self.type_parameters.is_empty() {
            return self.find_written_type(type_node, MAXIMUM_TYPE_DEPTH);
        }
        let type_key = (self.fact_builder.current_type, self.node_text(type_node));
        if let Some(written_type) = self.written_types.get(&type_key) {
            return *written_type;
        }
        // Remember this spelling within its enclosing type.
        let written_type = self.find_written_type(type_node, MAXIMUM_TYPE_DEPTH);
        self.written_types.insert(type_key, written_type);
        written_type
    }

    /// Returns the type after the colon of an annotation.
    pub(super) fn read_annotated_type(&mut self, annotation_node: Node<'tree>) -> FactId {
        let mut node_cursor = annotation_node.walk();
        let type_node = annotation_node
            .named_children(&mut node_cursor)
            .find(|child_node| to_swift_kind(*child_node) == SwiftKind::WrittenType);
        type_node.map_or(NO_FACT, |type_node| self.read_written_type(type_node))
    }

    /// Reads a type down to a fixed depth.
    fn find_written_type(&mut self, type_node: Node<'tree>, remaining_depth: usize) -> FactId {
        if remaining_depth == 0 {
            return NO_FACT;
        }

        // list the types inside this one
        let mut node_cursor = type_node.walk();
        let child_types: Vec<Node<'tree>> = type_node
            .named_children(&mut node_cursor)
            .filter(|child_node| matches!(to_swift_kind(*child_node), SwiftKind::WrittenType | SwiftKind::Other))
            .collect();

        // read every type inside the type, so the file lists each name that it uses
        match type_node.kind() {
            "user_type" => self.read_named_type(type_node, remaining_depth),
            "array_type" => {
                let element_type = self.read_first_type(&child_types, remaining_depth);
                self.fact_builder.add_written_type(ARRAY_TYPE_NAME, vec![element_type])
            }

            // the values of a dictionary are what a read of an entry gives
            "dictionary_type" => {
                self.read_first_type(&child_types, remaining_depth);
                let value_type = self.read_first_type(child_types.get(1..).unwrap_or_default(), remaining_depth);
                self.fact_builder.add_written_type(ARRAY_TYPE_NAME, vec![value_type])
            }

            // a type in parentheses is the type itself. a tuple has no name
            "tuple_type" => {
                let item_types: Vec<FactId> = (child_types.iter())
                    .map(|item_node| self.read_tuple_item(*item_node, remaining_depth))
                    .collect();
                match item_types.as_slice() {
                    [single_type] => *single_type,
                    _ => NO_FACT,
                }
            }
            "function_type" => self.read_function_type(&child_types, remaining_depth),
            "metatype" => {
                self.read_first_type(&child_types, remaining_depth);
                NO_FACT
            }
            _ => self.read_first_type(&child_types, remaining_depth),
        }
    }

    /// Reads every type of a list and returns the first one that has a name.
    fn read_first_type(&mut self, type_nodes: &[Node<'tree>], remaining_depth: usize) -> FactId {
        let mut first_type = NO_FACT;

        // Visit every additional type reference.
        for type_node in type_nodes {
            let written_type = self.find_written_type(*type_node, remaining_depth - 1);
            if first_type == NO_FACT {
                first_type = written_type;
            }
        }
        first_type
    }

    /// Lists the protocols that a type joins, as `Loading & Saving` does. Any other type lists nothing.
    pub(super) fn list_joined_protocols(&mut self, type_node: Node<'tree>) -> Vec<FactId> {
        let mut joined_protocols = Vec::new();
        let mut waiting_nodes = vec![type_node];
        for _ in 0..MAXIMUM_JOINED_PROTOCOLS {
            let Some(waiting_node) = waiting_nodes.pop() else {
                break;
            };
            match waiting_node.kind() {
                // the first protocol stands before the others
                "protocol_composition_type" => {
                    let mut node_cursor = waiting_node.walk();
                    let part_nodes: Vec<Node<'tree>> = waiting_node.named_children(&mut node_cursor).collect();
                    waiting_nodes.extend(part_nodes.into_iter().rev());
                }
                "existential_type" | "tuple_type" | "tuple_type_item" if waiting_node.named_child_count() == 1 => {
                    waiting_nodes.extend(waiting_node.named_child(0));
                }
                "user_type" => joined_protocols.push(self.read_written_type(waiting_node)),
                _ => {}
            }
        }
        joined_protocols
    }

    /// Reads the type of a function. The type of the result comes first and then the type of each parameter. A function
    /// with no parameters gets an open one, so that no list looks the same.
    fn read_function_type(&mut self, child_types: &[Node<'tree>], remaining_depth: usize) -> FactId {
        let [parameters_node, .., result_node] = child_types else {
            self.read_first_type(child_types, remaining_depth);
            return NO_FACT;
        };

        // put the type of the result first
        let mut argument_types = vec![self.find_written_type(*result_node, remaining_depth - 1)];
        let mut node_cursor = parameters_node.walk();
        for item_node in parameters_node.named_children(&mut node_cursor) {
            match to_swift_kind(item_node) {
                SwiftKind::Other => argument_types.push(self.read_tuple_item(item_node, remaining_depth)),
                SwiftKind::WrittenType => argument_types.push(self.find_written_type(item_node, remaining_depth - 1)),
                _ => {}
            }
        }
        if argument_types.len() == 1 {
            argument_types.push(NO_FACT);
        }
        self.fact_builder.add_written_type(FUNCTION_TYPE_NAME, argument_types)
    }

    /// Reads the type of one item in parentheses.
    fn read_tuple_item(&mut self, item_node: Node<'tree>, remaining_depth: usize) -> FactId {
        let mut node_cursor = item_node.walk();
        let item_types: Vec<Node<'tree>> = item_node
            .named_children(&mut node_cursor)
            .filter(|child_node| to_swift_kind(*child_node) == SwiftKind::WrittenType)
            .collect();
        self.read_first_type(&item_types, remaining_depth)
    }

    /// Reads a type by its name, with the types between its angle brackets.
    fn read_named_type(&mut self, type_node: Node<'tree>, remaining_depth: usize) -> FactId {
        // read the arguments. the type of a failure says nothing about the values
        let mut argument_types = Vec::new();
        let mut node_cursor = type_node.walk();
        for child_node in type_node.named_children(&mut node_cursor) {
            if child_node.kind() != "type_arguments" {
                continue;
            }

            // read each type between the angle brackets
            let mut argument_cursor = child_node.walk();
            for argument_node in child_node.named_children(&mut argument_cursor) {
                let is_failure = !argument_types.is_empty() && self.is_failure_type(argument_node);

                // Include the failure type among the references.
                let argument_type = self.find_written_type(argument_node, remaining_depth - 1);
                if !is_failure {
                    argument_types.push(argument_type);
                }
            }
        }

        // Resolve the type parameter through its constraint.
        let dotted_name = self.to_dotted_name(type_node);
        if let Some(constraint_type) = self.find_type_parameter(&dotted_name) {
            return constraint_type;
        }

        // the values of a dictionary and the items of a list are what a read of an entry gives
        let full_name = self.to_full_type_name(&dotted_name);
        self.fact_builder.add_type_use(&full_name, type_node);

        // a dictionary counts as a list of its values
        if full_name == "Dictionary" && argument_types.len() == 2 {
            argument_types.remove(0);
        }

        // a list without the type of its items is no known list
        let is_list = matches!(full_name.as_str(), "Array" | "Dictionary") && argument_types.len() == 1;
        let type_name = if is_list {
            ARRAY_TYPE_NAME
        } else {
            &full_name
        };
        self.fact_builder.add_written_type(type_name, argument_types)
    }

    /// Says whether a type only says how a call can fail, as the second type of `Result<Order, StoreError>` does.
    fn is_failure_type(&self, type_node: Node<'tree>) -> bool {
        let type_text = self.node_text(type_node);
        FAILURE_TYPES.contains(&type_text) || type_text.ends_with("Error") || type_text.ends_with("Failure")
    }

    /// Says whether a type is a function, alone, in parentheses or optional.
    pub(super) fn is_function_type(&self, type_node: Node<'tree>) -> bool {
        let mut inner_node = type_node;
        for _ in 0..MAXIMUM_TYPE_DEPTH {
            match inner_node.kind() {
                "function_type" => return true,
                "optional_type" | "tuple_type" | "tuple_type_item" if inner_node.named_child_count() == 1 => {}
                _ => return false,
            }
            let Some(child_node) = inner_node.named_child(0) else {
                return false;
            };
            inner_node = child_node;
        }
        false
    }

    /// Returns a dotted name without type arguments, spaces and backticks. `Shop::Order` names a type of a module.
    pub(super) fn to_dotted_name(&self, name_node: Node<'tree>) -> String {
        let name_text = self.node_text(name_node);
        let is_plain = name_text
            .bytes()
            .all(|name_byte| name_byte.is_ascii_alphanumeric() || matches!(name_byte, b'_' | b'.'));
        if is_plain {
            return name_text.to_owned();
        }

        // leave out what stands between angle brackets
        let mut dotted_name = String::new();
        let mut open_brackets = 0_usize;
        for name_character in name_text.chars() {
            match name_character {
                '<' => open_brackets += 1,
                '>' => open_brackets = open_brackets.saturating_sub(1),
                _ if open_brackets > 0 || name_character.is_whitespace() || name_character == '`' => {}
                _ => dotted_name.push(name_character),
            }
        }
        dotted_name.replace("::", ".")
    }

    /// Returns the name after the last dot of a member's name or of an argument's label.
    pub(super) fn to_last_name(&self, name_node: Node<'tree>) -> &'source str {
        let name_text = self.node_text(name_node);
        let last_name = name_text.rsplit('.').next().unwrap_or(name_text);
        without_backticks(last_name.trim())
    }

    /// Returns what the first part of a name stands for if it is a type parameter: the type that the parameter extends,
    /// or no type.
    pub(super) fn find_type_parameter(&self, dotted_name: &str) -> Option<FactId> {
        let (first_name, inner_names) = dotted_name.split_once('.').unwrap_or((dotted_name, ""));
        let mut innermost_first = self.type_parameters.iter().rev();
        let type_parameter = innermost_first.find(|type_parameter| type_parameter.name == first_name)?;

        // a type inside a type parameter can be any type
        Some(if inner_names.is_empty() {
            type_parameter.constraint_type
        } else {
            NO_FACT
        })
    }

    /// Returns the full name of a type that the code names from inside another type.
    pub(super) fn to_full_type_name(&self, dotted_name: &str) -> String {
        let (first_name, inner_names) = dotted_name.split_once('.').unwrap_or((dotted_name, ""));
        if inner_names.split('.').count() > MAXIMUM_NAME_PARTS {
            return first_name.to_owned();
        }

        // `Self` is the type around the code. a type inside that type has its name before its own
        let first_full_name = match self.outer_types.last() {
            Some(own_name) if first_name == OWN_TYPE_NAME => Some(own_name.clone()),
            Some(_) if !self.nested_types.is_empty() => self.nested_types.find_full_name(&self.outer_types, first_name),
            _ => None,
        };
        match first_full_name {
            Some(first_full_name) if inner_names.is_empty() => first_full_name,
            Some(first_full_name) => format!("{first_full_name}.{inner_names}"),
            None => dotted_name.to_owned(),
        }
    }

    /// Lists the types that stand between the angles after a name in the file's own text.
    pub(super) fn list_type_arguments(&mut self, name_node: Node<'tree>) {
        let next_text = self.source_text.get(name_node.end_byte()..).unwrap_or_default();
        if !next_text.starts_with('<') {
            return;
        }

        // find the last angle. the arrow of a function type is no angle
        let mut open_angles = 0_usize;
        let mut previous_byte = b' ';
        let argument_length = next_text.bytes().take(MAXIMUM_ARGUMENT_LENGTH).position(|text_byte| {
            match text_byte {
                b'<' => open_angles += 1,
                b'>' if previous_byte != b'-' => open_angles -= 1,
                _ => {}
            }
            previous_byte = text_byte;
            open_angles == 0
        });

        // each name in upper case is a type or a type parameter
        let argument_text = argument_length.map_or("", |argument_length| &next_text[..argument_length]);
        let is_name_character = |character: char| character.is_alphanumeric() || matches!(character, '_' | '.');
        // Resolve each written type argument against the local scope.
        for dotted_name in argument_text.split(|character| !is_name_character(character)) {
            if is_type_text(dotted_name) && self.find_type_parameter(dotted_name).is_none() {
                let full_name = self.to_full_type_name(dotted_name);
                self.fact_builder.add_type_use(&full_name, name_node);
            }
        }
    }

    /// Lists the type that a path to a member starts at, as in `\Order.date`.
    pub(super) fn read_key_path_type(&mut self, path_node: Node<'tree>) {
        let mut node_cursor = path_node.walk();
        for child_node in path_node.named_children(&mut node_cursor) {
            match to_swift_kind(child_node) {
                SwiftKind::WrittenType => {
                    self.read_written_type(child_node);
                }
                SwiftKind::Leaf => {
                    // a type parameter is no use of a type
                    let dotted_name = self.to_dotted_name(child_node);
                    let full_name = self.to_full_type_name(&dotted_name);
                    if self.find_type_parameter(&dotted_name).is_none() {
                        self.fact_builder.add_type_use(&full_name, child_node);
                    }
                }

                // the operators of the path say nothing about its type
                _ => {}
            }
        }
    }
}
