//! Gives each name of the PHP rule lists its index among the read's names. PHP ignores the letter case of classes,
//! functions and methods, so the link compares every such name in lower case.

mod listed_roles;
mod performance_lists;
mod security_lists;
mod template_lists;

use std::collections::BTreeMap;

use crate::linked_checks::{NameSet, OperationList, RuleNames, TypeOperations};
use crate::name_table::{FactId, NameMap, NameTable};
use crate::php_syntax::name_roles::{AttributeRole, ClassRoles, FunctionRoles, MethodRoles};
use crate::php_syntax::rule_files::{MemberTypesRule, PhpRuleFiles};
use crate::php_syntax::written_names::{NAME_SEPARATOR, to_last_part};
use listed_roles::{list_attribute_roles, list_class_roles, list_function_roles, list_method_roles};
pub use performance_lists::{PerformanceLists, TableReadMethods};
pub use security_lists::{CheckedArgument, ListedCalls, SecurityCheck, SecurityLists};
pub use template_lists::TemplateLists;

/// Gives the names of a PHP rule list their indexes in lower case.
struct LowerCaseNames;

impl RuleNames for LowerCaseNames {
    fn add_type(&mut self, name_table: &mut NameTable, full_name: &str) -> FactId {
        name_table.intern(&full_name.to_ascii_lowercase())
    }

    fn add_operation(&mut self, name_table: &mut NameTable, operation_name: &str) -> FactId {
        name_table.intern(&operation_name.to_ascii_lowercase())
    }
}

/// Ends the class of a list's objects in a rule file.
const LIST_END: &str = "[]";

/// Stands in a rule file for the class of the object that has a member.
const OWN_CLASS: &str = "static";

/// Holds what a member of a library's class gives.
#[derive(Clone, Copy, Debug)]
pub struct MemberType {
    /// Names the class that has the member, in lower case.
    pub owner_name: FactId,
    /// Names the class of the object that the member gives, or nothing for the class of the object that has the member.
    pub class_name: Option<FactId>,
    /// Says whether the member gives a list of such objects.
    pub is_list: bool,
}

/// Holds the PHP rule lists of a read with the index of each name.
#[derive(Debug)]
pub struct LinkedRules {
    /// Finds a class's roles by its full name.
    class_roles: NameMap<ClassRoles>,
    /// Finds a method's roles by its name.
    method_roles: NameMap<MethodRoles>,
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
    /// Lists the functions that add code to a hook of WordPress.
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
    /// Lists PHP's own namespaces, each with one part.
    pub platform_namespaces: NameSet,
    /// Lists PHP's own classes that stand in no namespace.
    pub platform_classes: NameSet,
    /// Holds the Performance checks.
    pub performance_lists: Option<PerformanceLists>,
    /// Holds the Security checks.
    pub security_lists: Option<SecurityLists>,
}

