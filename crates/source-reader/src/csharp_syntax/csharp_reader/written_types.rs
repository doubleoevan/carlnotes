//! Reads the types that a C# file writes from their text, such as `Dictionary<string, List<Order>>?`. A file writes few
//! different types, so each text is read once.

use std::borrow::Cow;

use tree_sitter::Node;

use super::declarations::is_type_declaration;
use super::{CSharpReader, ChildReading, OpenNode};
use crate::csharp_syntax::node_kinds::{CSHARP_FIELDS, CSharpKind, FieldNumber, to_field};
use crate::typed_languages::MAXIMUM_TYPE_DEPTH;
use crate::typed_languages::facts::{ARRAY_TYPE_NAME, FactId, METHOD_PARAMETER_NAME, NO_FACT, TYPE_PARAMETER_NAME};

/// Names the node that holds the constraints of one type parameter.
const CONSTRAINTS_NODE: &str = "type_parameter_constraints_clause";

/// Lists the words that can stand before a type and say nothing about it.
const LEADING_WORDS: [&str; 3] = ["ref ", "readonly ", "scoped "];

/// Lists the words that stand in the place of a type and name none.
const UNNAMED_TYPES: [&str; 5] = ["var", "dynamic", "void", "class", "struct"];

/// Marks the type parameters that keep a name in the type that a member declares. A use of the member can say what
/// they stand for.
#[derive(Clone, Copy)]
struct KnownParameters {
    /// Marks the first type parameter of the type around the member, among those around the walk's position.
    type_parameter_start: usize,
    /// Marks the first type parameter of the member itself.
    method_parameter_start: usize,
}

/// Holds the parts of a written type.
struct WrittenTypeParts<'source> {
    /// Holds the name with the number of its type parameters, such as ``List`1``.
    name: Cow<'source, str>,
    /// Lists the texts of its type arguments.
    argument_texts: Vec<&'source str>,
}

