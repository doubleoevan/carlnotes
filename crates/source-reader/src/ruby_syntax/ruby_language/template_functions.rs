//! Finds the functions that a template calls with no object in front of them: the methods of the helper modules, those
//! that a controller shares by `helper_method`, and those of the view component beside the template.

use std::collections::HashMap;

use super::RubyLanguage;
use super::autoload_folders::RUBY_ENDING;
use super::constant_keys::PathKey;
use crate::name_table::{FactId, NO_FACT};
use crate::repository_path::{strip_folder, to_file_name, to_folder};
use crate::ruby_syntax::relation_names::to_snake_case;
use crate::untyped_languages::declared_names::DeclaredNames;
use crate::untyped_languages::facts::{AttributeTarget, Expression, FileFacts};
use crate::untyped_languages::link_index::{LinkIndex, LinkedFile, LinkedType};
use crate::untyped_languages::name_words::to_last_part;

/// Names the folder of a project whose modules every template can call.
const HELPER_FOLDER: &str = "app/helpers";

/// Names the call that shares methods of a controller with its templates.
const HELPER_METHOD_MACRO: &str = "helper_method";

/// Names the call by which a view component names the parameter for each row of a list.
const COLLECTION_MACRO: &str = "with_collection_parameter";

/// Names the call by which a model signs its users in through Devise.
const SIGN_IN_MACRO: &str = "devise";

/// Names the folder that holds the view components of a project and their templates.
const COMPONENT_FOLDER: &str = "components/";

/// Names the folder that holds the pages of a project.
const VIEW_FOLDER: &str = "views/";

/// Holds the functions that every template can call.
#[derive(Clone, Debug, Default)]
pub(super) struct TemplateFunctions {
    /// Finds the functions by their names.
    declared_functions: DeclaredNames,
    /// Lists the types and the names of the methods that `helper_method` shares, until every file is added.
    shared_methods: Vec<(u32, FactId)>,
    /// Finds the model of the signed-in user by the name of the function that returns the user.
    signed_in_types: HashMap<FactId, u32>,
    /// Finds the parameter by which a view component gets each row of a list, if the class names one.
    collection_labels: HashMap<u32, FactId>,
}

/// Says whether the methods of a file's modules are helpers of its project.
pub(super) fn is_helper_path(link_index: &LinkIndex<'_>, file_path: &str) -> bool {
    let (project_folder, _) = link_index.linked_projects.find_project_folder(file_path);
    strip_folder(file_path, project_folder)
        .and_then(|project_path| strip_folder(project_path, HELPER_FOLDER))
        .is_some()
}

/// Says whether the code of a file runs as a part of a page, so that it can call every helper.
pub(super) fn can_call_helpers(link_index: &LinkIndex<'_>, file_path: &str) -> bool {
    let has_page_folder = [COMPONENT_FOLDER, VIEW_FOLDER]
        .iter()
        .any(|page_folder| file_path.contains(page_folder));
    has_page_folder || is_helper_path(link_index, file_path)
}

impl TemplateFunctions {
    /// Finds the model of the user that a function such as `current_admin` returns.
    pub(super) fn find_signed_in_type(&self, function_name: FactId) -> Option<u32> {
        self.signed_in_types.get(&function_name).copied()
    }

    /// Finds the parameter that a view component names for each row of a list.
    pub(super) fn find_collection_label(&self, component_id: u32) -> Option<FactId> {
        self.collection_labels.get(&component_id).copied()
    }

    /// Adds the functions of a file that templates can call.
    pub(super) fn add_file(
        &mut self,
        link_index: &mut LinkIndex<'_>,
        linked_file: LinkedFile<'_>,
        file_facts: &FileFacts,
    ) {
        if is_helper_path(link_index, linked_file.path) {
            for (function_id, function_index) in link_index.list_function_ids(linked_file, file_facts) {
                let function_fact = &file_facts.functions[function_index as usize];
                if function_fact.owner != NO_FACT {
                    self.declared_functions.add_declaration(
                        function_fact.name,
                        linked_file.project_id,
                        linked_file.file_id,
                        function_id,
                    );
                }
            }
        }

        // keep the names that a controller shares and the models that Devise signs in
        for attribute_fact in &file_facts.attributes {
            let AttributeTarget::Type(type_index) = attribute_fact.target else {
                continue;
            };

            // read the names after the macro
            let type_id = linked_file.first_type_id + type_index;
            let argument_values = file_facts.list_values(attribute_fact.argument_list).iter();
            let mut written_names =
                argument_values.filter_map(|argument_value| match file_facts.expression(*argument_value) {
                    Expression::Text(written_name) => Some(written_name),
                    _ => None,
                });

            // keep the names under the class
            match link_index.name_table.text(attribute_fact.class_name) {
                HELPER_METHOD_MACRO => {
                    self.shared_methods
                        .extend(written_names.map(|method_name| (type_id, method_name)));
                }

                // keep the one parameter that a component names
                COLLECTION_MACRO => {
                    let row_label = written_names.next();
                    self.collection_labels
                        .extend(row_label.map(|row_label| (type_id, row_label)));
                }

                // name the function that returns the signed-in user
                SIGN_IN_MACRO => {
                    let type_name = link_index.name_table.text(file_facts.types[type_index as usize].name);
                    let user_function = format!("current_{}", to_snake_case(type_name));
                    let user_function = link_index.name_table.intern(&user_function);
                    self.signed_in_types.insert(user_function, type_id);
                }

                // pass over the calls that share nothing
                _ => {}
            }
        }
    }
}

