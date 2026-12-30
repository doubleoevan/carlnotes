//! Writes the facts of a Swift source as text, so that a test compares lines in place of numbered lists.

use crate::name_table::{NameTable, SharedNames};
use crate::swift_syntax::INITIALIZER_NAME;
use crate::swift_syntax::parse_swift;
use crate::swift_syntax::swift_reader::{SwiftReading, read_swift};
use crate::syntax_tree::to_tree;
use crate::typed_languages::facts::{
    ContextKind, Expression, FactId, LambdaParameterPosition, NO_FACT, NameUse, OperationFact, OperationKind,
    to_operation_index,
};

/// Holds what the walk found in one source with the names that it uses.
pub(super) struct DescribedReading {
    /// Holds what the walk found.
    pub reading: SwiftReading,
    /// Holds the names.
    name_table: NameTable,
}

/// Reads a source.
pub(super) fn describe_source(source_text: &str) -> DescribedReading {
    let syntax_root = parse_swift(source_text).ok().unwrap();
    let swift_names = SharedNames::default();
    let swift_reading = read_swift(to_tree(&syntax_root).root_node(), source_text, &swift_names);
    DescribedReading {
        reading: swift_reading,
        name_table: swift_names.take_name_table(),
    }
}

/// Writes the names of the marks that are set, each after a space.
fn to_marks(mark_names: &[(bool, &str)]) -> String {
    let set_marks = mark_names.iter().filter(|(is_marked, _)| *is_marked);
    set_marks.map(|(_, mark_name)| format!(" {mark_name}")).collect()
}

impl DescribedReading {
    /// Returns a name, or no text for a missing one.
    fn name_text(&self, name_id: FactId) -> &str {
        if name_id == NO_FACT {
            ""
        } else {
            self.name_table.text(name_id)
        }
    }

    /// Writes the name of a type of the file with the names of the types around it.
    fn describe_owner(&self, type_id: FactId) -> String {
        let Some(type_fact) = self.reading.file_facts.types.get(type_id as usize) else {
            return "file".to_owned();
        };
        let own_name = self.name_text(type_fact.name);

        // a type inside another one has the outer name in front
        if type_fact.container == NO_FACT {
            own_name.to_owned()
        } else {
            format!("{}.{own_name}", self.describe_owner(type_fact.container))
        }
    }

    /// Writes a type with its type arguments.
    fn describe_type(&self, type_id: FactId) -> String {
        let Some(written_type) = self.reading.file_facts.written_types.get(type_id as usize) else {
            return "none".to_owned();
        };
        let argument_ids = written_type.arguments.iter();
        let argument_texts: Vec<String> = argument_ids
            .map(|argument_id| self.describe_type(*argument_id))
            .collect();

        // put the types between angle brackets
        let argument_text = if argument_texts.is_empty() {
            String::new()
        } else {
            format!("<{}>", argument_texts.join(", "))
        };
        format!("{}{argument_text}", self.name_text(written_type.name))
    }

    /// Writes a value the way the code would.
    fn describe_value(&self, expression_id: FactId) -> String {
        let file_facts = &self.reading.file_facts;
        let named_operation =
            to_operation_index(expression_id).and_then(|operation_index| file_facts.operations.get(operation_index));
        if let Some(operation_fact) = named_operation {
            return self.describe_used_name(operation_fact);
        }
        match file_facts.expression(expression_id) {
            Expression::Unknown => "?".to_owned(),
            Expression::Constant => "constant".to_owned(),
            Expression::Joined {
                left_value,
                right_value,
            } => format!(
                "{} + {}",
                self.describe_value(left_value),
                self.describe_value(right_value)
            ),
            Expression::Value(type_id) => format!("({})", self.describe_type(type_id)),
            Expression::TypeName(type_name) => self.name_text(type_name).to_owned(),
            Expression::Typed {
                written_type,
                origin_id,
            } => format!(
                "({} = {})",
                self.describe_type(written_type),
                self.describe_value(origin_id)
            ),
            Expression::Member {
                receiver_id,
                member_name: NO_FACT,
            } => format!("(type of {})", self.describe_value(receiver_id)),
            Expression::Member {
                receiver_id,
                member_name,
            } => format!("{}.{}", self.describe_value(receiver_id), self.name_text(member_name)),
            Expression::LambdaInput {
                receiver_id,
                member_name,
                parameter_position,
                ..
            } => self.describe_function_input(receiver_id, member_name, parameter_position),
            Expression::Element(list_id) => format!("{}[]", self.describe_value(list_id)),
            Expression::Own(type_id) => format!("self {}", self.describe_owner(type_id)),
            Expression::FixedSizeList => "fixed list".to_owned(),
            other_expression => format!("{other_expression:?}"),
        }
    }