impl LinkedRules {
    /// Gives every name of the rule files its index.
    pub fn new(rule_files: &PhpRuleFiles, name_table: &mut NameTable) -> Self {
        let (library_types, database_rule) = (&rule_files.library_types, &rule_files.database_rule);
        let (request_rule, platform_rule) = (&rule_files.request_rule, &rule_files.platform_rule);
        let background_rule = &rule_files.background_rule;
        let mut add_names = |rule_names: &[String]| -> Vec<FactId> {
            let lower_names = rule_names.iter().map(|rule_name| rule_name.to_ascii_lowercase());
            lower_names.map(|lower_name| name_table.intern(&lower_name)).collect()
        };

        // give the classes, the attributes and the methods their roles
        let class_roles = list_class_roles(rule_files, &mut add_names);
        let attribute_roles = list_attribute_roles(rule_files, &mut add_names);
        let method_roles = list_method_roles(rule_files, &mut add_names);
        let function_roles = list_function_roles(rule_files, &mut add_names);

        // give the namespaces and the classes of PHP itself their indexes
        let platform_namespaces = NameSet::from_iter(add_names(&platform_rule.platform_namespaces));
        let platform_classes = NameSet::from_iter(add_names(&platform_rule.platform_classes));

        // keep the types of the listed calls, because a repository can hold such a library itself
        let database_operations = database_rule.database_operations.iter();
        let database_types: Vec<String> = database_operations
            .map(|listed_type| listed_type.type_name.clone())
            .collect();
        let database_types = NameSet::from_iter(add_names(&database_types));

        // give each facade of the framework its global name beside its full one
        let global_names = add_names(&library_types.facade_names);
        let to_full_name =
            |facade_name: &String| format!("{}{NAME_SEPARATOR}{facade_name}", library_types.facade_namespace);
        let full_names = library_types.facade_names.iter().map(to_full_name);
        let facade_names = global_names
            .into_iter()
            .zip(full_names.map(|full_name| name_table.intern(&full_name)))
            .collect();

        // keep the last part of a worker's type in its own letter case too
        let worker_names = background_rule.worker_types.iter().map(|type_name| {
            let lower_name = name_table.intern(&type_name.to_ascii_lowercase());
            (lower_name, to_last_part(type_name).to_owned())
        });
        let worker_types = worker_names.collect();

        // keep the letter case of a user's class, because Composer's rules find it and they keep the case
        let user_types = library_types.user_types.iter();
        let manager_methods = &rule_files.repository_map.entity_manager_methods;
        Self {
            class_roles,
            method_roles,
            function_roles,
            attribute_roles,
            facade_names,
            returned_types: to_type_names(name_table, &library_types.returned_types),
            manager_returned_types: to_type_names(name_table, &manager_methods.returned_types),
            function_returned_types: to_type_names(name_table, &library_types.function_returned_types),
            property_types: to_type_names(name_table, &library_types.property_types),
            registered_parents: to_type_names(name_table, &library_types.registered_parents),
            member_types: to_member_types(name_table, &library_types.member_types),
            user_types: user_types.map(|user_type| name_table.intern(user_type)).collect(),
            route_operations: to_operation_list(name_table, &request_rule.route_operations),
            query_call_words: database_rule.query_call_words.clone(),
            preparing_call_words: database_rule.preparing_call_words.clone(),
            database_operations: to_operation_list(name_table, &database_rule.database_operations),
            database_types,
            hook_functions: to_name_set(name_table, &request_rule.hook_functions),
            page_hooks: request_rule.page_hooks.clone(),
            request_namespaces: request_rule.request_namespaces.clone(),
            controller_namespace: request_rule.controller_namespace.clone(),
            worker_types,
            worker_operations: to_operation_list(name_table, &background_rule.worker_operations),
            worker_functions: to_name_set(name_table, &background_rule.worker_functions),
            template_lists: TemplateLists::new(&rule_files.template_rule, name_table),
            platform_namespaces,
            platform_classes,
            performance_lists: rule_files
                .performance_rule
                .as_ref()
                .map(|performance_rule| PerformanceLists::new(performance_rule, name_table)),
            security_lists: rule_files
                .security_rule
                .as_ref()
                .zip(rule_files.changing_values_rule.as_ref())
                .map(|(security_rule, changing_values_rule)| {
                    SecurityLists::new(security_rule, changing_values_rule, name_table)
                }),
        }
    }

    /// Returns the roles of a library's class. The name is in lower case.
    pub fn class_roles(&self, class_name: FactId) -> ClassRoles {
        self.class_roles.get(&class_name).copied().unwrap_or_default()
    }

    /// Returns the roles of a method. The name is in lower case.
    pub fn method_roles(&self, method_name: FactId) -> MethodRoles {
        self.method_roles.get(&method_name).copied().unwrap_or_default()
    }

    /// Returns the roles of a function that some list names. The name is in lower case.
    pub fn function_roles(&self, function_name: FactId) -> Option<&FunctionRoles> {
        self.function_roles.get(&function_name)
    }

    /// Returns what an attribute declares. The name is in lower case.
    pub fn attribute_role(&self, attribute_name: FactId) -> Option<AttributeRole> {
        self.attribute_roles.get(&attribute_name).copied()
    }

    /// Returns the full name of a framework's facade by its global name in lower case.
    pub fn facade_name(&self, global_name: FactId) -> Option<FactId> {
        self.facade_names.get(&global_name).copied()
    }

