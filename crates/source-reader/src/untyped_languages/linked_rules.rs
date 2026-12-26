//! Gives each name of a language's rule lists its key among the read's names. The link compares every name of a class, a
//! function and a method by its key.

mod listed_roles;
mod performance_lists;
mod security_lists;
mod template_lists;

use std::collections::BTreeMap;

use crate::linked_checks::{NameSet, OperationList, RuleNames, TypeOperations};
use crate::name_table::{FactId, NameMap, NameTable};
use crate::untyped_languages::linked_language::LanguageData;
use crate::untyped_languages::name_roles::{AttributeRole, ClassRoles, FunctionRoles, MethodRoles};
use crate::untyped_languages::name_words::to_last_part;
use crate::untyped_languages::rule_files::{MemberTypesRule, RuleFiles};
use listed_roles::{list_attribute_roles, list_class_roles, list_function_roles, list_method_roles};
pub use performance_lists::{PerformanceLists, TableReadMethods};
pub use security_lists::{CheckedArgument, ListedCalls, SecurityCheck, SecurityLists};
pub use template_lists::TemplateLists;

/// Gives the names of the rule lists their indexes, each as the key by which the link compares the name.
pub(super) struct ListedNames<'names> {
    /// Holds the names of the read.
    name_table: &'names mut NameTable,
    /// Holds how the language compares its names.
    language_data: &'static LanguageData,
}

impl ListedNames<'_> {
    /// Adds the key of a name.
    fn intern_key(&mut self, listed_name: &str) -> FactId {
        self.name_table.intern(&self.language_data.to_name_key(listed_name))
    }

    /// Adds a name as the list writes it.
    fn intern_written(&mut self, listed_name: &str) -> FactId {
        self.name_table.intern(listed_name)
    }

    /// Adds the keys of a list.
    fn add_names(&mut self, listed_names: &[String]) -> Vec<FactId> {
        listed_names
            .iter()
            .map(|listed_name| self.intern_key(listed_name))
            .collect()
    }

    /// Adds the keys of a list as a set.
    fn intern_name_set(&mut self, listed_names: &[String]) -> NameSet {
        self.add_names(listed_names).into_iter().collect()
    }

    /// Adds the types and the operations of a list.
    fn intern_operation_list(&mut self, type_operations: &[TypeOperations]) -> OperationList {
        OperationList::new(
            &mut OperationNames(self.language_data),
            self.name_table,
            type_operations,
        )
    }
}

