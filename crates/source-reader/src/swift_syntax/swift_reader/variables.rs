//! Reads the variables, the constants and the properties that a Swift file declares.

use tree_sitter::Node;

use crate::read_result::SymbolKind;
use crate::swift_syntax::INITIALIZER_NAME;
use crate::swift_syntax::VALUE_PATH_MARK;
use crate::swift_syntax::is_type_text;
use crate::swift_syntax::node_kinds::{SWIFT_FIELDS, SwiftKind, to_swift_kind};
use crate::swift_syntax::swift_reader::SwiftReader;
use crate::swift_syntax::swift_reader::open_nodes::{ChildReading, OpenNode, is_type_kind};
use crate::typed_languages::facts::{FactId, FieldFact, NO_FACT, UNKNOWN_EXPRESSION};

/// Limits the names of a path that says where a property's value comes from, as in `APIClient.shared`.
const MAXIMUM_PATH_NAMES: usize = 4;

/// Holds one variable of a declaration.
struct DeclaredVariable<'source, 'tree> {
    /// Holds the names. A declaration that takes a tuple apart has several.
    names: Vec<&'source str>,
    /// Marks the written type, or nothing.
    written_type: FactId,
    /// Holds the first value.
    first_value: Option<ChildReading<'source, 'tree>>,
    /// Marks a computed property, or a property with code that runs around a new value.
    has_code: bool,
}

