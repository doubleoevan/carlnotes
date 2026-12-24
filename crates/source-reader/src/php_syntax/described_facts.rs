//! Writes the facts of a PHP source as text, so that a test compares lines in place of numbered lists.

use std::borrow::Cow;

use crate::language::SyntaxLanguage;
use crate::php_syntax::fact_builder::FactBuilder;
use crate::php_syntax::facts::{ContextKind, DeclaredType, FactId, NO_FACT, PhpExpression, PhpFileFacts};
use crate::php_syntax::php_reader::read_php;
use crate::syntax_tree::{PARSE_TIME_LIMIT, parse_source, to_tree};

/// Holds one file's facts with the names that they use.
pub(super) struct DescribedFacts {
    /// Holds the facts.
    pub file_facts: PhpFileFacts,
    /// Lists the names by their indexes.
    pub name_texts: Vec<String>,
}

/// Reads a source's facts.
pub(super) fn read_facts(source_text: &str) -> DescribedFacts {
    let syntax_root = parse_source(source_text, SyntaxLanguage::Php, PARSE_TIME_LIMIT)
        .ok()
        .unwrap();
    let php_reading = read_php(to_tree(&syntax_root).root_node(), source_text, true);
    DescribedFacts {
        file_facts: php_reading.file_facts,
        name_texts: php_reading.name_texts.into_iter().map(Cow::into_owned).collect(),
    }
}

/// Returns the facts of a template's reader.
pub(super) fn to_described_facts(fact_builder: FactBuilder<'_>) -> DescribedFacts {
    DescribedFacts {
        file_facts: fact_builder.file_facts,
        name_texts: fact_builder.name_texts.into_iter().map(Cow::into_owned).collect(),
    }
}

