//! Writes the facts of a C# source as text, so that a test compares lines in place of numbered lists.

use crate::csharp_syntax::csharp_reader::{CSharpReaderInput, CSharpReading, read_csharp};
use crate::csharp_syntax::name_roles::NameRoles;
use crate::language::SyntaxLanguage;
use crate::name_table::{NameTable, SharedNames};
use crate::read_request::InspectionKind;
use crate::syntax_tree::{PARSE_TIME_LIMIT, parse_source, to_tree};
use crate::typed_languages::facts::{
    ContextKind, Expression, FactId, NO_FACT, NameUse, OperationFact, OperationKind, TextKind, to_operation_index,
};

/// Holds what the walk found in one source with the names that it uses.
pub(super) struct DescribedReading {
    /// Holds what the walk found.
    pub reading: CSharpReading,
    /// Holds the names.
    pub name_table: NameTable,
}

/// Reads a source as a Performance read does.
pub(super) fn describe_source(source_text: &str) -> DescribedReading {
    describe_read(InspectionKind::Performance, source_text)
}

/// Reads a source as a read of an inspection kind does.
pub(super) fn describe_read(inspection_kind: InspectionKind, source_text: &str) -> DescribedReading {
    let syntax_root = parse_source(source_text, SyntaxLanguage::CSharp, PARSE_TIME_LIMIT)
        .ok()
        .unwrap();
    let csharp_names = SharedNames::default();
    let name_roles = NameRoles::load(&csharp_names).unwrap();
    let reader_input = CSharpReaderInput {
        csharp_names: &csharp_names,
        name_roles: &name_roles,
        inspection_kind,
    };
    let csharp_reading = read_csharp(to_tree(&syntax_root).root_node(), source_text, reader_input);
    DescribedReading {
        reading: csharp_reading,
        name_table: csharp_names.take_name_table(),
    }
}