impl RubyLanguage<'_> {
    /// Finds the methods that the controllers share with their templates, once every type is resolved.
    pub(super) fn resolve_helper_functions(&self, link_index: &LinkIndex<'_>) {
        let mut ruby_declarations = self.ruby_declarations.borrow_mut();
        let template_functions = &mut ruby_declarations.template_functions;
        for (type_id, method_name) in std::mem::take(&mut template_functions.shared_methods) {
            let linked_file = link_index
                .linked_type(type_id)
                .and_then(|linked_type| link_index.linked_file(linked_type.file_id));

            // look for the method in the class and in its parents
            let shared_method = link_index.find_method(link_index.main_type(type_id), method_name);
            if let (Some(linked_file), Some(shared_method)) = (linked_file, shared_method) {
                template_functions.declared_functions.add_declaration(
                    method_name,
                    linked_file.project_id,
                    linked_file.file_id,
                    shared_method,
                );
            }
        }
        template_functions.declared_functions.sort_declarations();
    }

    /// Lists the functions that a name reaches from a template. The component beside the template comes first.
    pub(super) fn list_template_functions(
        &self,
        link_index: &LinkIndex<'_>,
        linked_file: LinkedFile<'_>,
        function_name: FactId,
    ) -> Vec<u32> {
        let component_function = find_component_type(link_index, linked_file.path)
            .and_then(|component_id| link_index.find_method(component_id, function_name));
        match component_function {
            Some(component_function) => vec![component_function],
            None => self.list_helper_functions(link_index, linked_file.project_id, function_name),
        }
    }

    /// Lists the helpers of a name. The same function counts once, no matter how many controllers share it.
    pub(super) fn list_helper_functions(
        &self,
        link_index: &LinkIndex<'_>,
        project_id: u32,
        function_name: FactId,
    ) -> Vec<u32> {
        let ruby_declarations = self.ruby_declarations.borrow();
        let declared_functions = &ruby_declarations.template_functions.declared_functions;
        let mut function_ids =
            declared_functions.find_seen_declarations(link_index.linked_projects, project_id, function_name);

        // count each function once
        function_ids.sort_unstable();
        function_ids.dedup();
        function_ids
    }
}

/// Finds the class of a view component by the path of its template: `app/components/card_component.html.erb` belongs to
/// `app/components/card_component.rb`, and so does a template in the folder `card_component`.
pub(super) fn find_component_type(link_index: &LinkIndex<'_>, template_path: &str) -> Option<u32> {
    if !template_path.contains(COMPONENT_FOLDER) {
        return None;
    }

    // split the path into the folder and the name of the template
    let template_folder = to_folder(template_path);
    let folder_length = if template_folder.is_empty() {
        0
    } else {
        template_folder.len() + 1
    };
    let (template_name, _) = template_path[folder_length..].split_once('.')?;
    let component_paths = [
        format!("{}{template_name}{RUBY_ENDING}", &template_path[..folder_length]),
        format!("{template_folder}{RUBY_ENDING}"),
    ];

    // find the file of the component
    let component_file = component_paths
        .iter()
        .find_map(|component_path| link_index.find_file(component_path))
        .and_then(|file_id| link_index.linked_file(file_id))?;

    // compare the last part of a type's name with the name of the file
    let file_name = to_file_name(component_file.path).trim_end_matches(RUBY_ENDING);
    let file_name_key = PathKey::new(file_name).to_key();
    let is_named_by_file = |linked_type: &LinkedType| {
        let type_name = link_index.name_table.text(linked_type.name);
        PathKey::new(to_last_part(type_name)).to_key() == file_name_key
    };

    // look only at the classes with a parent, because a namespace has none. the one with the name of the file wins
    let (component_id, _) = link_index
        .list_file_types(component_file)
        .filter(|(_, linked_type)| !link_index.list_ancestors(linked_type).is_empty())
        .min_by_key(|(_, linked_type)| !is_named_by_file(linked_type))?;
    Some(link_index.main_type(component_id))
}