/// Returns a mark, or no text if the fact is not set.
pub(super) fn to_mark_text(is_mark_set: bool, mark_text: &'static str) -> &'static str {
    if is_mark_set {
        mark_text
    } else {
        ""
    }
}

impl DescribedFacts {
    /// Returns a name.
    pub fn name_text(&self, name_id: FactId) -> &str {
        self.name_texts.get(name_id as usize).map_or("", String::as_str)
    }

    /// Writes a type's name, or a mark for an anonymous class.
    pub fn type_name(&self, type_id: FactId) -> &str {
        let php_type = self.file_facts.types.get(type_id as usize);
        php_type
            .map(|php_type| self.name_text(php_type.name))
            .filter(|full_name| !full_name.is_empty())
            .unwrap_or("anonymous")
    }

    /// Writes the values of a list with commas between them.
    fn describe_list(&self, list_id: FactId) -> String {
        let list_values = self.file_facts.list_values(list_id);
        list_values
            .iter()
            .map(|list_value| self.describe_value(*list_value))
            .collect::<Vec<_>>()
            .join(", ")
    }

    /// Writes a declared type.
    pub fn describe_type(&self, declared_type: DeclaredType) -> String {
        let element_text = if declared_type.element_class_name == NO_FACT {
            String::new()
        } else {
            format!("<{}>", self.name_text(declared_type.element_class_name))
        };

        // write the class with its marks before the element
        let own_text = to_mark_text(declared_type.is_own_class, "own");
        let number_text = to_mark_text(declared_type.is_number, "number");
        let loaded_text = to_mark_text(declared_type.has_no_relations_loaded, " with nothing");
        let class_name = self.name_text(declared_type.class_name);
        format!("{class_name}{own_text}{number_text}{element_text}{loaded_text}")
    }

    /// Writes a value the way the code would.
    pub fn describe_value(&self, expression_id: FactId) -> String {
        match self.file_facts.expression(expression_id) {
            PhpExpression::Unknown => "?".to_owned(),
            PhpExpression::Constant => "constant".to_owned(),
            PhpExpression::Text(text_id) => format!("'{}'", self.name_text(text_id)),
            PhpExpression::Query {
                query_text,
                is_unlimited_query,
                ..
            } => {
                format!(
                    "{}query({})",
                    to_mark_text(is_unlimited_query, "unlimited "),
                    self.describe_value(query_text)
                )
            }
            PhpExpression::Address {
                address_text,
                has_fixed_host,
            } => {
                format!(
                    "{}address({})",
                    to_mark_text(has_fixed_host, "fixed "),
                    self.describe_value(address_text)
                )
            }
            PhpExpression::Joined(value_list) => format!("join({})", self.describe_list(value_list)),
            PhpExpression::Choice(value_list) => format!("choice({})", self.describe_list(value_list)),
            PhpExpression::Typed(declared_type) => format!("({})", self.describe_type(declared_type)),
            PhpExpression::ClassName(class_name) => self.name_text(class_name).to_owned(),
            PhpExpression::OwnObject(type_id) => format!("this({})", self.type_name(type_id)),
            PhpExpression::OwnClass(type_id) => format!("self({})", self.type_name(type_id)),
            PhpExpression::ParentClass(type_id) => format!("parent({})", self.type_name(type_id)),
            PhpExpression::ClassConstant {
                class_value,
                constant_name,
            } => format!(
                "{}::{}",
                self.describe_value(class_value),
                self.name_text(constant_name)
            ),
            PhpExpression::ConstantName {
                constant_name,
                namespace_name,
            } => {
                format!(
                    "constant({}|{})",
                    self.name_text(namespace_name),
                    self.name_text(constant_name)
                )
            }
            PhpExpression::RequestValue { .. } => "request".to_owned(),
            PhpExpression::OwnFolder => "folder".to_owned(),
            PhpExpression::OwnPath => "path".to_owned(),
            PhpExpression::PassedVariable(variable_name) => format!("passed({})", self.name_text(variable_name)),
            PhpExpression::Property {
                object_value,
                property_name,
            } => format!(
                "{}->{}",
                self.describe_value(object_value),
                self.name_text(property_name)
            ),
            PhpExpression::Call {
                object_value,
                method_name,
                argument_list,
            } => {
                let argument_text = self.describe_list(argument_list);
                format!(
                    "{}->{}({argument_text})",
                    self.describe_value(object_value),
                    self.name_text(method_name)
                )
            }
            PhpExpression::FunctionCall {
                function_name,
                namespace_name,
                argument_list,
            } => {
                let argument_text = self.describe_list(argument_list);
                format!(
                    "{}|{}({argument_text})",
                    self.name_text(namespace_name),
                    self.name_text(function_name)
                )
            }
            PhpExpression::New {
                class_value,
                argument_list,
            } => {
                format!(
                    "new {}({})",
                    self.describe_value(class_value),
                    self.describe_list(argument_list)
                )
            }
            PhpExpression::Element(list_value) => format!("{}[]", self.describe_value(list_value)),
            PhpExpression::ItemOf(list_value) => format!("item({})", self.describe_value(list_value)),
            PhpExpression::KeyOf(list_value) => format!("key({})", self.describe_value(list_value)),
            PhpExpression::Array(item_list) => format!("[{}]", self.describe_list(item_list)),
            PhpExpression::AppendedList {
                earlier_list,
                added_item,
            } => format!(
                "{}+{}",
                self.describe_value(earlier_list),
                self.describe_value(added_item)
            ),
            PhpExpression::NamedArgument {
                argument_name,
                argument_value,
            } => format!(
                "{}: {}",
                self.name_text(argument_name),
                self.describe_value(argument_value)
            ),
            PhpExpression::Spread(list_value) => format!("...{}", self.describe_value(list_value)),
            PhpExpression::Closure(context_id) => {
                let closure_context = &self.file_facts.contexts[context_id as usize];
                format!("closure({})", self.describe_value(closure_context.returned_value))
            }
            PhpExpression::ClosureParameter {
                context_id,
                parameter_index,
            } => {
                // name the call that receives the closure
                let receiving_call = self
                    .file_facts
                    .expression(self.file_facts.contexts[context_id as usize].list_or_call);
                let receiver_name = match receiving_call {
                    PhpExpression::Call {
                        method_name: called_name,
                        ..
                    }
                    | PhpExpression::FunctionCall {
                        function_name: called_name,
                        ..
                    } => self.name_text(called_name),
                    _ => "nothing",
                };
                format!("parameter {parameter_index} of {receiver_name}")
            }
            PhpExpression::ChangedVariable {
                earlier_value,
                changing_call,
            } => {
                format!(
                    "changed({} by {})",
                    self.describe_value(earlier_value),
                    self.describe_value(changing_call)
                )
            }
        }
    }

    /// Lists the calls of a function `show`, which a test calls to see what a variable holds.
    pub fn list_shown_values(&self) -> Vec<String> {
        let operation_lines = self.list_operations().into_iter();
        operation_lines
            .filter(|operation_line| operation_line.contains("|show("))
            .collect()
    }

    /// Lists the operations as one line each, with the line, the value, the contexts from the innermost one and the
    /// function.
    pub fn list_operations(&self) -> Vec<String> {
        let file_facts = &self.file_facts;
        let operation_lines = file_facts.operations.iter().map(|php_operation| {
            let mut operation_line = format!(
                "{} {}",
                php_operation.line,
                self.describe_value(php_operation.expression)
            );
            let mut context_id = php_operation.context;
            while let Some(php_context) = file_facts.contexts.get(context_id as usize) {
                operation_line.push_str(match php_context.kind {
                    ContextKind::ItemLoop => " in foreach",
                    ContextKind::ConditionLoop => " in loop",
                    ContextKind::Closure => " in closure",
                    ContextKind::Batch => " in batch",
                });
                context_id = php_context.parent;
            }

            // name the function around the operation
            if let Some(php_function) = file_facts.functions.get(php_operation.function as usize) {
                operation_line = format!("{operation_line} @{}", self.name_text(php_function.name));
            }
            operation_line
        });
        operation_lines.collect()
    }

    /// Lists the functions as one line each, with the type, the returned type and the returned values.
    pub fn list_functions(&self) -> Vec<String> {
        let function_lines = self.file_facts.functions.iter().map(|php_function| {
            let returned_values = php_function.returned_values.iter();
            let returned_texts: Vec<String> = returned_values
                .map(|returned_value| self.describe_value(*returned_value))
                .collect();

            // name the type of a method before the method
            let owner_text = if php_function.owner == NO_FACT {
                String::new()
            } else {
                format!("{}.", self.type_name(php_function.owner))
            };
            format!(
                "{owner_text}{}: {} = {}",
                self.name_text(php_function.name),
                self.describe_type(php_function.return_type),
                returned_texts.join(" | ")
            )
        });
        function_lines.collect()
    }

    /// Lists the types as one line each, with the line, the kind, the name and the ancestors.
    pub fn list_types(&self) -> Vec<String> {
        let type_lines = self.file_facts.types.iter().map(|php_type| {
            let ancestor_names: Vec<&str> = php_type
                .ancestor_names
                .iter()
                .map(|ancestor_name| self.name_text(*ancestor_name))
                .collect();
            format!(
                "{} {:?} {} {}",
                php_type.line,
                php_type.kind,
                self.name_text(php_type.name),
                ancestor_names.join(" ")
            )
        });
        type_lines.collect()
    }

    /// Lists the properties as one line each, with the type, the first value and the assigned one.
    pub fn list_properties(&self) -> Vec<String> {
        let property_lines = self.file_facts.properties.iter().map(|php_property| {
            format!(
                "{}->{}: {} = {} then {}{}{}{}",
                self.type_name(php_property.owner),
                self.name_text(php_property.name),
                self.describe_type(php_property.declared_type),
                self.describe_value(php_property.default_value),
                self.describe_value(php_property.assigned_value),
                to_mark_text(php_property.is_reassigned, " again"),
                to_mark_text(php_property.has_added_items, " and more"),
                to_mark_text(php_property.is_set_on_other_object, " and on another object"),
            )
        });
        property_lines.collect()
    }

    /// Lists the constants as one line each.
    pub fn list_constants(&self) -> Vec<String> {
        let constant_lines = self.file_facts.constants.iter().map(|php_constant| {
            format!(
                "{}::{} = {}",
                self.type_name(php_constant.owner),
                self.name_text(php_constant.name),
                self.describe_value(php_constant.value)
            )
        });
        constant_lines.collect()
    }

    /// Lists the attributes as one line each, with the line, the name, the declaration and the arguments.
    pub fn list_attributes(&self) -> Vec<String> {
        let attribute_lines = self.file_facts.attributes.iter().map(|php_attribute| {
            format!(
                "{} {} {:?} ({})",
                php_attribute.line,
                self.name_text(php_attribute.class_name),
                php_attribute.target,
                self.describe_list(php_attribute.argument_list)
            )
        });
        attribute_lines.collect()
    }

    /// Lists the calls that count for every file.
    pub fn list_declaring_calls(&self) -> Vec<String> {
        let declaring_calls = self.file_facts.declaring_calls.iter();
        declaring_calls
            .map(|declaring_call| self.describe_value(*declaring_call))
            .collect()
    }

    /// Lists the relations that the file loads and then the ones that every row of the file brings.
    pub fn list_loaded_relation_names(&self) -> [Vec<&str>; 2] {
        let name_lists = [
            &self.file_facts.loaded_relation_names,
            &self.file_facts.assigned_relation_names,
        ];
        name_lists.map(|relation_names| {
            relation_names
                .iter()
                .map(|relation_name| self.name_text(*relation_name))
                .collect()
        })
    }

    /// Lists the properties that the file sets on other objects and classes.
    pub fn list_changed_property_names(&self) -> Vec<&str> {
        let property_names = self.file_facts.changed_property_names.iter();
        property_names
            .map(|property_name| self.name_text(*property_name))
            .collect()
    }

    /// Lists everything that the file declares except its functions.
    pub fn list_declared_values(&self) -> Vec<String> {
        let import_lines = self.file_facts.imports.iter().map(|php_import| {
            let (full_name, local_name) = (
                self.name_text(php_import.full_name),
                self.name_text(php_import.local_name),
            );
            format!("use {full_name} as {local_name}")
        });

        // add the lines of every other kind
        let mut value_lines: Vec<String> = import_lines.collect();
        value_lines.extend(self.list_types());
        value_lines.extend(self.list_properties());
        value_lines.extend(self.list_constants());

        // add the attributes and the facts that belong to the whole file
        value_lines.extend(self.list_attributes());
        value_lines.extend(self.list_declaring_calls());
        value_lines.push(format!("request line {:?}", self.file_facts.request_line));
        value_lines.push(format!(
            "aliases {}",
            self.describe_value(self.file_facts.configured_aliases)
        ));

        // add the relations that the file loads and the properties that it sets on other objects
        value_lines.push(format!("loaded {:?}", self.list_loaded_relation_names()));
        value_lines.push(format!("changed {:?}", self.list_changed_property_names()));
        value_lines
    }
}
