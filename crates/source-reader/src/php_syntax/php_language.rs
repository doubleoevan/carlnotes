//! Links PHP by its own rules: how a name leads to a class, what a framework's declarations stand for, and what a call
//! returns.

// keep what the files declare, and find what the names stand for
mod class_lookups;
mod class_names;
mod declared_attributes;
mod named_classes;
mod php_declarations;
mod resolved_names;

// type the calls and the properties
mod library_calls;
mod method_calls;
mod relations;

// link a file to the other ones
mod api_resources;
mod file_links;
mod request_lines;

use crate::import_resolver::composer_projects::ComposerProjects;
use crate::language::SyntaxLanguage;
use crate::name_table::{FactId, NO_FACT};
use crate::php_syntax::package_uses::list_package_uses;
use crate::php_syntax::php_language::api_resources::find_resource_row;
use crate::php_syntax::php_language::php_declarations::PhpDeclarations;
use crate::php_syntax::template_reader::is_template_language;
use crate::php_syntax::written_names::NAME_SEPARATOR;
use crate::read_result::PackageEcosystem;
use crate::repository_map::linked_results::PackageUse;
use crate::type_ref::TypeRef;
use crate::untyped_languages::facts::FileFacts;
use crate::untyped_languages::file_links::FileLinks;
use crate::untyped_languages::known_values::KnownValue;
use crate::untyped_languages::link_index::{ClassLink, LinkIndex, LinkedFile};
use crate::untyped_languages::linked_language::{LanguageData, LinkedLanguage};
use crate::untyped_languages::passed_rows::PassedRow;
use crate::untyped_languages::shared_declarations::SharedDeclarations;
use crate::untyped_languages::used_operations::UsedOperation;
use crate::untyped_languages::value_types::ValueType;
use crate::untyped_languages::value_typing::FileTyping;

/// Holds what every step of the link reads about PHP.
pub static PHP_LANGUAGE_DATA: LanguageData = LanguageData {
    language_name: "PHP",
    syntax_language: SyntaxLanguage::Php,
    package_ecosystem: PackageEcosystem::Composer,
    ignores_letter_case: true,
    name_separator: "\\",
    class_member_sign: "::",
    object_member_sign: "->",
    worker_type_sign: " implements ",
    base_class_start: None,
    attribute_signs: ["#[", "]"],
    row_property: "resource",
    condition_start: Some("where"),
    column_finder_start: None,
    theme_file_name: Some("functions.php"),
    has_calling_templates: false,
    shared_variable_start: None,
    has_named_senders: false,
    has_label_keys: false,
    has_enum_types: true,
    has_querying_rows: true,
    has_query_items: false,
    keeps_query_rows: false,
    has_block_chains: false,
    has_implicit_object: false,
    helper_objects: &[],
    follows_built_texts: false,
    has_compact_type_names: false,
};

/// Links the PHP files of one read.
#[derive(Debug)]
pub struct PhpLanguage<'read> {
    /// Finds the file of a class by the autoload rules of its project.
    composer_projects: &'read ComposerProjects,
    /// Holds what the files declare beside their types and members.
    php_declarations: SharedDeclarations<PhpDeclarations>,
}

impl<'read> PhpLanguage<'read> {
    /// Starts with no file.
    pub fn new(composer_projects: &'read ComposerProjects) -> Self {
        Self {
            composer_projects,
            php_declarations: SharedDeclarations::default(),
        }
    }
}