/// Adds the types and the operations of a rule list as their keys.
struct OperationNames(&'static LanguageData);

impl RuleNames for OperationNames {
    fn add_type(&mut self, name_table: &mut NameTable, full_name: &str) -> FactId {
        name_table.intern(&self.0.to_name_key(full_name))
    }

    fn add_operation(&mut self, name_table: &mut NameTable, operation_name: &str) -> FactId {
        name_table.intern(&self.0.to_name_key(operation_name))
    }
}

/// Ends the class of a list's objects in a rule file.
const LIST_END: &str = "[]";

/// Stands in a rule file for the class of the object that has a member.
const OWN_CLASS: &str = "static";

/// Holds what a member of a library's class gives.
#[derive(Clone, Copy, Debug)]
pub struct MemberType {
    /// Holds the key of the class that has the member.
    pub owner_name: FactId,
    /// Names the class of the object that the member gives, or nothing for the class of the object that has the member.
    pub class_name: Option<FactId>,
    /// Says whether the member gives a list of such objects.
    pub is_list: bool,
}

/// Holds the rule lists of a read with the key of each name.
#[derive(Clone, Debug)]
pub struct LinkedRules {
    /// Finds a class's roles by its full name.
    class_roles: NameMap<ClassRoles>,
    /// Finds a method's roles by its name.
    method_roles: NameMap<MethodRoles>,
    /// Holds the start of a finder that a framework builds from the columns of a model, and what such a finder does.
    column_finder: Option<(&'static str, MethodRoles)>,
    /// Finds a function's roles by its name.
    function_roles: NameMap<FunctionRoles>,
    /// Finds what an attribute declares by its full name.
    attribute_roles: NameMap<AttributeRole>,
    /// Finds the full name of a framework's facade by its global name.
    facade_names: NameMap<FactId>,
    /// Finds the full name of the class whose object a method returns by the method's name.
    returned_types: NameMap<FactId>,
    /// Finds the same for a method of an entity manager.
    manager_returned_types: NameMap<FactId>,
    /// Finds the full name of the class whose object a function of a framework returns by the function's name.
    function_returned_types: NameMap<FactId>,
    /// Finds the full name of the class whose object a property holds by the property's name.
    property_types: NameMap<FactId>,
    /// Finds the full name of the class that a framework registers with a global name.
    registered_parents: NameMap<FactId>,
    /// Finds what a listed member gives by the member's name, once for each class that has it.
    member_types: NameMap<Vec<MemberType>>,
    /// Lists the full names that the class of a signed-in user can have, in their own letter case.
    pub user_types: Vec<FactId>,
    /// Lists the calls that register a route.
    pub route_operations: OperationList,
    /// Lists the words in the name of a call that runs the query that it gets as a text, in lower case.
    pub query_call_words: Vec<String>,
    /// Lists the words in the name of a call that only gets such a query ready, in lower case.
    pub preparing_call_words: Vec<String>,
    /// Lists the calls that run a database query on a value other than a query, rows, a repository or a manager.
    pub database_operations: OperationList,
    /// Lists the types that have such a call.
    pub database_types: NameSet,
    /// Lists the functions that add code to a hook of a framework.
    pub hook_functions: NameSet,
    /// Lists the hooks that a page view or another request runs. One that ends in `*` is the start of a hook's name.
    pub page_hooks: Vec<String>,
    /// Lists the parts of a namespace whose classes handle requests or run while one waits.
    pub request_namespaces: Vec<String>,
    /// Holds the namespace of the controllers that a route names by a short name.
    pub controller_namespace: String,
    /// Lists the classes whose code runs on a queue, each with the last part of its name.
    pub worker_types: Vec<(FactId, String)>,
    /// Lists the calls that register a schedule or a consumer.
    pub worker_operations: OperationList,
    /// Lists the functions that register a schedule.
    pub worker_functions: NameSet,
    /// Holds the calls that render a template.
    pub template_lists: TemplateLists,
    /// Lists the namespaces of the language itself, each with one part.
    pub platform_namespaces: NameSet,
    /// Lists the classes of the language itself that stand in no namespace.
    pub platform_classes: NameSet,
    /// Holds the Performance checks.
    pub performance_lists: Option<PerformanceLists>,
    /// Holds the Security checks.
    pub security_lists: Option<SecurityLists>,
}

impl LinkedRules {
    /// Gives every name of the rule files its index.
    pub fn new(rule_files: &RuleFiles, language_data: &'static LanguageData, name_table: &mut NameTable) -> Self {
        let (library_types, database_rule) = (&rule_files.library_types, &rule_files.database_rule);
        let (request_rule, platform_rule) = (&rule_files.request_rule, &rule_files.platform_rule);
        let background_rule = &rule_files.background_rule;
        let listed_names = &mut ListedNames {
            name_table,
            language_data,
        };

        // give the classes, the attributes and the methods their roles
        let class_roles = list_class_roles(rule_files, listed_names);
        let attribute_roles = list_attribute_roles(rule_files, listed_names);
        let method_roles = list_method_roles(rule_files, listed_names);
        let function_roles = list_function_roles(rule_files, listed_names);

        // give a finder such as `find_by_email` what the listed `find_by` does
        let column_finder = language_data.column_finder_start.map(|finder_start| {
            let listed_method = listed_names.intern_key(finder_start.trim_end_matches('_'));
            (
                finder_start,
                method_roles.get(&listed_method).copied().unwrap_or_default(),
            )
        });

        // give the namespaces and the classes of the language itself their keys
        let platform_namespaces = listed_names.intern_name_set(&platform_rule.platform_namespaces);
        let platform_classes = listed_names.intern_name_set(&platform_rule.platform_classes);

        // keep the types of the listed calls, because a repository can hold such a library itself
        let database_operations = database_rule.database_operations.iter();
        let database_types: Vec<String> = database_operations
            .map(|listed_type| listed_type.type_name.clone())
            .collect();
        let database_types = listed_names.intern_name_set(&database_types);

        // give each facade of the framework its global name beside its full one
        let global_names = listed_names.add_names(&library_types.facade_names);
        let to_full_name = |facade_name: &String| {
            format!(
                "{}{}{facade_name}",
                library_types.facade_namespace, language_data.name_separator
            )
        };
        let full_names = library_types.facade_names.iter().map(to_full_name);
        let facade_names = global_names
            .into_iter()
            .zip(full_names.map(|full_name| listed_names.intern_written(&full_name)))
            .collect();

        // keep the name of a worker's type as the code writes it too
        let worker_names = background_rule.worker_types.iter().map(|type_name| {
            let written_name = match language_data.has_compact_type_names {
                true => type_name,
                false => to_last_part(type_name),
            };
            (listed_names.intern_key(type_name), written_name.to_owned())
        });
        let worker_types = worker_names.collect();

        // keep the letter case of a user's class, because the project's rules find it and they keep the case
        let user_types = library_types.user_types.iter();
        let manager_methods = &rule_files.repository_map.entity_manager_methods;
        Self {
            class_roles,
            method_roles,
            column_finder,
            function_roles,
            attribute_roles,
            facade_names,
            returned_types: to_type_names(listed_names, &library_types.returned_types),
            manager_returned_types: to_type_names(listed_names, &manager_methods.returned_types),
            function_returned_types: to_type_names(listed_names, &library_types.function_returned_types),
            property_types: to_type_names(listed_names, &library_types.property_types),
            registered_parents: to_type_names(listed_names, &library_types.registered_parents),
            member_types: to_member_types(listed_names, &library_types.member_types),
            user_types: user_types
                .map(|user_type| listed_names.intern_written(user_type))
                .collect(),
            route_operations: listed_names.intern_operation_list(&request_rule.route_operations),
            query_call_words: database_rule.query_call_words.clone(),
            preparing_call_words: database_rule.preparing_call_words.clone(),
            database_operations: listed_names.intern_operation_list(&database_rule.database_operations),
            database_types,
            hook_functions: listed_names.intern_name_set(&request_rule.hook_functions),
            page_hooks: request_rule.page_hooks.clone(),
            request_namespaces: request_rule.request_namespaces.clone(),
            controller_namespace: request_rule.controller_namespace.clone(),
            worker_types,
            worker_operations: listed_names.intern_operation_list(&background_rule.worker_operations),
            worker_functions: listed_names.intern_name_set(&background_rule.worker_functions),
            template_lists: TemplateLists::new(&rule_files.template_rule, listed_names),
            platform_namespaces,
            platform_classes,
            performance_lists: rule_files
                .performance_rule
                .as_ref()
                .map(|performance_rule| PerformanceLists::new(performance_rule, listed_names)),
            security_lists: rule_files
                .security_rule
                .as_ref()
                .zip(rule_files.changing_values_rule.as_ref())
                .map(|(security_rule, changing_values_rule)| {
                    SecurityLists::new(security_rule, changing_values_rule, listed_names)
                }),
        }
    }

    /// Returns the roles of a library's class by the key of its name.
    pub fn class_roles(&self, class_name: FactId) -> ClassRoles {
        self.class_roles.get(&class_name).copied().unwrap_or_default()
    }

    /// Returns the roles of a method by the key of its name.
    pub fn method_roles(&self, method_name: FactId) -> MethodRoles {
        self.method_roles.get(&method_name).copied().unwrap_or_default()
    }

    /// Returns the roles of a method by the key and the text of its name. A finder that a framework builds from the
    /// columns of a model stands in no list.
    pub fn find_method_roles(&self, method_name: FactId, name_text: &str) -> MethodRoles {
        if let Some(listed_roles) = self.method_roles.get(&method_name) {
            return *listed_roles;
        }
        let column_finder = self.column_finder.as_ref();
        let named_finder = column_finder.filter(|(finder_start, _)| name_text.starts_with(finder_start));
        named_finder.map_or_else(MethodRoles::default, |(_, finder_roles)| *finder_roles)
    }

    /// Returns the roles of a function that some list names by the key of its name.
    pub fn function_roles(&self, function_name: FactId) -> Option<&FunctionRoles> {
        self.function_roles.get(&function_name)
    }

    /// Returns what an attribute declares by the key of its name.
    pub fn attribute_role(&self, attribute_name: FactId) -> Option<AttributeRole> {
        self.attribute_roles.get(&attribute_name).copied()
    }

    /// Returns the full name of a framework's facade by the key of its global name.
    pub fn facade_name(&self, global_name: FactId) -> Option<FactId> {
        self.facade_names.get(&global_name).copied()
    }

    /// Returns the full name of the class whose object a method returns by the key of the method's name.
    pub fn returned_type(&self, method_name: FactId, is_entity_manager: bool) -> Option<FactId> {
        let manager_type = self
            .manager_returned_types
            .get(&method_name)
            .filter(|_| is_entity_manager);
        manager_type.or_else(|| self.returned_types.get(&method_name)).copied()
    }

    /// Returns the full name of the class whose object a function returns by the key of its name.
    pub fn function_returned_type(&self, function_name: FactId) -> Option<FactId> {
        self.function_returned_types.get(&function_name).copied()
    }

    /// Returns the full name of the class that a framework registers with the key of a global name.
    pub fn registered_parent(&self, global_name: FactId) -> Option<FactId> {
        self.registered_parents.get(&global_name).copied()
    }

    /// Returns the full name of the class whose object a property holds by the key of its name.
    pub fn property_type(&self, property_name: FactId) -> Option<FactId> {
        self.property_types.get(&property_name).copied()
    }

    /// Returns what a member gives for each class that a list names with it. The name is a key.
    pub fn member_types(&self, member_name: FactId) -> &[MemberType] {
        self.member_types.get(&member_name).map_or(&[], Vec::as_slice)
    }
}

/// Gives each listed name its key, and the type beside it the index of its written name.
fn to_type_names(listed_names: &mut ListedNames<'_>, named_types: &BTreeMap<String, String>) -> NameMap<FactId> {
    let to_name_ids = |(listed_name, type_name): (&String, &String)| {
        let name_key = listed_names.intern_key(listed_name);
        (name_key, listed_names.intern_written(type_name))
    };
    named_types.iter().map(to_name_ids).collect()
}

/// Gives each member of a library's classes its key, with what it gives for each class.
fn to_member_types(listed_names: &mut ListedNames<'_>, listed_types: &[MemberTypesRule]) -> NameMap<Vec<MemberType>> {
    let mut member_types: NameMap<Vec<MemberType>> = NameMap::default();
    for listed_type in listed_types {
        for owner_name in &listed_type.types {
            let owner_name_id = listed_names.intern_key(owner_name);
            for (member_name, member_type_name) in &listed_type.members {
                // read a type such as `static` or `yii\web\Request`, which can end in `[]`
                let element_name = member_type_name.strip_suffix(LIST_END);
                let class_name = element_name.unwrap_or(member_type_name);
                let member_type = MemberType {
                    owner_name: owner_name_id,
                    class_name: (class_name != OWN_CLASS).then(|| listed_names.intern_written(class_name)),
                    is_list: element_name.is_some(),
                };
                let name_key = listed_names.intern_key(member_name);
                member_types.entry(name_key).or_default().push(member_type);
            }
        }
    }
    member_types
}
