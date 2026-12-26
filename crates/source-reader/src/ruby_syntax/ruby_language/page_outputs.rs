//! Says what the framework around a file does with the values that the file shows. Rails escapes each value that the code
//! does not mark as safe. Sinatra and Roda show it as it is.

use super::RubyLanguage;
use super::library_calls::is_library_type;
use crate::repository_path::to_file_name;
use crate::ruby_syntax::template_paths::is_template_path;
use crate::type_ref::TypeRef;
use crate::untyped_languages::facts::Expression;
use crate::untyped_languages::link_index::LinkedFile;
use crate::untyped_languages::rule_files::PageOutput;
use crate::untyped_languages::value_typing::FileTyping;

/// Lists the gems whose templates and routes show a value as it is.
const RAW_OUTPUT_GEMS: [&str; 2] = ["roda", "sinatra"];

/// Lists the classes of the apps whose routes return a page.
const RAW_OUTPUT_CLASSES: [&str; 3] = ["Roda", "Sinatra::Application", "Sinatra::Base"];

/// Lists the classes of the apps whose routes return data.
const DATA_CLASSES: [&str; 2] = ["Grape::API", "Grape::API::Instance"];

/// Lists the gems whose templates escape a value.
const ESCAPING_GEMS: [&str; 8] = [
    "actionpack",
    "actionview",
    "hanami",
    "hanami-view",
    "padrino",
    "padrino-helpers",
    "rails",
    "railties",
];

/// Lists the formats of the templates that write a page or a part of one.
const PAGE_FORMATS: [&str; 6] = ["htm", "html", "js", "svg", "turbo_stream", "xhtml"];

/// Lists the engines whose templates write data or a document.
const DATA_ENGINES: [&str; 5] = ["axlsx", "builder", "jbuilder", "prawn", "rabl"];

/// Names the engine that leaves the escape to the framework. Haml, Slim and Arbre escape a value everywhere.
const ERB_ENGINE: &str = "erb";

impl RubyLanguage<'_> {
    /// Says what the framework around a file does with a shown value.
    pub(super) fn find_page_output(&self, file_typing: &FileTyping<'_, '_>) -> PageOutput {
        let linked_file = file_typing.linked_file;
        match is_template_path(linked_file.path) {
            true => self.find_template_output(linked_file),
            false if self.holds_raw_app(file_typing) => PageOutput::Raw,
            false => PageOutput::Escaped,
        }
    }

    /// Says what a template does with the values that it prints. The names of its file hold the format and the engine, as
    /// in `show.html+phone.erb`.
    fn find_template_output(&self, linked_file: LinkedFile<'_>) -> PageOutput {
        let mut name_parts = to_file_name(linked_file.path).rsplit('.');
        let engine_name = name_parts.next().unwrap_or_default();
        let format_name = name_parts.next().filter(|_| name_parts.next().is_some());

        // leave out a template of data, a document or a text
        let is_page_format = format_name.is_none_or(|format_name| {
            let format_name = format_name.split('+').next().unwrap_or_default();
            PAGE_FORMATS.contains(&format_name)
        });
        if !is_page_format || DATA_ENGINES.contains(&engine_name) {
            return PageOutput::None;
        }

        // look for Sinatra or Roda among the gems of the project. if the project has Rails too, their templates stand
        // outside `app` and name no format
        let project_id = linked_file.project_id;
        let is_rails_path = linked_file.path.starts_with("app/") || linked_file.path.contains("/app/");
        let has_raw_output = engine_name == ERB_ENGINE
            && self.declares_any_gem(project_id, &RAW_OUTPUT_GEMS)
            && (!self.declares_any_gem(project_id, &ESCAPING_GEMS) || format_name.is_none() && !is_rails_path);
        let has_escaping_setting = self.ruby_declarations.borrow().escaping_projects.contains(&project_id);
        match has_raw_output && !has_escaping_setting {
            true => PageOutput::Raw,
            false => PageOutput::Escaped,
        }
    }

    /// Says whether a file holds a part of an app whose routes return a page as it is.
    fn holds_raw_app(&self, file_typing: &FileTyping<'_, '_>) -> bool {
        let (link_index, linked_file) = (file_typing.link_index, file_typing.linked_file);
        let has_listed_type = |type_names: &[&str]| {
            let mut file_types = link_index.list_file_types(linked_file);
            file_types.any(|(type_id, _)| is_library_type(link_index, TypeRef::project(type_id), type_names))
        };

        // look for the app in the file
        if requires_any_gem(file_typing, &RAW_OUTPUT_GEMS) || has_listed_type(&RAW_OUTPUT_CLASSES) {
            return true;
        }

        // count every other file as a part of the app if the project has no other framework. an API of Grape returns
        // data
        self.declares_any_gem(linked_file.project_id, &RAW_OUTPUT_GEMS)
            && !self.declares_any_gem(linked_file.project_id, &ESCAPING_GEMS)
            && !has_listed_type(&DATA_CLASSES)
    }

    /// Says whether a project declares one of the gems.
    fn declares_any_gem(&self, project_id: u32, gem_names: &[&str]) -> bool {
        let mut gem_names = gem_names.iter();
        gem_names.any(|gem_name| self.ruby_projects.declares_gem(project_id, gem_name))
    }
}

/// Says whether a file loads one of the gems itself. A script with Sinatra has its routes outside every class.
pub(super) fn requires_any_gem(file_typing: &FileTyping<'_, '_>, gem_names: &[&str]) -> bool {
    let (file_facts, name_table) = (file_typing.file_facts, &file_typing.link_index.name_table);
    file_facts.declaring_calls.iter().any(|declaring_call| {
        let Expression::FunctionCall {
            function_name,
            argument_list,
            ..
        } = file_facts.expression(*declaring_call)
        else {
            return false;
        };

        // compare the path that the call loads
        let loaded_path_value = file_facts.list_values(argument_list).first();
        name_table.text(function_name) == "require"
            && loaded_path_value.is_some_and(|loaded_path_value| match file_facts.expression(*loaded_path_value) {
                Expression::Text(path_text) => gem_names.contains(&name_table.text(path_text)),
                _ => false,
            })
    })
}