impl LinkedLanguage for PhpLanguage<'_> {
    fn language_data(&self) -> &'static LanguageData {
        &PHP_LANGUAGE_DATA
    }

    fn share_language(&self) -> Box<dyn LinkedLanguage + Send + '_> {
        Box::new(PhpLanguage {
            composer_projects: self.composer_projects,
            php_declarations: self.php_declarations.share_declarations(),
        })
    }

    fn add_declarations<'read>(
        &self,
        link_index: &mut LinkIndex<'read>,
        linked_file: LinkedFile<'read>,
        file_facts: &FileFacts,
    ) {
        self.add_methods(link_index, linked_file, file_facts);
        self.add_loaded_relations(link_index, linked_file, file_facts);

        // read what the file says about its types and about other classes
        self.add_attributes(link_index, linked_file, file_facts);
        self.add_relation_getters(link_index, linked_file, file_facts);
        self.add_named_classes(link_index, linked_file, file_facts);
    }

    fn resolve_declared_names(&self, link_index: &mut LinkIndex<'_>) {
        self.resolve_waiting_names(link_index);
    }

    fn find_class<'read>(
        &self,
        link_index: &LinkIndex<'read>,
        project_id: u32,
        class_name: FactId,
        _namespace_name: FactId,
    ) -> ClassLink<'read> {
        // keep the name that the code writes for a class outside the selection and for a factory of Magento
        let mut class_link = self.resolve_class(link_index, project_id, link_index.name_table.text(class_name), &mut 0);
        let is_factory = class_link.is_missing && self.find_created_class(link_index, project_id, class_name).is_some();
        if class_link.is_outside() || is_factory {
            class_link.class = TypeRef::outside(class_name);
        }
        class_link
    }

    fn find_ancestor(&self, link_index: &LinkIndex<'_>, type_id: u32, ancestor_name: FactId) -> TypeRef {
        let Some(linked_type) = link_index.linked_type(type_id) else {
            return TypeRef::NONE;
        };
        let ancestor_class = self.find_class_in_type_file(link_index, type_id, ancestor_name);

        // take the parent that the framework registers for `use Model;` in a plugin of October
        let has_namespace = link_index.name_table.text(linked_type.name).contains(NAME_SEPARATOR);
        let registered_parent = link_index
            .linked_rules
            .registered_parent(link_index.name_key(ancestor_name));
        match registered_parent {
            Some(parent_name) if has_namespace && ancestor_class == TypeRef::outside(ancestor_name) => {
                TypeRef::outside(parent_name)
            }
            _ => ancestor_class,
        }
    }

    fn list_called_functions(
        &self,
        link_index: &LinkIndex<'_>,
        linked_file: LinkedFile<'_>,
        function_name: FactId,
        namespace_name: FactId,
    ) -> Vec<u32> {
        // look in the namespace around the code before the global one
        if namespace_name != NO_FACT && link_index.has_function_name(link_index.name_key(function_name)) {
            let full_name = join_names(link_index, namespace_name, function_name);
            let own_functions = link_index.list_functions(linked_file.project_id, link_index.find_name_key(&full_name));
            if !own_functions.is_empty() {
                return own_functions;
            }
        }

        // take the global function for any other name
        link_index.list_functions(linked_file.project_id, function_name)
    }

    fn find_constant(
        &self,
        link_index: &LinkIndex<'_>,
        project_id: u32,
        constant_name: FactId,
        namespace_name: FactId,
    ) -> KnownValue {
        // look in the namespace around the code before the global one
        let full_name = (namespace_name != NO_FACT)
            .then(|| join_names(link_index, namespace_name, constant_name))
            .and_then(|full_name| link_index.name_table.find(&full_name));

        // take the global constant if the namespace has none
        full_name
            .and_then(|full_name| link_index.find_constant_value(project_id, full_name))
            .or_else(|| link_index.find_constant_value(project_id, constant_name))
            .unwrap_or_default()
    }

    fn find_queried_class(&self, link_index: &LinkIndex<'_>, type_id: u32) -> TypeRef {
        self.find_repository_entity(link_index, type_id)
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
        self.type_object_property(file_typing, object_value, property_name)
    }

    fn add_file_links<'link>(
        &self,
        file_typing: &FileTyping<'link, '_>,
        used_operations: &[UsedOperation],
        file_links: &mut FileLinks<'link>,
    ) {
        self.add_php_links(file_typing, used_operations, file_links);
    }

    fn list_argument_rows(&self, file_typing: &FileTyping<'_, '_>, used_operation: &UsedOperation) -> Vec<PassedRow> {
        find_resource_row(file_typing, used_operation).into_iter().collect()
    }

    fn list_package_uses<'link>(
        &self,
        file_typing: &FileTyping<'link, '_>,
        used_operations: &[UsedOperation],
    ) -> Vec<PackageUse<'link>> {
        list_package_uses(file_typing, used_operations)
    }

    fn is_template(&self, _file_path: &str, language_name: &str) -> bool {
        is_template_language(language_name)
    }
}

