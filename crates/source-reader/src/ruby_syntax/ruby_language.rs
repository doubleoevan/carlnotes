//! Links Ruby by its own rules: what a constant stands for, which method a call reaches, which rows a relation gives and
//! which file a path or a route names.

// keep what the files declare, and find what the constants stand for
mod autoload_folders;
mod constant_keys;
mod constant_links;
mod constant_search;
mod paths_by_name;
mod ruby_declarations;
mod type_groups;
mod written_constants;

// find the methods that a class gets from its modules, and the functions that a file or a template can call
mod class_modules;
mod free_functions;
mod template_functions;

// type the calls and the relations
mod declared_relations;
mod key_columns;
mod library_calls;
mod method_calls;
mod query_calls;
mod request_parameters;

// link a file to the other ones and to the gems, and know what its path says about its code
mod file_links;
mod file_roles;
mod package_uses;
mod project_paths;
mod required_files;
mod route_links;

// find the templates that a file renders, and the rows that it passes to them, to serializers and to methods
mod action_variables;
mod own_templates;
mod page_outputs;
mod passed_arguments;
mod read_arguments;
mod rendered_templates;
mod serializers;
mod template_names;

use crate::import_resolver::ruby_projects::RubyProjects;
use crate::language::SyntaxLanguage;
use crate::name_table::{FactId, NO_FACT};
use crate::read_result::PackageEcosystem;
use crate::repository_map::linked_results::PackageUse;
use crate::ruby_syntax::ruby_language::action_variables::list_template_values;
use crate::ruby_syntax::ruby_language::file_roles::find_path_roles;
use crate::ruby_syntax::ruby_language::library_calls::type_current_model;
use crate::ruby_syntax::ruby_language::read_arguments::list_read_arguments;
use crate::ruby_syntax::ruby_language::request_parameters::type_request_parameter;
use crate::ruby_syntax::ruby_language::ruby_declarations::{PROPERTY_SIGN, RubyDeclarations};
use crate::ruby_syntax::ruby_language::serializers::{find_block_row, list_serialized_members, list_serializer_rows};
use crate::ruby_syntax::template_paths::is_template_path;
use crate::type_ref::TypeRef;
use crate::untyped_languages::facts::{FileFacts, ParameterKey};
use crate::untyped_languages::file_links::{FileLinks, RenderedTemplate};
use crate::untyped_languages::known_values::KnownValue;
use crate::untyped_languages::link_index::{ClassLink, LinkIndex, LinkedFile};
use crate::untyped_languages::linked_language::{LanguageData, LinkedLanguage, TemplateValue};
use crate::untyped_languages::name_roles::ClassRoles;
use crate::untyped_languages::name_words::to_last_part;
use crate::untyped_languages::passed_rows::PassedRow;
use crate::untyped_languages::rule_files::PageOutput;
use crate::untyped_languages::shared_declarations::SharedDeclarations;
use crate::untyped_languages::used_operations::UsedOperation;
use crate::untyped_languages::value_types::ValueType;
use crate::untyped_languages::value_typing::FileTyping;

/// Starts the names of the base classes that Rails writes into every app, such as `ApplicationRecord`.
const BASE_CLASS_START: &str = "Application";

/// Starts the names of the finders that Rails builds from the columns of a model, such as `find_by_email`.
const COLUMN_FINDER_START: &str = "find_by_";

/// Ends the name of a class that handles requests.
const CONTROLLER_END: &str = "Controller";

/// Lists the methods that return an object with the functions of the templates: those of controllers and components, the
/// one of a decorator and the one of the routes.
const HELPER_OBJECTS: [&str; 4] = ["h", "helpers", "url_helpers", "view_context"];

/// Names the gem that loads a relation for every row of a list as soon as one row reads it.
const EAGER_LOADING_GEM: &str = "goldiloader";

/// Holds what every step of the link reads about Ruby.
pub static RUBY_LANGUAGE_DATA: LanguageData = LanguageData {
    language_name: "Ruby",
    syntax_language: SyntaxLanguage::Ruby,
    package_ecosystem: PackageEcosystem::Rubygems,
    ignores_letter_case: false,
    name_separator: "::",
    class_member_sign: ".",
    object_member_sign: ".",
    worker_type_sign: " < ",
    base_class_start: Some(BASE_CLASS_START),
    attribute_signs: ["", ""],
    row_property: "object",
    condition_start: None,
    column_finder_start: Some(COLUMN_FINDER_START),
    theme_file_name: None,
    has_calling_templates: true,
    shared_variable_start: Some(PROPERTY_SIGN),
    has_named_senders: true,
    has_label_keys: true,
    has_enum_types: false,
    has_querying_rows: false,
    has_query_items: true,
    keeps_query_rows: true,
    has_block_chains: true,
    has_implicit_object: true,
    helper_objects: &HELPER_OBJECTS,
    follows_built_texts: true,
    has_compact_type_names: true,
};