impl<'source, 'tree> CSharpReader<'source, 'tree, '_> {
    /// Returns the index of the type that a node writes. Lists its names among the type names that the file uses.
    pub(super) fn read_type(&mut self, type_node: Node<'tree>) -> FactId {
        self.read_type_text(self.node_text(type_node), type_node)
    }

    /// Returns the index of a type that a part of a node writes. The type parameters around the text say what its names
    /// stand for.
    pub(super) fn read_type_text(&mut self, type_text: &'source str, type_node: Node<'tree>) -> FactId {
        let last_parameter = self.type_parameters.last();
        let written_type_key = (
            last_parameter.map_or(0, |type_parameter| type_parameter.start_byte),
            type_text,
        );
        if let Some(written_type) = self.written_types.get(&written_type_key) {
            return *written_type;
        }
        let written_type = self.add_type(type_text, type_node, None, 0);
        self.written_types.insert(written_type_key, written_type);
        written_type
    }

    /// Returns the index of the type that a member declares: what a method returns or extends, or what a property
    /// holds. `method_parameter_start` marks the first type parameter of the member itself.
    pub(super) fn read_member_type(
        &mut self,
        type_child: ChildReading<'tree>,
        method_parameter_start: usize,
    ) -> FactId {
        if self.type_parameters.is_empty() || !is_type_kind(type_child.kind) {
            return self.read_type_child(type_child);
        }

        // find where the type parameters of the code around the type start
        let find_type_parameter_start = |is_wanted_kind: fn(CSharpKind) -> bool| {
            let mut outer_nodes = self.open_nodes.iter().rev();
            let outer_node = outer_nodes.find(|outer_node| is_wanted_kind(outer_node.kind));
            outer_node.map(|outer_node| outer_node.next_type_parameter_count)
        };

        // the type parameters of an `extension` block belong to each method of the block
        let known_parameters = KnownParameters {
            type_parameter_start: find_type_parameter_start(is_type_declaration).unwrap_or(usize::MAX),
            method_parameter_start: find_type_parameter_start(|node_kind| node_kind == CSharpKind::Extension)
                .unwrap_or(method_parameter_start),
        };
        self.add_type(
            self.node_text(type_child.node),
            type_child.node,
            Some(known_parameters),
            0,
        )
    }

    /// Adds a type and the types between its angle brackets.
    fn add_type(
        &mut self,
        type_text: &'source str,
        type_node: Node<'tree>,
        known_parameters: Option<KnownParameters>,
        type_depth: usize,
    ) -> FactId {
        let Some(type_parts) = split_type(type_text) else {
            self.add_tuple_types(type_text, type_node, type_depth);
            return NO_FACT;
        };

        // a type parameter stands for any type that its constraint allows. the brackets of a very deep type stay unread
        let mut type_parameters = self.type_parameters.iter();
        if let Some(parameter_index) =
            type_parameters.rposition(|type_parameter| type_parameter.name == type_parts.name)
        {
            return self.add_type_parameter(parameter_index, known_parameters);
        }

        // a type below many others says nothing
        if type_depth > MAXIMUM_TYPE_DEPTH {
            return NO_FACT;
        }

        // read the types between the angle brackets
        let argument_types = type_parts
            .argument_texts
            .into_iter()
            .map(|argument_text| self.add_type(argument_text, type_node, known_parameters, type_depth + 1))
            .collect();

        // an array has no name that a file can declare
        if type_parts.name != ARRAY_TYPE_NAME {
            self.fact_builder.add_type_use(&type_parts.name, type_node);
        }
        self.fact_builder.add_written_type(&type_parts.name, argument_types)
    }

    /// Adds a type parameter as the type that its constraint names. In the type that a member declares, the first type
    /// parameter of the member and the first type parameter of the type around it get a name that says where they come
    /// from. No other type parameter has a name, because a value keeps only its first type argument.
    fn add_type_parameter(&mut self, parameter_index: usize, known_parameters: Option<KnownParameters>) -> FactId {
        let constraint_type = self.type_parameters[parameter_index].constraint_type;
        let parameter_name = match known_parameters {
            Some(known_parameters) if parameter_index == known_parameters.method_parameter_start => {
                METHOD_PARAMETER_NAME
            }
            Some(known_parameters) if parameter_index == known_parameters.type_parameter_start => TYPE_PARAMETER_NAME,
            _ => return constraint_type,
        };
        let constraint_types = if constraint_type == NO_FACT {
            Vec::new()
        } else {
            vec![constraint_type]
        };
        self.fact_builder.add_written_type(parameter_name, constraint_types)
    }

    /// Gives each type parameter of a declaration the first type that its constraints name. They stand after the
    /// parameters of the declaration, which need them.
    pub(super) fn read_constraints(&mut self, declaration_node: Node<'tree>, first_parameter: usize) {
        let mut declaration_cursor = declaration_node.walk();
        let constraint_nodes = declaration_node
            .children(&mut declaration_cursor)
            .filter(|child_node| child_node.kind() == CONSTRAINTS_NODE);

        // read the first type of each constraint
        for constraint_node in constraint_nodes {
            let mut constraint_cursor = constraint_node.walk();
            let mut constraint_part_nodes = constraint_node.children(&mut constraint_cursor);
            let Some(type_node) = constraint_part_nodes
                .find_map(|constraint_part_node| to_field(constraint_part_node, CSHARP_FIELDS.written_type))
            else {
                continue;
            };

            // read the name of the type parameter and the type
            let parameter_name = constraint_node
                .named_child(0)
                .map(|name_node| self.node_text(name_node));
            let constraint_type = self.add_type(self.node_text(type_node), type_node, None, 0);

            // give the type to the type parameter of that name
            for type_parameter in self.type_parameters.iter_mut().skip(first_parameter) {
                if Some(type_parameter.name) == parameter_name {
                    type_parameter.constraint_type = constraint_type;
                }
            }
        }
    }

    /// Lists the names of the types inside a tuple. The tuple itself has none.
    fn add_tuple_types(&mut self, type_text: &'source str, type_node: Node<'tree>, type_depth: usize) {
        let tuple_text = type_text.trim_end_matches(['?', ' ']);
        if !tuple_text.ends_with(')') || type_depth > MAXIMUM_TYPE_DEPTH {
            return;
        }

        // read the type of each part
        for tuple_part_text in list_argument_texts(tuple_text) {
            self.add_type(to_tuple_part_type(tuple_part_text), type_node, None, type_depth + 1);
        }
    }

    /// Reads the type that a node mentions in a field, for the names that the file uses.
    pub(super) fn read_mentioned_type(&mut self, open_node: &OpenNode<'tree>, type_field_number: FieldNumber) {
        let mentioned_type = self.find_child(open_node, type_field_number);
        if let Some(type_child) = mentioned_type.or_else(|| self.last_child(open_node)) {
            self.read_type_child(type_child);
        }
    }

    /// Returns the index of the type that a read child writes, or none for a child that is no type.
    pub(super) fn read_type_child(&mut self, type_child: ChildReading<'tree>) -> FactId {
        if is_type_kind(type_child.kind) {
            self.read_type(type_child.node)
        } else {
            NO_FACT
        }
    }

    /// Returns the index of the type that a declaration writes, or none if it writes no type.
    pub(super) fn read_declared_type(&mut self, open_node: &OpenNode<'tree>) -> FactId {
        self.find_child(open_node, CSHARP_FIELDS.written_type)
            .map_or(NO_FACT, |type_child| self.read_type_child(type_child))
    }

    /// Splits a name from the types between its angle brackets. Returns the name and the first of those types.
    pub(super) fn read_generic_name(&mut self, name_node: Node<'tree>) -> (&'source str, FactId) {
        let written_name = self.node_text(name_node);
        let Some((generic_name, _)) = written_name.split_once('<') else {
            return (written_name, NO_FACT);
        };

        // read every type, because each can name a type of another file
        let mut first_type = NO_FACT;

        // read each type between the angle brackets
        for (type_index, type_text) in list_argument_texts(written_name).into_iter().enumerate() {
            let written_type = self.read_type_text(type_text, name_node);

            // keep the first one
            if type_index == 0 {
                first_type = written_type;
            }
        }
        (generic_name.trim_end(), first_type)
    }
}