/// Joins the namespace around the code and the name of a function or a constant.
fn join_names(link_index: &LinkIndex<'_>, namespace_name: FactId, own_name: FactId) -> String {
    let namespace_text = link_index.name_table.text(namespace_name);
    format!(
        "{namespace_text}{NAME_SEPARATOR}{}",
        link_index.name_table.text(own_name)
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::name_table::NameTable;
    use crate::read_request::InspectionKind;
    use crate::untyped_languages::linked_rules::LinkedRules;
    use crate::untyped_languages::name_roles::{ClassRoles, MethodResult};
    use crate::untyped_languages::rule_files::RuleFiles;
    use crate::untyped_languages::value_types::ValueKind;

    #[test]
    fn loads_the_lists_of_every_kind() {
        let rule_files = RuleFiles::load(InspectionKind::Quality, "php").unwrap();
        assert!(rule_files.library_types.facade_names.contains(&"DB".to_owned()));
        assert_eq!(rule_files.repository_map.project_folder_functions["app_path"], "app");

        // expect the workers for every kind, and the lists of a check only for their own one
        assert!(
            rule_files
                .background_rule
                .worker_functions
                .contains(&"wp_schedule_event".to_owned())
        );
        assert!(rule_files.performance_rule.is_none() && rule_files.security_rule.is_none());
    }

    #[test]
    fn loads_the_performance_checks_of_their_kind() {
        let rule_files = RuleFiles::load(InspectionKind::Performance, "php").unwrap();
        let performance_rule = rule_files.performance_rule.unwrap();
        assert_eq!(performance_rule.loop_query.check_name, "loopQuery");
        assert_eq!(performance_rule.fan_out.limit_name, "concurrency");

        // expect one entry to take the operations that another entry names
        let blocking_operations = &performance_rule.blocking_request.blocking_operations;
        assert_eq!(blocking_operations[0].operations, blocking_operations[1].operations);
    }

    #[test]
    fn loads_the_security_checks_of_their_kind() {
        let rule_files = RuleFiles::load(InspectionKind::Security, "php").unwrap();
        assert!(rule_files.performance_rule.is_none());

        // expect a subject and at least one argument for every check. some have two entries, because an escape that
        // makes a path safe for an `include` leaves a text unsafe for `eval`
        let security_checks = rule_files.security_rule.unwrap().checks;
        let check_names: Vec<&str> = security_checks
            .iter()
            .map(|security_check| security_check.check_name.as_str())
            .collect();
        assert_eq!(
            check_names,
            [
                "shellCommand",
                "shellCommand",
                "dynamicCode",
                "dynamicCode",
                "rawQuery",
                "rawHtml",
                "fileSystemPath",
                "fileSystemPath",
                "requestUrl"
            ]
        );
        for security_check in &security_checks {
            let check_subject = match security_check.check_name.as_str() {
                "fileSystemPath" | "requestUrl" => "inputHandling",
                _ => "injection",
            };
            assert_eq!(security_check.subject, check_subject);
            assert!(!security_check.checked_arguments.is_empty());
        }
    }

    #[test]
    fn gives_a_method_a_role_for_each_kind_of_value() {
        let mut name_table = NameTable::default();
        let rule_files = RuleFiles::load(InspectionKind::Quality, "php").unwrap();
        let linked_rules = LinkedRules::new(&rule_files, &PHP_LANGUAGE_DATA, &mut name_table);
        let find_roles = |method_name: &str| linked_rules.method_roles(name_table.find(method_name).unwrap());

        // expect each result of `get`: every row of a query, one of many rows and an object of a container
        let method_roles = find_roles("get");
        assert_eq!(
            (
                method_roles.result_on_query,
                method_roles.result_on_rows,
                method_roles.is_container_method
            ),
            (MethodResult::Rows, MethodResult::Row, true)
        );
        assert_eq!(find_roles("loadmissing").result_on_rows, MethodResult::LoadsRelations);
        assert_eq!(find_roles("belongsto").relation_kind, ValueKind::OneRelation);

        // find a class by its key and a facade by its global name
        let model_name = name_table.find("illuminate\\database\\eloquent\\model").unwrap();
        assert!(linked_rules.class_roles(model_name).has(ClassRoles::MODEL));
        let facade_name = linked_rules.facade_name(name_table.find("cache").unwrap());
        assert_eq!(
            facade_name.map(|method_name| name_table.text(method_name)),
            Some("Illuminate\\Support\\Facades\\Cache")
        );
    }
}
