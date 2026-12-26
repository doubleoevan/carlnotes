//! Writes the facts of a file as text, so that a test compares lines in place of numbered lists.

use std::borrow::Cow;

use crate::untyped_languages::facts::{
    ContextKind, DeclaredType, Expression, FactId, FileFacts, NO_FACT, ParameterKey,
};

/// Holds one file's facts with the names that they use.
pub struct DescribedFacts {
    /// Holds the facts.
    pub file_facts: FileFacts,
    /// Lists the names by their indexes.
    pub name_texts: Vec<String>,
}

/// Returns a mark, or no text if the fact is not set.
fn to_mark_text(is_mark_set: bool, mark_text: &'static str) -> &'static str {
    if is_mark_set {
        mark_text
    } else {
        ""
    }
}

impl DescribedFacts {
    /// Holds the facts and the names that a reader returns.
    pub fn new(file_facts: FileFacts, name_texts: Vec<Cow<'_, str>>) -> Self {
        Self {
            file_facts,
            name_texts: name_texts.into_iter().map(Cow::into_owned).collect(),
        }
    }

    /// Returns a name.
    pub fn name_text(&self, name_id: FactId) -> &str {
        self.name_texts.get(name_id as usize).map_or("", String::as_str)
    }

    /// Writes a type's name, or a mark for an anonymous class.
    pub fn type_name(&self, type_id: FactId) -> &str {
        let type_fact = self.file_facts.types.get(type_id as usize);
        type_fact
            .map(|type_fact| self.name_text(type_fact.name))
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
            Expression::Unknown => "?".to_owned(),
            Expression::Constant => "constant".to_owned(),
            Expression::Text(text_id) => format!("'{}'", self.name_text(text_id)),
            Expression::Query {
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
            Expression::Address {
                address_text,
                has_fixed_host,
            } => {
                format!(
                    "{}address({})",
                    to_mark_text(has_fixed_host, "fixed "),
                    self.describe_value(address_text)
                )
            }
            Expression::Joined(value_list) => format!("join({})", self.describe_list(value_list)),
            Expression::Choice(value_list) => format!("choice({})", self.describe_list(value_list)),
            Expression::Typed(declared_type) => format!("({})", self.describe_type(declared_type)),
            Expression::ClassName(class_name) => self.name_text(class_name).to_owned(),
            Expression::OwnObject(type_id) => format!("this({})", self.type_name(type_id)),
            Expression::OwnClass(type_id) => format!("self({})", self.type_name(type_id)),
            Expression::ParentClass(type_id) => format!("parent({})", self.type_name(type_id)),
            Expression::ClassConstant {
                class_value,
                constant_name,
            } => format!(
                "{}::{}",
                self.describe_value(class_value),
                self.name_text(constant_name)
            ),
            Expression::ConstantName {
                constant_name,
                namespace_name,
            } => {
                format!(
                    "constant({}|{})",
                    self.name_text(namespace_name),
                    self.name_text(constant_name)
                )
            }
            Expression::RequestValue { .. } => "request".to_owned(),
            Expression::OwnFolder => "folder".to_owned(),
            Expression::OwnPath => "path".to_owned(),
            Expression::PassedVariable(variable_name) => format!("passed({})", self.name_text(variable_name)),
            Expression::Parameter { parameter_key, .. } => match parameter_key {
                ParameterKey::Index(parameter_index) => format!("argument {parameter_index}"),
                ParameterKey::Label(argument_label) => format!("argument {}", self.name_text(argument_label)),
            },
            Expression::Property {
                object_value,
                property_name,
            } => format!(
                "{}->{}",
                self.describe_value(object_value),
                self.name_text(property_name)
            ),
            Expression::Call {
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
            Expression::FunctionCall {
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
            Expression::New {
                class_value,
                argument_list,
            } => {
                format!(
                    "new {}({})",
                    self.describe_value(class_value),
                    self.describe_list(argument_list)
                )
            }
            Expression::Element(list_value) => format!("{}[]", self.describe_value(list_value)),
            Expression::ItemOf(list_value) => format!("item({})", self.describe_value(list_value)),
            Expression::KeyOf(list_value) => format!("key({})", self.describe_value(list_value)),
            Expression::Array(item_list) => format!("[{}]", self.describe_list(item_list)),
            Expression::AppendedList {
                earlier_list,
                added_item,
            } => format!(
                "{}+{}",
                self.describe_value(earlier_list),
                self.describe_value(added_item)
            ),
            Expression::NamedArgument {
                argument_name,
                argument_value,
            } => format!(
                "{}: {}",
                self.name_text(argument_name),
                self.describe_value(argument_value)
            ),
            Expression::Spread(list_value) => format!("...{}", self.describe_value(list_value)),
            Expression::Closure(context_id) => {
                let closure_context = &self.file_facts.contexts[context_id as usize];
                format!("closure({})", self.describe_value(closure_context.returned_value))
            }
            Expression::ClosureParameter {
                context_id,
                parameter_index,
            } => {
                // name the call that receives the closure
                let receiving_call = self
                    .file_facts
                    .expression(self.file_facts.contexts[context_id as usize].list_or_call);
                let receiver_name = match receiving_call {
                    Expression::Call {
                        method_name: called_name,
                        ..
                    }
                    | Expression::FunctionCall {
                        function_name: called_name,
                        ..
                    } => self.name_text(called_name),
                    _ => "nothing",
                };
                format!("parameter {parameter_index} of {receiver_name}")
            }
            Expression::ChangedVariable {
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
        let operation_lines = file_facts.operations.iter().map(|operation_fact| {
            let mut operation_line = format!(
                "{} {}",
                operation_fact.line,
                self.describe_value(operation_fact.expression)
            );
            let mut context_id = operation_fact.context;
            while let Some(context_fact) = file_facts.contexts.get(context_id as usize) {
                operation_line.push_str(match context_fact.kind {
                    ContextKind::ItemLoop => " in foreach",
                    ContextKind::ConditionLoop => " in loop",
                    ContextKind::Closure => " in closure",
                    ContextKind::Batch => " in batch",
                });
                context_id = context_fact.parent;
            }

            // name the function around the operation
            if let Some(function_fact) = file_facts.functions.get(operation_fact.function as usize) {
                operation_line = format!("{operation_line} @{}", self.name_text(function_fact.name));
            }
            operation_line
        });
        operation_lines.collect()
    }

    /// Lists the functions as one line each, with the type, the returned type and the returned values.
    pub fn list_functions(&self) -> Vec<String> {
        let function_lines = self.file_facts.functions.iter().map(|function_fact| {
            let returned_values = function_fact.returned_values.iter();
            let returned_texts: Vec<String> = returned_values
                .map(|returned_value| self.describe_value(*returned_value))
                .collect();

            // name the type of a method before the method
            let owner_text = if function_fact.owner == NO_FACT {
                String::new()
            } else {
                format!("{}.", self.type_name(function_fact.owner))
            };
            format!(
                "{owner_text}{}: {} = {}",
                self.name_text(function_fact.name),
                self.describe_type(function_fact.return_type),
                returned_texts.join(" | ")
            )
        });
        function_lines.collect()
    }

    /// Lists the types as one line each, with the line, the kind, the name and the ancestors.
    pub fn list_types(&self) -> Vec<String> {
        let type_lines = self.file_facts.types.iter().map(|type_fact| {
            let ancestor_names: Vec<&str> = type_fact
                .ancestor_names
                .iter()
                .map(|ancestor_name| self.name_text(*ancestor_name))
                .collect();
            format!(
                "{} {:?} {} {}",
                type_fact.line,
                type_fact.kind,
                self.name_text(type_fact.name),
                ancestor_names.join(" ")
            )
        });
        type_lines.collect()
    }

    /// Lists the properties as one line each, with the type, the first value and the assigned one.
    pub fn list_properties(&self) -> Vec<String> {
        let property_lines = self.file_facts.properties.iter().map(|property_fact| {
            format!(
                "{}->{}: {} = {} then {}{}{}{}{}",
                self.type_name(property_fact.owner),
                self.name_text(property_fact.name),
                self.describe_type(property_fact.declared_type),
                self.describe_value(property_fact.default_value),
                self.describe_value(property_fact.assigned_value),
                to_mark_text(property_fact.is_reassigned, " again"),
                to_mark_text(property_fact.has_added_items, " and more"),
                to_mark_text(property_fact.is_set_on_other_object, " and on another object"),
                to_mark_text(property_fact.has_checked_value, " and checked"),
            )
        });
        property_lines.collect()
    }

    /// Lists the constants as one line each.
    pub fn list_constants(&self) -> Vec<String> {
        let constant_lines = self.file_facts.constants.iter().map(|constant_fact| {
            format!(
                "{}::{} = {}",
                self.type_name(constant_fact.owner),
                self.name_text(constant_fact.name),
                self.describe_value(constant_fact.value)
            )
        });
        constant_lines.collect()
    }

    /// Lists the attributes as one line each, with the line, the name, the declaration and the arguments.
    pub fn list_attributes(&self) -> Vec<String> {
        let attribute_lines = self.file_facts.attributes.iter().map(|attribute_fact| {
            format!(
                "{} {} {:?} ({})",
                attribute_fact.line,
                self.name_text(attribute_fact.class_name),
                attribute_fact.target,
                self.describe_list(attribute_fact.argument_list)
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
        let import_lines = self.file_facts.imports.iter().map(|import_fact| {
            let (full_name, local_name) = (
                self.name_text(import_fact.full_name),
                self.name_text(import_fact.local_name),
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