/// Returns a mark, or no text if the fact is not set.
fn to_mark_text(is_marked: bool, mark_text: &'static str) -> &'static str {
    if is_marked {
        mark_text
    } else {
        ""
    }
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

    /// Writes a type with its type arguments.
    pub fn describe_type(&self, type_id: FactId) -> String {
        let Some(written_type) = self.reading.file_facts.written_types.get(type_id as usize) else {
            return "none".to_owned();
        };

        // write the types between the angle brackets
        let argument_texts: Vec<String> = written_type
            .arguments
            .iter()
            .map(|argument_id| self.describe_type(*argument_id))
            .collect();

        // a type with no arguments has no brackets
        let argument_text = if argument_texts.is_empty() {
            String::new()
        } else {
            format!("<{}>", argument_texts.join(", "))
        };
        format!("{}{argument_text}", self.name_text(written_type.name))
    }

    /// Writes a value the way the code would.
    pub fn describe_value(&self, expression_id: FactId) -> String {
        let file_facts = &self.reading.file_facts;
        let creation_operation = to_operation_index(expression_id)
            .and_then(|operation_index| file_facts.operations.get(operation_index))
            .filter(|operation_fact| operation_fact.kind == OperationKind::Construct);
        if let Some(creation_operation) = creation_operation {
            return format!("new {}", self.name_text(creation_operation.name));
        }

        // write any other value by its expression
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
            Expression::TypeName(type_name) => format!("type {}", self.name_text(type_name)),
            Expression::Typed {
                written_type,
                origin_id,
            } => format!(
                "({} = {})",
                self.describe_type(written_type),
                self.describe_value(origin_id)
            ),
            Expression::Result {
                receiver_id,
                member_name,
            } => format!("{}.{}()", self.describe_value(receiver_id), self.name_text(member_name)),
            Expression::Member {
                receiver_id,
                member_name,
            } => format!("{}.{}", self.describe_value(receiver_id), self.name_text(member_name)),
            Expression::Element(list_id) => format!("{}[]", self.describe_value(list_id)),
            Expression::LambdaInput {
                receiver_id,
                member_name,
                parameter_position,
                ..
            } => {
                let owner_text = format!("{}.{}", self.describe_value(receiver_id), self.name_text(member_name));
                let argument_text = if parameter_position.argument_name == NO_FACT {
                    (parameter_position.earlier_argument_count + 1).to_string()
                } else {
                    self.name_text(parameter_position.argument_name).to_owned()
                };

                // number the parameter from one, as the reader of a test does
                format!(
                    "{owner_text}({argument_text}#{})",
                    parameter_position.earlier_parameter_count + 1
                )
            }
            Expression::Own(_) => "this".to_owned(),
            Expression::Awaited(task_id) => format!("await {}", self.describe_value(task_id)),
            Expression::FixedSizeList => "fixed size list".to_owned(),
            Expression::UnlimitedSelect => "every row".to_owned(),
            Expression::KnownText(TextKind::Query) => "query".to_owned(),
            Expression::KnownText(TextKind::HostStart) => "host".to_owned(),
            Expression::KnownText(TextKind::Path) => "path".to_owned(),
            Expression::KnownText(TextKind::HtmlType) => "html type".to_owned(),
            Expression::KnownText(TextKind::Shell) => "shell".to_owned(),
            Expression::Choice {
                first_value,
                second_value,
            } => format!(
                "({} or {})",
                self.describe_value(first_value),
                self.describe_value(second_value)
            ),
        }
    }

    /// Writes one operation with its line, its arguments, the function around it and the contexts from the inside out.
    fn describe_operation(&self, operation_fact: &OperationFact) -> String {
        let file_facts = &self.reading.file_facts;
        let argument_values = file_facts.list_arguments(operation_fact).iter();
        let argument_texts: Vec<String> = argument_values
            .map(|argument_id| self.describe_value(*argument_id))
            .collect();
        let argument_text = argument_texts.join(", ");

        // write the name, the value before it and the written type
        let operation_name = self.name_text(operation_fact.name);
        let receiver_text = self.describe_value(operation_fact.receiver);
        let more_arguments_text = to_mark_text(operation_fact.has_more_arguments, ", …");

        // write the type between the angle brackets
        let type_text = if operation_fact.type_argument == NO_FACT {
            String::new()
        } else {
            format!("<{}>", self.describe_type(operation_fact.type_argument))
        };

        // write the operation the way the code does
        let mut operation_text = match operation_fact.kind {
            OperationKind::Call => {
                format!("{receiver_text}.{operation_name}{type_text}({argument_text}{more_arguments_text})")
            }
            OperationKind::BareCall => format!("{operation_name}{type_text}({argument_text}{more_arguments_text})"),
            OperationKind::Read => format!("{receiver_text}.{operation_name}"),
            OperationKind::Construct => format!("new {operation_name}({argument_text}{more_arguments_text})"),
            OperationKind::Write => format!("{receiver_text}.{operation_name} = {argument_text}"),
        };
        if operation_fact.is_awaited {
            operation_text = format!("await {operation_text}");
        }

        // name the function and the contexts
        if let Some(function_fact) = file_facts.functions.get(operation_fact.function as usize) {
            operation_text = format!("{operation_text} @{}", self.name_text(function_fact.name));
        }
        let mut context_id = operation_fact.context;
        while let Some(context_fact) = file_facts.contexts.get(context_id as usize) {
            let context_text = match context_fact.kind {
                ContextKind::Loop => format!(
                    "{}{}loop over {}",
                    to_mark_text(context_fact.is_while, "while "),
                    to_mark_text(context_fact.has_no_rows, "rowless "),
                    self.describe_value(context_fact.receiver)
                ),
                ContextKind::Lambda => format!(
                    "{}{}lambda of {}.{}",
                    to_mark_text(!context_fact.has_call, "callless "),
                    to_mark_text(context_fact.is_async, "async "),
                    self.describe_value(context_fact.receiver),
                    self.name_text(context_fact.name)
                ),
            };
            let literal_mark = to_mark_text(context_fact.has_literal_source, "fixed ");
            operation_text = format!("{operation_text} in {literal_mark}{context_text}");
            context_id = context_fact.parent;
        }
        format!("{} {operation_text}", operation_fact.line)
    }

    /// Lists the operations as one line each.
    pub fn list_operations(&self) -> Vec<String> {
        let file_operations = self.reading.file_facts.operations.iter();
        file_operations
            .map(|operation_fact| self.describe_operation(operation_fact))
            .collect()
    }

    /// Lists the named values as one line each, with the function or the lambda that takes the value.
    pub fn list_named_values(&self) -> Vec<String> {
        let file_facts = &self.reading.file_facts;
        let named_values = file_facts.named_values.iter();
        named_values
            .map(|named_value| {
                let function_fact = file_facts.functions.get(named_value.function as usize);
                format!(
                    "{} = {}{}{}",
                    self.name_text(named_value.name),
                    self.describe_value(named_value.value),
                    function_fact.map_or_else(String::new, |function_fact| format!(
                        " @{}",
                        self.name_text(function_fact.name)
                    )),
                    to_mark_text(named_value.context != NO_FACT, " in lambda")
                )
            })
            .collect()
    }

    /// Lists the symbols as one line each, with the kind, the name after its types, and the lines.
    pub fn list_symbols(&self) -> Vec<String> {
        let source_symbols = self.reading.symbols.iter();
        source_symbols
            .map(|source_symbol| {
                let container_text = source_symbol
                    .container
                    .as_ref()
                    .map_or_else(String::new, |container_name| format!("{container_name}."));

                // write where the comments before the declaration start
                let start_text = source_symbol
                    .start_line
                    .map_or_else(String::new, |start_line| format!("{start_line}<"));
                format!(
                    "{:?} {container_text}{} {start_text}{}-{}{}",
                    source_symbol.kind,
                    source_symbol.name,
                    source_symbol.line,
                    source_symbol.end_line,
                    to_mark_text(!source_symbol.exported, " private")
                )
            })
            .collect()
    }

    /// Lists the types as one line each, with the namespace, the types around the type, its marks and its bases.
    pub fn list_types(&self) -> Vec<String> {
        let file_facts = &self.reading.file_facts;
        let mut type_lines = Vec::new();
        for type_fact in &file_facts.types {
            // name the types around the type first
            let mut dotted_name = self.name_text(type_fact.name).to_owned();
            let mut container_id = type_fact.container;
            while let Some(container_fact) = file_facts.types.get(container_id as usize) {
                dotted_name = format!("{}.{dotted_name}", self.name_text(container_fact.name));
                container_id = container_fact.container;
            }

            // write the base types and the attributes
            let base_texts: Vec<String> = type_fact
                .supertypes
                .iter()
                .map(|base_id| self.describe_type(*base_id))
                .collect();

            // write each attribute by its name
            let annotation_texts: Vec<&str> = type_fact
                .annotations
                .iter()
                .map(|annotation_fact| self.name_text(annotation_fact.name))
                .collect();
            type_lines.push(format!(
                "{}{}{}|{dotted_name} [{}] : {}",
                to_mark_text(type_fact.is_private, "file "),
                to_mark_text(type_fact.is_partial, "partial "),
                self.name_text(type_fact.package_name),
                annotation_texts.join(", "),
                base_texts.join(", ")
            ));
        }
        type_lines
    }

    /// Lists the fields as one line each, with the type around the field, its own type and its marks.
    pub fn list_fields(&self) -> Vec<String> {
        let file_facts = &self.reading.file_facts;
        let field_lines = file_facts.fields.iter().map(|field_fact| {
            let owner_name = file_facts
                .types
                .get(field_fact.owner as usize)
                .map_or("", |type_fact| self.name_text(type_fact.name));
            format!(
                "{owner_name}.{}: {}{}{}{}{}{}{}",
                self.name_text(field_fact.name),
                self.describe_type(field_fact.written_type),
                to_mark_text(field_fact.is_private, " private"),
                to_mark_text(field_fact.is_constant, " constant"),
                to_mark_text(field_fact.is_virtual, " virtual"),
                to_mark_text(field_fact.is_fixed_size_list, " fixed size list"),
                to_mark_text(field_fact.is_unlimited_select, " every row"),
                to_mark_text(field_fact.is_loaded_on_read, " loaded on read")
            )
        });
        field_lines.collect()
    }

    /// Lists the functions as one line each, with the type around the function, its types, its marks and its line.
    pub fn list_functions(&self) -> Vec<String> {
        let file_facts = &self.reading.file_facts;
        let function_lines = file_facts.functions.iter().map(|function_fact| {
            let owner_name = file_facts
                .types
                .get(function_fact.owner as usize)
                .map_or("", |type_fact| self.name_text(type_fact.name));

            // write the type of each parameter
            let parameter_texts: Vec<String> = function_fact
                .parameters
                .iter()
                .map(|parameter_id| self.describe_type(*parameter_id))
                .collect();

            // write the attributes and the type that the function extends
            let annotation_texts: Vec<&str> = function_fact
                .annotations
                .iter()
                .map(|annotation_fact| self.name_text(annotation_fact.name))
                .collect();

            // only an extension method extends a type
            let receiver_text = if function_fact.extension_receiver == NO_FACT {
                String::new()
            } else {
                format!(" on {}", self.describe_type(function_fact.extension_receiver))
            };

            // name the number of needed arguments only where a call can leave some out
            let required_count = usize::from(function_fact.required_count);
            let required_text = if required_count == function_fact.parameters.len() {
                String::new()
            } else {
                format!(" needs {required_count}")
            };
            format!(
                "{} {owner_name}.{}({}): {}{receiver_text} [{}]{}{}{}{required_text}{}{}{}",
                function_fact.line,
                self.name_text(function_fact.name),
                parameter_texts.join(", "),
                self.describe_type(function_fact.return_type),
                annotation_texts.join(", "),
                to_mark_text(function_fact.is_private, " private"),
                to_mark_text(function_fact.is_suspend, " async"),
                to_mark_text(function_fact.is_local, " local"),
                to_mark_text(function_fact.has_variable_arguments, " variable arguments"),
                to_mark_text(function_fact.has_no_code, " no code"),
                to_mark_text(function_fact.has_fixed_result, " fixed result")
            )
        });
        function_lines.collect()
    }

    /// Lists the usings and the aliases as one line each.
    pub fn list_imports(&self) -> Vec<String> {
        let file_facts = &self.reading.file_facts;
        let mut import_lines: Vec<String> = file_facts
            .imports
            .iter()
            .map(|import_fact| {
                format!(
                    "{} {}{}{}{}",
                    import_fact.line,
                    to_mark_text(import_fact.is_global, "global "),
                    to_mark_text(import_fact.is_static, "static "),
                    self.name_text(import_fact.name),
                    to_mark_text(import_fact.is_inside_namespace, " inside")
                )
            })
            .collect();
        import_lines.extend(file_facts.type_aliases.iter().map(|type_alias| {
            format!(
                "{}{} = {}",
                to_mark_text(!type_alias.is_private, "global "),
                self.name_text(type_alias.name),
                self.describe_type(type_alias.written_type)
            )
        }));
        import_lines
    }

    /// Lists the type names and the value names that the file uses.
    pub fn list_used_names(&self) -> (Vec<&str>, Vec<&str>) {
        let file_facts = &self.reading.file_facts;
        let to_name_texts = |name_uses: &[NameUse]| {
            let name_texts = name_uses.iter().map(|name_use| self.name_text(name_use.name));
            name_texts.collect()
        };
        (
            to_name_texts(&file_facts.type_uses),
            to_name_texts(&file_facts.value_uses),
        )
    }
}