impl<'source, 'tree> SwiftReader<'source, 'tree, '_> {
    /// Says whether the innermost open node declares variables of a type or of the file, and not of a function.
    pub(super) fn is_member_variable(&self) -> bool {
        self.find_outer_node()
            .is_none_or(|outer_node| is_type_kind(outer_node.kind) || outer_node.kind == SwiftKind::File)
    }

    /// Returns the name and the written type of the variable whose code the walk enters.
    pub(super) fn find_open_variable(&mut self, variables_node: &OpenNode<'tree>) -> (&'source str, FactId) {
        let open_variable = self.read_open_variable(variables_node);
        let variable_name = open_variable.names.first().copied().unwrap_or_default();
        (variable_name, open_variable.written_type)
    }

    /// Declares the last variable of a declaration.
    pub(super) fn leave_variables(&mut self, variables_node: &OpenNode<'tree>) {
        self.declare_variable(variables_node);
    }

    /// Declare the variable at the end of the preceding binding.
    pub(super) fn declare_variable(&mut self, variables_node: &OpenNode<'tree>) {
        let declared_variable = self.read_open_variable(variables_node);
        if declared_variable.names.is_empty() {
            return;
        }

        // a variable of a type is one of its properties
        if self.is_member_variable() {
            self.add_member_variable(variables_node, declared_variable);
            return;
        }

        // a local with one name has the declared value. the parts of a tuple have no known type
        let first_value = declared_variable
            .first_value
            .map_or(UNKNOWN_EXPRESSION, |value_child| value_child.value);

        // several names at once share a value that is no single one
        if let [single_name] = declared_variable.names.as_slice() {
            self.bind_declared_name(single_name, declared_variable.written_type, first_value);
        } else {
            for declared_name in declared_variable.names {
                self.bind_typed_local(declared_name, NO_FACT);
            }
        }
    }

    /// Reads the names, the type and the value of the variable that the walk is in.
    fn read_open_variable(&mut self, variables_node: &OpenNode<'tree>) -> DeclaredVariable<'source, 'tree> {
        let mut declared_variable = DeclaredVariable {
            names: Vec::new(),
            written_type: NO_FACT,
            first_value: None,
            has_code: false,
        };
        let mut pattern_node = None;
        let variable_children = self.child_readings.get(variables_node.first_variable_child..);
        for child_reading in variable_children.unwrap_or_default() {
            match child_reading.kind {
                SwiftKind::Pattern => pattern_node = Some(child_reading.node),
                SwiftKind::TypeAnnotation => declared_variable.written_type = child_reading.written_type,
                SwiftKind::ComputedValue => declared_variable.has_code = true,
                _ if child_reading.field == SWIFT_FIELDS.value => {
                    declared_variable.first_value = Some(*child_reading);
                }
                _ => {}
            }
        }

        // list the names that the pattern binds
        if let Some(pattern_node) = pattern_node {
            let declared_names = self.read_pattern(pattern_node).into_iter();
            declared_variable.names = declared_names.map(|(declared_name, _)| declared_name).collect();
        }
        declared_variable
    }

    /// Adds the properties that one part of a declaration names, or variables that the whole module can use.
    fn add_member_variable(
        &mut self,
        variables_node: &OpenNode<'tree>,
        declared_variable: DeclaredVariable<'source, 'tree>,
    ) {
        let declaration_words = self.read_declaration_words(variables_node.node);
        let written_type = self.find_variable_type(variables_node, &declared_variable);
        let first_value = declared_variable.first_value.map(|value_child| value_child.value);

        // a `let` with a fixed value never changes
        let is_constant = declaration_words.is_fixed
            && first_value.is_some_and(|first_value| self.fact_builder.is_constant(first_value));
        let is_fixed_size_list =
            declaration_words.is_fixed && first_value.is_some_and(|first_value| self.is_fixed_size_list(first_value));
        for variable_name in declared_variable.names {
            let field_fact = FieldFact {
                name: self.fact_builder.intern(variable_name),
                annotations: declaration_words.annotations.clone(),
                is_private: declaration_words.is_private,
                is_constant,
                is_fixed_size_list,
                is_static: declaration_words.is_static,
                has_code: declared_variable.has_code,
                ..self.new_member_field(written_type)
            };
            self.fact_builder.file_facts.fields.push(field_fact);

            // list what other code can call or what holds code of its own. a plain property is no symbol
            let is_member = !self.outer_types.is_empty();
            let symbol_kind = match (is_member, declared_variable.has_code) {
                (true, true) => SymbolKind::Method,
                (false, true) => SymbolKind::Function,
                (false, false) => SymbolKind::Variable,
                (true, false) => continue,
            };
            self.add_symbol(
                variables_node,
                variable_name,
                symbol_kind,
                !declaration_words.is_private,
            );
        }
    }

    /// Returns the type of a property: the written one, the one that an attribute names, the one that the first value
    /// certainly has, or the path to the member that gives the first value.
    fn find_variable_type(
        &mut self,
        variables_node: &OpenNode<'tree>,
        declared_variable: &DeclaredVariable<'source, 'tree>,
    ) -> FactId {
        if declared_variable.written_type != NO_FACT || declared_variable.has_code {
            return declared_variable.written_type;
        }

        // a property wrapper can name the type
        let attribute_types = self.list_children(variables_node).iter();
        let attribute_type = attribute_types
            .filter(|child_reading| child_reading.kind == SwiftKind::Attribute)
            .map(|child_reading| child_reading.written_type)
            .find(|written_type| *written_type != NO_FACT);
        if let Some(attribute_type) = attribute_type {
            return attribute_type;
        }

        // otherwise the first value shows it
        match declared_variable.first_value {
            Some(value_child) if value_child.written_type != NO_FACT => value_child.written_type,
            Some(value_child) => self.read_value_path(value_child.node),
            None => NO_FACT,
        }
    }

    /// Writes down the path to a member of a type, as in `let client = APIClient.shared`, as a type with a mark. A call
    /// has the path of the called function. The links between the files find the member's own type.
    fn read_value_path(&mut self, value_node: Node<'tree>) -> FactId {
        // go back from the last member to the type at the start
        let mut member_names: Vec<&'source str> = Vec::new();
        let mut path_node = value_node;
        let type_name = loop {
            let first_child = path_node.named_child(0);
            match (to_swift_kind(path_node), first_child) {
                // a read of an element gives no whole list
                (SwiftKind::Call, Some(callee_node)) if !self.is_element_read(callee_node) => path_node = callee_node,
                (SwiftKind::Member, Some(target_node)) if member_names.len() < MAXIMUM_PATH_NAMES => {
                    member_names.push(self.to_last_name(path_node));
                    path_node = target_node;
                }
                (SwiftKind::Construction, Some(type_node)) => break self.to_dotted_name(type_node),
                (SwiftKind::Name, _) => break self.node_text(path_node).to_owned(),
                _ => return NO_FACT,
            }
        };

        // `APIClient.init(host: host)` makes a value of the type itself
        member_names.retain(|member_name| *member_name != INITIALIZER_NAME);
        let has_plain_names = member_names.iter().all(|member_name| is_plain_name(member_name));
        if member_names.is_empty() || !has_plain_names || !is_type_text(&type_name) {
            return NO_FACT;
        }

        // write the names down from the type to the last member
        let mut path_text = format!("{VALUE_PATH_MARK}{}", self.to_full_type_name(&type_name));
        for member_name in member_names.iter().rev() {
            path_text.push('.');
            path_text.push_str(member_name);
        }
        self.fact_builder.add_written_type(&path_text, Vec::new())
    }
}

/// Says whether a text is one name.
fn is_plain_name(name_text: &str) -> bool {
    let mut name_bytes = name_text.bytes();
    !name_text.is_empty() && name_bytes.all(|name_byte| name_byte.is_ascii_alphanumeric() || name_byte == b'_')
}
