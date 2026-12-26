//! Finds the templates that a PHP file renders and the variables that it passes to them.

use std::collections::HashMap;

use crate::name_table::{FactId, NO_FACT};
use crate::repository_path::join_path;
use crate::untyped_languages::facts::{AttributeTarget, Expression, UNKNOWN_EXPRESSION};
use crate::untyped_languages::file_links::RenderedTemplate;
use crate::untyped_languages::known_values::{KnownValue, KnownValueReader};
use crate::untyped_languages::linked_rules::TemplateLists;
use crate::untyped_languages::name_roles::AttributeRole;
use crate::untyped_languages::used_operations::{OperationKind, UsedOperation};
use crate::untyped_languages::value_types::ValueType;
use crate::untyped_languages::value_typing::FileTyping;

/// Names the function that joins arrays of variables.
const MERGE_FUNCTION: &str = "array_merge";

/// Starts the name of a method that passes the variable which the rest of its name says, as `withOrders($orders)` does.
const VARIABLE_METHOD_START: &str = "with";

/// Lists the labels of the template's name in an attribute.
const ATTRIBUTE_LABELS: [&str; 2] = ["template", "name"];

/// Limits the values that the search for the templates' variables reads in one file. An item of an array takes two of
/// them, its key and its value.
const MAXIMUM_DATA_VALUES: usize = 16_384;

/// Limits the calls between the call that renders a template and a later one that passes more data to it.
const MAXIMUM_CHAIN_CALLS: usize = 64;

/// Finds the templates that one file renders.
struct TemplateFinder<'typing, 'link, 'read> {
    /// Types the file's values.
    file_typing: &'typing FileTyping<'link, 'read>,
    /// Reads the names of the templates.
    known_value_reader: &'typing mut KnownValueReader<'link, 'read>,
    /// Holds the calls that render a template.
    template_lists: &'link TemplateLists,
    /// Finds the templates of a call among the rendered ones by the call's value.
    call_templates: HashMap<FactId, std::ops::Range<usize>>,
    /// Lists the rendered templates.
    rendered_templates: Vec<RenderedTemplate<'link>>,
    /// Counts the values that the search for variables can still read.
    remaining_values: usize,
}

/// Lists the templates that a file renders, from its calls and its attributes.
pub fn list_rendered_templates<'link, 'read>(
    file_typing: &FileTyping<'link, 'read>,
    known_value_reader: &mut KnownValueReader<'link, 'read>,
    used_operations: &[UsedOperation],
) -> Vec<RenderedTemplate<'link>> {
    let mut template_finder = TemplateFinder {
        file_typing,
        known_value_reader,
        template_lists: &file_typing.link_index.linked_rules.template_lists,
        call_templates: HashMap::new(),
        rendered_templates: Vec::new(),
        remaining_values: MAXIMUM_DATA_VALUES,
    };

    // read the calls in order, because one that passes more data stands after the call that renders the template
    for used_operation in used_operations {
        template_finder.read_call(used_operation);
        template_finder.add_chained_variables(used_operation);
    }
    template_finder.add_attribute_templates();
    template_finder.rendered_templates
}