/// Says whether a node can stand where the code writes a type.
pub(super) fn is_type_kind(node_kind: CSharpKind) -> bool {
    matches!(
        node_kind,
        CSharpKind::Name | CSharpKind::GenericName | CSharpKind::DottedName | CSharpKind::WrittenType
    )
}

/// Splits a written type into its name and its type arguments. A tuple, a pointer and a function pointer have no name.
fn split_type(type_text: &str) -> Option<WrittenTypeParts<'_>> {
    let mut named_text = type_text.trim();
    while let Some(text_after_word) = LEADING_WORDS
        .iter()
        .find_map(|leading_word| named_text.strip_prefix(leading_word))
    {
        named_text = text_after_word.trim_start();
    }

    // a nullable type is the type itself
    named_text = named_text.trim_end_matches(['?', ' ']);
    if named_text.is_empty()
        || named_text.starts_with('(')
        || named_text.ends_with('*')
        || named_text.contains("delegate*")
    {
        return None;
    }

    // the last brackets of an array hold its size or its commas
    if named_text.ends_with(']') {
        let (element_text, _) = named_text.rsplit_once('[')?;
        return Some(WrittenTypeParts {
            name: Cow::Borrowed(ARRAY_TYPE_NAME),
            argument_texts: vec![element_text],
        });
    }
    if UNNAMED_TYPES.contains(&named_text) {
        return None;
    }

    // most types are one plain name
    let is_plain_character =
        |type_character: char| type_character.is_alphanumeric() || matches!(type_character, '_' | '.' | ':');
    if named_text.chars().all(is_plain_character) {
        return Some(WrittenTypeParts {
            name: Cow::Borrowed(named_text),
            argument_texts: Vec::new(),
        });
    }
    let argument_texts = if named_text.ends_with('>') {
        list_argument_texts(named_text)
    } else {
        Vec::new()
    };
    Some(WrittenTypeParts {
        name: Cow::Owned(to_name_with_type_count(named_text)),
        argument_texts,
    })
}

/// Returns the type of one part of a tuple. The part can have a name after its type.
fn to_tuple_part_type(tuple_part_text: &str) -> &str {
    let is_other_character =
        |type_character: char| !type_character.is_alphanumeric() && !matches!(type_character, '_' | '@');
    match tuple_part_text.rfind(is_other_character) {
        Some(name_start) if tuple_part_text[name_start..].starts_with(char::is_whitespace) => {
            &tuple_part_text[..name_start]
        }
        _ => tuple_part_text,
    }
}