    /// Writes what a function takes as one of its values, or what it gives a closure that it takes.
    fn describe_function_input(
        &self,
        receiver_id: FactId,
        function_name: FactId,
        parameter_position: LambdaParameterPosition,
    ) -> String {
        // name the parameter by its label, or by the number of the values before it
        let parameter_text = match self.name_text(parameter_position.argument_name) {
            "" => parameter_position.earlier_argument_count.to_string(),
            parameter_label => parameter_label.to_owned(),
        };
        let input_text = format!(
            "parameter {parameter_text} of {}.{}",
            self.describe_value(receiver_id),
            self.name_text(function_name)
        );
        if parameter_position.parameter_count == 0 {
            return input_text;
        }
        format!("input {} of {input_text}", parameter_position.earlier_parameter_count)
    }

    /// Writes what an operation calls, reads, writes or makes.
    fn describe_used_name(&self, operation_fact: &OperationFact) -> String {
        let used_name = self.name_text(operation_fact.name);
        let labels = self.name_text(operation_fact.labels);
        let receiver_text = self.describe_value(operation_fact.receiver);
        match operation_fact.kind {
            // a new object without the name of its type has the type of what takes it
            OperationKind::Construct if used_name == INITIALIZER_NAME => format!("new {receiver_text}({labels})"),
            OperationKind::Construct => format!("new {used_name}({labels})"),
            OperationKind::Call | OperationKind::BareCall => format!("{receiver_text}.{used_name}({labels})"),
            OperationKind::Read | OperationKind::Write => format!("{receiver_text}.{used_name}"),
        }
    }

    /// Lists each operation with its line, its arguments and the loops and the closures around it.
    pub fn list_operations(&self) -> Vec<String> {
        let file_facts = &self.reading.file_facts;
        let mut operation_lines = Vec::new();
        for operation_fact in &file_facts.operations {
            let operation_word = match operation_fact.kind {
                OperationKind::Read => "read",
                OperationKind::Write => "write",
                OperationKind::Construct | OperationKind::Call | OperationKind::BareCall => "call",
            };
            let argument_ids = file_facts.list_arguments(operation_fact);
            let argument_texts: Vec<String> = argument_ids
                .iter()
                .map(|argument_id| self.describe_value(*argument_id))
                .collect();
            let mut operation_line = format!(
                "{} {operation_word} {}",
                operation_fact.line,
                self.describe_used_name(operation_fact)
            );
            if !argument_texts.is_empty() {
                operation_line.push_str(&format!(" with {}", argument_texts.join(", ")));
            }
            if operation_fact.type_argument != NO_FACT {
                operation_line.push_str(&format!(" for {}", self.describe_type(operation_fact.type_argument)));
            }

            // name the loops and the closures from the inside out
            let mut context_id = operation_fact.context;
            while let Some(context_fact) = file_facts.contexts.get(context_id as usize) {
                let context_text = match context_fact.kind {
                    ContextKind::Loop => format!(" in loop over {}", self.describe_value(context_fact.receiver)),
                    ContextKind::Lambda => format!(
                        " in {} on {}",
                        self.name_text(context_fact.name),
                        self.describe_value(context_fact.receiver)
                    ),
                };
                operation_line.push_str(&context_text);
                operation_line.push_str(&to_marks(&[
                    (context_fact.has_literal_source, "fixed"),
                    (context_fact.is_while, "while"),
                ]));
                context_id = context_fact.parent;
            }
            operation_lines.push(operation_line);
        }
        operation_lines
    }