impl TemplateFinder<'_, '_, '_> {
    /// Adds the templates that a call renders.
    fn read_call(&mut self, used_operation: &UsedOperation) {
        let (file_typing, template_lists) = (self.file_typing, self.template_lists);
        let link_index = file_typing.link_index;
        let used_name = link_index.name_key(used_operation.operation_name);
        let is_creation = used_operation.operation_kind == OperationKind::Creation;
        if !is_creation && !template_lists.call_names.contains(&used_name) {
            return;
        }

        // find the entry of the call
        let template_call = template_lists.template_calls.iter().find(|template_call| {
            used_operation.is_listed_function(file_typing, &template_call.functions)
                || used_operation.is_listed(file_typing, &template_call.operations)
        });

        // leave out a call of another class, as most calls of a listed name are
        let Some(template_call) = template_call else {
            return;
        };

        // read the data once for every template that the call names
        let is_data_label = |argument_label: &str| {
            template_call
                .data_labels
                .iter()
                .any(|data_label| data_label == argument_label)
        };
        let data_values = file_typing.list_arguments(
            used_operation.argument_list,
            is_data_label,
            template_call.data_argument_index,
        );
        let template_variables = self.list_template_variables(data_values.collect());

        // add each template that a file of the project holds
        let first_index = self.rendered_templates.len();
        let is_name_label = |argument_label: &str| {
            template_call
                .name_labels
                .iter()
                .any(|name_label| name_label == argument_label)
        };
        for name_value in file_typing.list_arguments(
            used_operation.argument_list,
            is_name_label,
            template_call.name_argument_index,
        ) {
            self.add_template(name_value, &template_variables);
        }

        // keep the templates of the call, because a later one of the chain can pass more data
        let template_indexes = first_index..self.rendered_templates.len();
        self.call_templates
            .insert(used_operation.operation_fact.expression, template_indexes);
    }

    /// Adds the variables that a later call of the chain passes, as in `view('orders.index')->with('orders', $orders)`.
    fn add_chained_variables(&mut self, used_operation: &UsedOperation) {
        if used_operation.operation_kind != OperationKind::Method || self.call_templates.is_empty() {
            return;
        }

        // read the name of the method
        let link_index = self.file_typing.link_index;
        let method_text = link_index.name_table.text(used_operation.operation_name);
        let is_data_method = self
            .template_lists
            .data_methods
            .contains(&link_index.name_key(used_operation.operation_name));

        // leave out any other method, which passes no data
        let name_end = method_text.strip_prefix(VARIABLE_METHOD_START);
        if !is_data_method && name_end.is_none() {
            return;
        }

        // go back to the call that renders the template. many other objects have a method called `with`
        let Some(template_indexes) = self.find_template_indexes(used_operation.object_value) else {
            return;
        };

        // read the variables. `with` takes a name and a value or an array, and `withOrders($orders)` names its variable
        // in the method
        let mut template_variables = Vec::new();
        let argument_values = self.file_typing.file_facts.list_values(used_operation.argument_list);
        match (argument_values, name_end) {
            ([name_value, data_value], _) if is_data_method => {
                if let Expression::Text(variable_name) = self.file_typing.file_facts.expression(*name_value) {
                    template_variables.push((variable_name, *data_value));
                }
            }
            ([data_value], _) if is_data_method => template_variables = self.list_template_variables(vec![*data_value]),
            ([data_value], Some(name_end))
                if name_end.starts_with(|first_letter: char| first_letter.is_ascii_uppercase()) =>
            {
                let variable_text = format!("{}{}", name_end[..1].to_ascii_lowercase(), &name_end[1..]);
                let variable_name = link_index.name_table.find(&variable_text);
                template_variables.extend(variable_name.map(|variable_name| (variable_name, *data_value)));
            }
            _ => return,
        }

        // give the data to every template of the call
        let variable_types = self.type_variables(&template_variables);
        for rendered_template in &mut self.rendered_templates[template_indexes] {
            rendered_template.variables.extend(&variable_types);
        }
    }

    /// Finds the templates of the call that a chain of calls goes back to.
    fn find_template_indexes(&self, object_value: FactId) -> Option<std::ops::Range<usize>> {
        let mut next_value = object_value;
        for _ in 0..MAXIMUM_CHAIN_CALLS {
            if let Some(template_indexes) = self.call_templates.get(&next_value) {
                return Some(template_indexes.clone());
            }

            // step to the value that the call is made on
            next_value = match self.file_typing.file_facts.expression(next_value) {
                Expression::Call { object_value, .. } => object_value,
                Expression::ChangedVariable {
                    earlier_value: inner_value,
                    ..
                }
                | Expression::NamedArgument {
                    argument_value: inner_value,
                    ..
                } => inner_value,
                _ => return None,
            };
        }
        None
    }

    /// Adds the templates that attributes name. The method below such an attribute returns the template's data.
    fn add_attribute_templates(&mut self) {
        let (file_typing, file_facts) = (self.file_typing, self.file_typing.file_facts);
        let link_index = file_typing.link_index;
        for attribute_fact in &file_facts.attributes {
            let attribute_name = link_index.name_key(attribute_fact.class_name);
            if link_index.linked_rules.attribute_role(attribute_name) != Some(AttributeRole::Template) {
                continue;
            }

            // read every value that the method returns
            let returned_values = match attribute_fact.target {
                AttributeTarget::Function(function_index) => file_facts
                    .functions
                    .get(function_index as usize)
                    .map_or(&[][..], |function_fact| &function_fact.returned_values),
                _ => &[],
            };
            let template_variables = self.list_template_variables(returned_values.to_vec());

            // read the name, which stands first or after its label
            let is_name_label = |argument_label: &str| ATTRIBUTE_LABELS.contains(&argument_label);
            for name_value in file_typing.list_arguments(attribute_fact.argument_list, is_name_label, 0) {
                self.add_template(name_value, &template_variables);
            }
        }
    }

    /// Lists the names and the values of the variables that the data of a template holds, up to the file's limit.
    fn list_template_variables(&mut self, mut waiting_values: Vec<FactId>) -> Vec<(FactId, FactId)> {
        let file_facts = self.file_typing.file_facts;
        let mut template_variables = Vec::new();

        // read each value and then the ones that it holds. `array_merge` and `??` join several arrays
        while let Some(data_value) = waiting_values.pop() {
            let (is_array, value_list) = match file_facts.expression(data_value) {
                Expression::Array(value_list) => (true, value_list),
                Expression::Choice(value_list) => (false, value_list),
                Expression::FunctionCall {
                    function_name,
                    argument_list,
                    ..
                } if self.is_merge_function(function_name) => (false, argument_list),
                _ => continue,
            };

            // stop before a list that passes the limit
            let inner_values = file_facts.list_values(value_list);
            let Some(remaining_values) = self.remaining_values.checked_sub(inner_values.len()) else {
                break;
            };
            self.remaining_values = remaining_values;

            // go on with each value of a choice or of a merge, because it can be an array of its own
            if !is_array {
                waiting_values.extend(inner_values);
                continue;
            }

            // read each key as the name of a variable. an item with no key can spread another array
            let (item_pairs, _) = inner_values.as_chunks::<2>();
            for [key_value, item_value] in item_pairs {
                match (file_facts.expression(*key_value), file_facts.expression(*item_value)) {
                    (Expression::Text(variable_name), _) => template_variables.push((variable_name, *item_value)),
                    (Expression::Unknown, Expression::Spread(inner_value)) => waiting_values.push(inner_value),
                    _ => {}
                }
            }
        }
        template_variables
    }

    /// Says whether a function joins arrays.
    fn is_merge_function(&self, function_name: FactId) -> bool {
        let function_text = self.file_typing.link_index.name_table.text(function_name);
        function_text.eq_ignore_ascii_case(MERGE_FUNCTION)
    }

    /// Adds the template that a value names with the variables that it gets.
    fn add_template(&mut self, name_value: FactId, template_variables: &[(FactId, FactId)]) {
        if name_value == UNKNOWN_EXPRESSION {
            return;
        }
        let KnownValue::Text(template_name) = self.known_value_reader.read_known_value(name_value) else {
            return;
        };

        // find the file of the template in the project
        if let Some(template_path) = self.find_template_path(&template_name) {
            self.rendered_templates.push(RenderedTemplate {
                path: template_path,
                variables: self.type_variables(template_variables),
                rendering_function: NO_FACT,
            });
        }
    }

    /// Types the variables of a template. The template itself runs once, so an element of a list counts as one row.
    fn type_variables(&self, template_variables: &[(FactId, FactId)]) -> Vec<(FactId, ValueType)> {
        let typed_variables = template_variables.iter().map(|(variable_name, variable_value)| {
            let value_type = ValueType {
                is_item: false,
                is_lazy: false,
                ..self.file_typing.value_type(*variable_value)
            };
            (*variable_name, value_type)
        });
        typed_variables.collect()
    }
}