/// Links the Ruby files of one read.
#[derive(Debug)]
pub struct RubyLanguage<'read> {
    /// Holds the gems of each project.
    ruby_projects: &'read RubyProjects,
    /// Holds what the files declare beside their types and members.
    ruby_declarations: SharedDeclarations<RubyDeclarations>,
}

impl<'read> RubyLanguage<'read> {
    /// Starts with no file.
    pub fn new(ruby_projects: &'read RubyProjects) -> Self {
        Self {
            ruby_projects,
            ruby_declarations: SharedDeclarations::default(),
        }
    }
}

impl LinkedLanguage for RubyLanguage<'_> {
    fn language_data(&self) -> &'static LanguageData {
        &RUBY_LANGUAGE_DATA
    }

    fn share_language(&self) -> Box<dyn LinkedLanguage + Send + '_> {
        Box::new(RubyLanguage {
            ruby_projects: self.ruby_projects,
            ruby_declarations: self.ruby_declarations.share_declarations(),
        })
    }

    fn add_declarations<'read>(
        &self,
        link_index: &mut LinkIndex<'read>,
        linked_file: LinkedFile<'read>,
        file_facts: &FileFacts,
    ) {
        self.add_autoload_folders(link_index, linked_file, file_facts);
        self.ruby_declarations
            .borrow_mut()
            .add_file(link_index, linked_file, file_facts);
    }

    fn resolve_declared_names(&self, link_index: &mut LinkIndex<'_>) {
        self.ruby_declarations.borrow_mut().resolve_names(link_index);
        self.join_type_parts(link_index);
        link_index.resolve_types();

        // mark the projects with the gem that loads a relation for every row of a list
        for project_id in self.ruby_projects.list_projects_with(EAGER_LOADING_GEM) {
            link_index.add_eager_project(project_id);
        }

        // read the modules once the types know what they extend
        self.resolve_class_modules(link_index);
        self.add_module_roles(link_index);
        self.mark_class_modules(link_index);
        self.resolve_helper_functions(link_index);
    }

    fn find_class<'index>(
        &self,
        link_index: &LinkIndex<'index>,
        project_id: u32,
        class_name: FactId,
        namespace_name: FactId,
    ) -> ClassLink<'index> {
        self.find_constant_link(link_index, project_id, class_name, namespace_name)
    }

    fn find_ancestor(&self, link_index: &LinkIndex<'_>, type_id: u32, ancestor_name: FactId) -> TypeRef {
        self.find_ancestor_type(link_index, type_id, ancestor_name)
    }

    fn list_called_functions(
        &self,
        link_index: &LinkIndex<'_>,
        linked_file: LinkedFile<'_>,
        function_name: FactId,
        class_name: FactId,
    ) -> Vec<u32> {
        // leave out a call such as `Kernel.system`, which never reaches the project's own method
        if class_name != NO_FACT {
            return Vec::new();
        }
        if is_template_path(linked_file.path) {
            return self.list_template_functions(link_index, linked_file, function_name);
        }

        let ruby_declarations = self.ruby_declarations.borrow();
        ruby_declarations
            .free_functions
            .list_reached_functions(link_index, linked_file, function_name)
    }

    fn outside_class_roles(&self, link_index: &LinkIndex<'_>, class_name: FactId) -> ClassRoles {
        let listed_roles = link_index.linked_rules.class_roles(class_name);
        let class_text = link_index.name_table.text(class_name);

        // read `Billing::ApplicationRecord` of another batch as the base class that Rails gives every app
        let last_part = to_last_part(class_text);
        let base_roles = if last_part.starts_with(BASE_CLASS_START) && last_part != class_text {
            link_index.linked_rules.class_roles(link_index.find_name_key(last_part))
        } else {
            ClassRoles::default()
        };

        // tell a controller by its name
        let controller_role = if last_part.ends_with(CONTROLLER_END) {
            ClassRoles::CONTROLLER
        } else {
            ClassRoles::default()
        };
        listed_roles.join(base_roles).join(controller_role)
    }

    fn is_key_column(
        &self,
        link_index: &LinkIndex<'_>,
        project_id: u32,
        model_id: Option<u32>,
        column_name: FactId,
    ) -> bool {
        self.holds_key(link_index, project_id, model_id, column_name)
    }

    fn type_undeclared_function(&self, file_typing: &FileTyping<'_, '_>, function_name: FactId) -> Option<ValueType> {
        self.type_signed_in_user(file_typing, function_name)
    }

    fn type_value_by_name(&self, file_typing: &FileTyping<'_, '_>, value_name: FactId) -> Option<ValueType> {
        type_current_model(file_typing, value_name)
    }

    fn type_parameter(
        &self,
        file_typing: &FileTyping<'_, '_>,
        function_index: FactId,
        parameter_key: ParameterKey,
    ) -> ValueType {
        type_request_parameter(file_typing, function_index, parameter_key)
    }

    fn find_constant(
        &self,
        link_index: &LinkIndex<'_>,
        project_id: u32,
        constant_name: FactId,
        namespace_name: FactId,
    ) -> KnownValue {
        let class_link = link_index.find_scoped_class(project_id, constant_name, namespace_name);
        let linked_constant = class_link
            .constant_id
            .and_then(|constant_id| link_index.linked_constant(constant_id));
        linked_constant.map_or(KnownValue::Unknown, |linked_constant| linked_constant.value.clone())
    }

    fn type_constant(
        &self,
        file_typing: &FileTyping<'_, '_>,
        constant_name: FactId,
        namespace_name: FactId,
    ) -> ValueType {
        self.type_named_constant(file_typing, constant_name, namespace_name)
    }

    fn type_call(
        &self,
        file_typing: &mut FileTyping<'_, '_>,
        call_id: FactId,
        object_value: FactId,
        written_name: FactId,
        argument_list: FactId,
    ) -> ValueType {
        self.type_method_call(file_typing, call_id, object_value, written_name, argument_list)
    }

    fn type_property(
        &self,
        file_typing: &FileTyping<'_, '_>,
        object_value: FactId,
        property_name: FactId,
    ) -> ValueType {
        let owner_type = file_typing.value_type(object_value).class.to_project();
        owner_type.map_or(ValueType::UNKNOWN, |type_id| {
            self.type_instance_variable(file_typing, type_id, property_name)
        })
    }

    fn add_file_links<'link>(
        &self,
        file_typing: &FileTyping<'link, '_>,
        used_operations: &[UsedOperation],
        file_links: &mut FileLinks<'link>,
    ) {
        self.add_ruby_links(file_typing, used_operations, file_links);
    }

    fn list_argument_rows(&self, file_typing: &FileTyping<'_, '_>, used_operation: &UsedOperation) -> Vec<PassedRow> {
        let mut passed_rows = self.list_passed_arguments(file_typing, used_operation);
        passed_rows.extend(list_serializer_rows(file_typing, used_operation));
        passed_rows
    }

    fn list_read_arguments(&self, file_typing: &FileTyping<'_, '_>, call_value: FactId) -> Vec<FactId> {
        list_read_arguments(file_typing, call_value)
    }

    fn list_serialized_members(&self, file_typing: &FileTyping<'_, '_>, call_value: FactId) -> Vec<FactId> {
        list_serialized_members(file_typing, call_value)
    }

    fn type_block_row(&self, file_typing: &FileTyping<'_, '_>, call_value: FactId) -> Option<ValueType> {
        find_block_row(file_typing, call_value)
    }

    fn list_template_values(&self, file_typing: &FileTyping<'_, '_>) -> Vec<TemplateValue> {
        list_template_values(file_typing)
    }

    fn list_rendered_templates<'link>(
        &self,
        file_typing: &FileTyping<'link, '_>,
        used_operations: &[UsedOperation],
    ) -> Vec<RenderedTemplate<'link>> {
        self.find_rendered_templates(file_typing, used_operations)
    }

    fn path_roles(&self, file_path: &str) -> ClassRoles {
        find_path_roles(file_path)
    }

    fn reads_counted_column(&self, file_typing: &FileTyping<'_, '_>, used_operation: &UsedOperation) -> bool {
        self.reads_counter(file_typing, used_operation)
    }

    fn find_read_variable(&self, link_index: &LinkIndex<'_>, type_id: u32, method_name: FactId) -> Option<FactId> {
        self.ruby_declarations
            .borrow()
            .list_read_variables(method_name)
            .find(|variable_name| link_index.find_property(type_id, *variable_name).is_some())
    }

    fn is_package_below(&self, linked_file: LinkedFile<'_>, package_name: &str, release_numbers: &[u32]) -> bool {
        self.ruby_projects
            .is_gem_below(linked_file.project_id, package_name, release_numbers)
    }

    fn page_output(&self, file_typing: &FileTyping<'_, '_>) -> PageOutput {
        self.find_page_output(file_typing)
    }

    fn repeats_block(&self, function_id: u32) -> bool {
        self.ruby_declarations
            .borrow()
            .repeating_functions
            .contains(&function_id)
    }

    fn list_package_uses<'link>(
        &self,
        file_typing: &FileTyping<'link, '_>,
        used_operations: &[UsedOperation],
    ) -> Vec<PackageUse<'link>> {
        self.list_gem_uses(file_typing, used_operations)
    }

    fn is_template(&self, file_path: &str, _language_name: &str) -> bool {
        is_template_path(file_path)
    }
}