    /// Lists the file's types with what they extend.
    pub fn list_types(&self) -> Vec<String> {
        let file_facts = &self.reading.file_facts;
        let type_ids = (0..).zip(&file_facts.types);
        type_ids
            .map(|(type_id, type_fact)| {
                // describe the types that it extends or conforms to
                let supertypes = type_fact.supertypes.iter();
                let supertype_texts: Vec<String> = supertypes
                    .map(|written_type| self.describe_type(*written_type))
                    .collect();
                format!(
                    "{}: {}{}",
                    self.describe_owner(type_id),
                    supertype_texts.join(", "),
                    to_marks(&[(type_fact.is_partial, "extension"), (type_fact.is_private, "private")])
                )
            })
            .collect()
    }

    /// Lists the file's functions with their labels, their parameter types and their return type.
    pub fn list_functions(&self) -> Vec<String> {
        let file_facts = &self.reading.file_facts;
        let function_facts = file_facts.functions.iter();
        function_facts
            .map(|function_fact| {
                // describe the type of each parameter
                let parameter_types = function_fact.parameters.iter();
                let parameter_texts: Vec<String> = parameter_types
                    .map(|written_type| self.describe_type(*written_type))
                    .collect();
                format!(
                    "{} {}.{}({}) with ({}) -> {}{}",
                    function_fact.line,
                    self.describe_owner(function_fact.owner),
                    self.name_text(function_fact.name),
                    self.name_text(function_fact.labels),
                    parameter_texts.join(", "),
                    self.describe_type(function_fact.return_type),
                    to_marks(&[
                        (function_fact.is_static, "static"),
                        (function_fact.is_private, "private"),
                        (function_fact.is_local, "local"),
                        (function_fact.has_no_code, "bare"),
                    ])
                )
            })
            .collect()
    }

    /// Lists the file's properties, global variables and enum cases with their types.
    pub fn list_fields(&self) -> Vec<String> {
        let field_facts = self.reading.file_facts.fields.iter();
        field_facts
            .map(|field_fact| {
                // describe the attributes in front of it
                let annotation_facts = field_fact.annotations.iter();
                let annotation_texts: String = annotation_facts
                    .map(|annotation_fact| format!("@{} ", self.name_text(annotation_fact.name)))
                    .collect();
                format!(
                    "{annotation_texts}{}.{}: {}{}",
                    self.describe_owner(field_fact.owner),
                    self.name_text(field_fact.name),
                    self.describe_type(field_fact.written_type),
                    to_marks(&[
                        (field_fact.is_static, "static"),
                        (field_fact.is_private, "private"),
                        (field_fact.is_constant, "constant"),
                        (field_fact.is_fixed_size_list, "fixed list"),
                        (field_fact.has_code, "code"),
                    ])
                )
            })
            .collect()
    }

    /// Lists the names that the file writes as types.
    pub fn list_type_uses(&self) -> Vec<&str> {
        self.list_names(&self.reading.file_facts.type_uses)
    }

    /// Lists the modules that the file imports.
    pub fn list_imports(&self) -> Vec<&str> {
        let import_facts = self.reading.file_facts.imports.iter();
        import_facts
            .map(|import_fact| self.name_text(import_fact.name))
            .collect()
    }

    /// Lists the other names of types with the types that they stand for.
    pub fn list_aliases(&self) -> Vec<String> {
        let type_aliases = self.reading.file_facts.type_aliases.iter();
        type_aliases
            .map(|type_alias| {
                format!(
                    "{} = {}",
                    self.name_text(type_alias.name),
                    self.describe_type(type_alias.written_type)
                )
            })
            .collect()
    }

    /// Returns the names of a list.
    fn list_names(&self, name_uses: &[NameUse]) -> Vec<&str> {
        name_uses.iter().map(|name_use| self.name_text(name_use.name)).collect()
    }
}