    /// Returns the full name of the class whose object a method returns. The method's name is in lower case.
    pub fn returned_type(&self, method_name: FactId, is_entity_manager: bool) -> Option<FactId> {
        let manager_type = self
            .manager_returned_types
            .get(&method_name)
            .filter(|_| is_entity_manager);
        manager_type.or_else(|| self.returned_types.get(&method_name)).copied()
    }

    /// Returns the full name of the class whose object a function returns. The function's name is in lower case.
    pub fn function_returned_type(&self, function_name: FactId) -> Option<FactId> {
        self.function_returned_types.get(&function_name).copied()
    }

    /// Returns the full name of the class that a framework registers with a global name in lower case.
    pub fn registered_parent(&self, global_name: FactId) -> Option<FactId> {
        self.registered_parents.get(&global_name).copied()
    }

    /// Returns the full name of the class whose object a property holds. The property's name is in lower case.
    pub fn property_type(&self, property_name: FactId) -> Option<FactId> {
        self.property_types.get(&property_name).copied()
    }

    /// Returns what a member gives for each class that a list names with it. The member's name is in lower case.
    pub fn member_types(&self, member_name: FactId) -> &[MemberType] {
        self.member_types.get(&member_name).map_or(&[], Vec::as_slice)
    }
}

/// Gives each listed name its index in lower case, and the type beside it the index of its written name.
fn to_type_names(name_table: &mut NameTable, named_types: &BTreeMap<String, String>) -> NameMap<FactId> {
    let to_name_ids = |(listed_name, type_name): (&String, &String)| {
        let lower_name = name_table.intern(&listed_name.to_ascii_lowercase());
        (lower_name, name_table.intern(type_name))
    };
    named_types.iter().map(to_name_ids).collect()
}

/// Gives each member of a library's classes its index in lower case, with what it gives for each class.
fn to_member_types(name_table: &mut NameTable, listed_types: &[MemberTypesRule]) -> NameMap<Vec<MemberType>> {
    let mut member_types: NameMap<Vec<MemberType>> = NameMap::default();
    for listed_type in listed_types {
        for owner_name in &listed_type.types {
            let owner_name_id = name_table.intern(&owner_name.to_ascii_lowercase());
            for (member_name, member_type_name) in &listed_type.members {
                // read a type such as `static` or `yii\web\Request`, which can end in `[]`
                let element_name = member_type_name.strip_suffix(LIST_END);
                let class_name = element_name.unwrap_or(member_type_name);
                let member_type = MemberType {
                    owner_name: owner_name_id,
                    class_name: (class_name != OWN_CLASS).then(|| name_table.intern(class_name)),
                    is_list: element_name.is_some(),
                };
                let lower_name = name_table.intern(&member_name.to_ascii_lowercase());
                member_types.entry(lower_name).or_default().push(member_type);
            }
        }
    }
    member_types
}

/// Gives the names of a list their indexes in lower case.
fn to_name_set(name_table: &mut NameTable, rule_names: &[String]) -> NameSet {
    let lower_names = rule_names.iter().map(|rule_name| rule_name.to_ascii_lowercase());
    lower_names.map(|lower_name| name_table.intern(&lower_name)).collect()
}

/// Gives the types and the operations of a list their indexes in lower case.
fn to_operation_list(name_table: &mut NameTable, type_operations: &[TypeOperations]) -> OperationList {
    OperationList::new(&mut LowerCaseNames, name_table, type_operations)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::php_syntax::name_roles::MethodResult;
    use crate::php_syntax::value_types::ValueKind;
    use crate::read_request::InspectionKind;

    #[test]
    fn gives_a_method_a_role_for_each_kind_of_value() {
        let mut name_table = NameTable::default();
        let rule_files = PhpRuleFiles::load(InspectionKind::Quality).unwrap();
        let linked_rules = LinkedRules::new(&rule_files, &mut name_table);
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

        // find a class in lower case and a facade by its global name
        let model_name = name_table.find("illuminate\\database\\eloquent\\model").unwrap();
        assert!(linked_rules.class_roles(model_name).has(ClassRoles::MODEL));
        let facade_name = linked_rules.facade_name(name_table.find("cache").unwrap());
        assert_eq!(
            facade_name.map(|method_name| name_table.text(method_name)),
            Some("Illuminate\\Support\\Facades\\Cache")
        );
    }
}