impl<'link> TemplateFinder<'_, 'link, '_> {
    /// Finds the file of a template below one of the project's template folders. `orders.index` and `orders/index` name
    /// the same one.
    fn find_template_path(&self, template_name: &str) -> Option<&'link str> {
        // leave out a name such as `mail::message` or `@Shop/index.html.twig`, which belongs to a package
        if template_name.contains("::") || template_name.starts_with('@') {
            return None;
        }
        let link_index = self.file_typing.link_index;
        let project_id = self.file_typing.linked_file.project_id;
        let project_folder = link_index.linked_projects.root_folder(project_id);
        let name_with_slashes = template_name.replace('.', "/");

        // try the name with each ending and then as it is written
        self.template_lists.template_folders.iter().find_map(|template_folder| {
            let template_folder = join_path(project_folder, template_folder)?;
            let template_endings = self.template_lists.template_endings.iter();
            let file_names = template_endings
                .flat_map(|template_ending| {
                    [&name_with_slashes, template_name].map(|path_name| format!("{path_name}{template_ending}"))
                })
                .chain([template_name.to_owned()]);

            // take the first file that the selection holds
            let mut file_paths = file_names.filter_map(|file_name| join_path(&template_folder, &file_name));
            file_paths.find_map(|file_path| link_index.find_path(&file_path))
        })
    }
}