/// Lists the types between the last angle brackets of a type or of a generic name, or the parts of a tuple.
fn list_argument_texts(type_text: &str) -> Vec<&str> {
    // find the bracket that opens the last pair, from the end of the text back
    let mut open_brackets = 0_usize;
    let mut argument_ends = Vec::new();
    let mut first_argument_start = None;

    // count the brackets that are open
    for (byte_offset, type_character) in type_text.char_indices().rev() {
        match type_character {
            '>' | ')' | ']' => {
                open_brackets += 1;
                if open_brackets == 1 {
                    argument_ends.push(byte_offset);
                }
            }
            ',' if open_brackets == 1 => argument_ends.push(byte_offset),
            '<' | '(' | '[' => open_brackets = open_brackets.saturating_sub(1),
            _ => {}
        }

        // stop where the last pair opens
        if open_brackets == 0 && matches!(type_character, '<' | '(') {
            first_argument_start = Some(byte_offset + 1);
            break;
        }
    }

    // a text with no brackets has no type arguments
    let Some(mut argument_start) = first_argument_start else {
        return Vec::new();
    };

    // end each text at the next comma or at the last bracket
    let mut argument_texts = Vec::new();
    for argument_end in argument_ends.into_iter().rev() {
        argument_texts.push(type_text.get(argument_start..argument_end).unwrap_or_default().trim());
        argument_start = argument_end + 1;
    }
    argument_texts
}

/// Returns a type's name with the number of type parameters in place of each pair of angle brackets, such as
/// ``Outer`1.Inner``.
pub(super) fn to_name_with_type_count(type_text: &str) -> String {
    let mut name_with_type_count = String::with_capacity(type_text.len());
    let mut open_brackets = 0_usize;
    let mut type_count = 0_usize;

    // count the types between the outer brackets
    for type_character in type_text.chars() {
        match type_character {
            '<' | '(' | '[' => {
                open_brackets += 1;
                if open_brackets == 1 {
                    type_count = 1;
                }
            }

            // write the number after the closing bracket
            '>' | ')' | ']' => {
                open_brackets = open_brackets.saturating_sub(1);
                if open_brackets == 0 {
                    name_with_type_count.push('`');
                    name_with_type_count.push_str(&type_count.to_string());
                }
            }
            ',' if open_brackets == 1 => type_count += 1,
            _ if open_brackets == 0 && !type_character.is_whitespace() => name_with_type_count.push(type_character),
            _ => {}
        }
    }
    name_with_type_count
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Writes a type's name and its type arguments.
    fn describe_type(type_text: &str) -> String {
        split_type(type_text).map_or_else(
            || "none".to_owned(),
            |type_parts| format!("{} {:?}", type_parts.name, type_parts.argument_texts),
        )
    }

    #[test]
    fn splits_a_type_from_its_type_arguments() {
        assert_eq!(describe_type("Order"), "Order []");
        assert_eq!(describe_type("Acme.Order?"), "Acme.Order []");
        assert_eq!(describe_type("List<Order>"), r#"List`1 ["Order"]"#);
        assert_eq!(
            describe_type("Dictionary< string, List<(int, Order)> >?"),
            r#"Dictionary`2 ["string", "List<(int, Order)>"]"#
        );

        // a type inside a generic type keeps the count of the type around it
        assert_eq!(describe_type("Page<Order>.Row"), "Page`1.Row []");
        assert_eq!(
            describe_type("Page<Order>.Row<int, string>"),
            r#"Page`1.Row`2 ["int", "string"]"#
        );
        assert_eq!(describe_type("global::Acme.Order"), "global::Acme.Order []");
    }

    #[test]
    fn reads_an_array_as_its_element() {
        assert_eq!(describe_type("Order[]"), r#"[] ["Order"]"#);
        assert_eq!(describe_type("Order[,]"), r#"[] ["Order"]"#);
        assert_eq!(describe_type("Task<Order>[]?"), r#"[] ["Task<Order>"]"#);
        assert_eq!(describe_type("ref readonly Order"), "Order []");
    }

    #[test]
    fn splits_a_tuple_into_the_types_of_its_parts() {
        let list_tuple_part_types = |tuple_text: &'static str| -> Vec<&str> {
            list_argument_texts(tuple_text)
                .into_iter()
                .map(to_tuple_part_type)
                .collect()
        };
        assert_eq!(
            list_tuple_part_types("(int Id, List<(int, Order)> orders, Acme.Item?, Order Order)"),
            ["int", "List<(int, Order)>", "Acme.Item?", "Order"]
        );
    }

    #[test]
    fn names_no_type_for_a_tuple_a_pointer_and_var() {
        for type_text in [
            "(int Id, Order Order)",
            "byte*",
            "delegate*<int, void>",
            "var",
            "void",
            "dynamic",
            "",
        ] {
            assert_eq!(describe_type(type_text), "none", "{type_text}");
        }
    }
}
