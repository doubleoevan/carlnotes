//! Finds the templates that Ruby code renders with no call: the one of each action and the one of a view component.

use super::action_variables::TemplateVariables;
use super::autoload_folders::RUBY_ENDING;
use super::rendered_templates::TemplateFinder;
use super::ruby_declarations::PROPERTY_SIGN;
use super::template_functions::find_component_type;
use super::template_names::TemplateKind;
use crate::name_table::NO_FACT;
use crate::repository_path::to_file_name;
use crate::ruby_syntax::template_paths::to_template_name;
use crate::untyped_languages::link_index::LinkIndex;

impl<'link> TemplateFinder<'_, 'link, '_> {
    /// Adds the templates of the actions. A method of a controller or of a mailer renders the template of its own name,
    /// and so does a method that the class gets from a parent or a module.
    pub(super) fn add_action_templates(&mut self) {
        let (file_typing, file_facts) = (self.file_typing, self.file_typing.file_facts);
        let link_index = file_typing.link_index;
        for (function_index, function_fact) in (0..).zip(&file_facts.functions) {
            if self.is_template_limit_reached() {
                return;
            }

            // leave out the root, which is the last folder of the search. no action has its template there
            let search_folders = self.list_search_folders(function_index);
            let [action_folders @ .., _] = &search_folders[..] else {
                continue;
            };

            // leave out code that renders nothing by its name
            if function_fact.owner == NO_FACT || action_folders.is_empty() {
                continue;
            }

            // give the template what the action sets
            let action_name = link_index.name_table.text(function_fact.name);
            let template_paths = self.list_action_paths(action_name, action_folders);
            if !template_paths.is_empty() {
                let action_variables = self.action_variables.list_function_variables(function_index);
                self.add_templates(&template_paths, &action_variables, function_index);
            }
        }

        // look for the inherited actions in each class's own folder
        for (type_index, _) in (0..).zip(&file_facts.types) {
            let search_folders = self.list_type_folders(type_index);
            let [own_folder, _, ..] = &search_folders[..] else {
                continue;
            };

            // read a class once that several files open
            let type_id = file_typing.linked_file.first_type_id + type_index;
            if link_index.main_type(type_id) != type_id {
                continue;
            }

            // render each page that has the name of an inherited method
            let project_id = file_typing.linked_file.project_id;
            let page_names = self.template_names.list_page_names(link_index, project_id, own_folder);
            let is_inherited = |page_name: &&str| inherits_method(link_index, type_id, page_name);
            for action_name in page_names.into_iter().filter(is_inherited) {
                if self.is_template_limit_reached() {
                    return;
                }

                // give the template what the class leaves to it
                let template_paths = self.list_action_paths(action_name, std::slice::from_ref(own_folder));
                let action_variables = &mut self.action_variables;
                let action_variables = action_variables.list_action_variables(type_index, NO_FACT, action_name);
                self.add_templates(&template_paths, &action_variables, NO_FACT);
            }
        }
    }

    /// Adds the template of a view component with the instance variables of the component. Their readers have the same
    /// names with no sign in front.
    pub(super) fn add_component_template(&mut self) {
        let (link_index, linked_file) = (self.file_typing.link_index, self.file_typing.linked_file);
        if !linked_file.path.ends_with(RUBY_ENDING) {
            return;
        }

        // look beside the file and in the folder of the component's name
        let component_name = to_template_name(linked_file.path);
        let inner_name = format!("{component_name}/{}", to_file_name(component_name));
        for template_name in [component_name, &inner_name] {
            // find the component of the template
            let template_paths =
                self.template_names
                    .list_template_paths(link_index, linked_file.project_id, template_name);
            let first_path = template_paths.first();
            let Some(component_id) = first_path.and_then(|first_path| find_component_type(link_index, first_path))
            else {
                continue;
            };

            // name each variable with its sign and with none
            let mut component_variables = TemplateVariables::new();
            for own_property in link_index.list_properties(component_id) {
                // type the variable in the file of the component
                let ruby_language = self.ruby_language;
                let variable_type =
                    ruby_language.type_instance_variable(self.file_typing, component_id, own_property.name);
                component_variables.push((own_property.name, variable_type));

                // give the value to the method that reads the variable too
                let property_name = link_index.name_table.text(own_property.name);
                let reader_name = property_name.trim_start_matches(PROPERTY_SIGN);
                let reader_name = link_index.name_table.find(reader_name);
                component_variables.extend(reader_name.map(|reader_name| (reader_name, variable_type)));
            }

            self.add_templates(&template_paths, &component_variables, NO_FACT);
        }
    }

    /// Lists the files of an action's own template.
    fn list_action_paths(&self, action_name: &str, action_folders: &[String]) -> Vec<&'link str> {
        let (link_index, project_id) = (self.file_typing.link_index, self.file_typing.linked_file.project_id);
        let page_kinds = [TemplateKind::Page];
        self.template_names.list_written_template_paths(
            link_index,
            project_id,
            action_name,
            &page_kinds,
            action_folders,
        )
    }
}

/// Says whether a class gets a method from its parents or its modules and does not declare it itself.
fn inherits_method(link_index: &LinkIndex<'_>, type_id: u32, method_name: &str) -> bool {
    let method_key = link_index
        .name_table
        .find(method_name)
        .map(|method_name| link_index.name_key(method_name));
    let (Some(method_key), Some(own_type)) = (method_key, link_index.linked_type(type_id)) else {
        return false;
    };

    // look above the class only if it does not declare the method
    let own_method = link_index.find_own_method(type_id, own_type, method_key);
    own_method.is_none() && link_index.find_method(type_id, method_key).is_some()
}
