//! Gives each name of the Java, Kotlin, C# and Swift rule lists its index among the read's names.
//!
//! The link compares indexes, never texts. A listed name that no file of the read wrote still gets an index.

// the lists of the Performance checks
mod performance_lists;

use std::collections::HashMap;

use crate::csharp_syntax::performance_lists::CSharpPerformanceLists;
use crate::csharp_syntax::rule_files::CSharpRuleFiles;
use crate::csharp_syntax::security_lists::CSharpSecurityLists;
use crate::csharp_syntax::value_type_lists::ValueTypeLists;
use crate::jvm_syntax::rule_files::{JvmRuleFiles, OperandRule, RepositoryMapRule};
use crate::linked_checks::RuleNames;
pub use crate::linked_checks::{CheckName, NameSet, OperationList};
use crate::name_table::NameTable;
use crate::swift_syntax::value_lists::{SwiftValueLists, SwiftValueRule};
use crate::typed_languages::fact_builder::starts_with_uppercase;
use crate::typed_languages::facts::{FactId, NO_FACT};
pub use crate::typed_languages::linked_rules::performance_lists::PerformanceLists;

/// Finds a listed class or function by its package and its own name. A wildcard import and a default package supply
/// only listed names.
#[derive(Debug, Default)]
pub struct ListedNames {
    /// Holds each full name by the indexes of its package and its own name.
    full_names: HashMap<(FactId, FactId), FactId>,
    /// Holds every full name of a C# type.
    csharp_names: NameSet,
    /// Says whether a package is every name before the last dot, as for a C# type. A Java package ends before the first
    /// capitalized name.
    has_capitalized_packages: bool,
    /// Lists the C# namespaces whose extension methods or attributes a rule lists.
    member_namespaces: NameSet,
}

impl ListedNames {
    /// Starts the list of C# types.
    pub fn of_csharp() -> Self {
        Self {
            has_capitalized_packages: true,
            ..Self::default()
        }
    }

    /// Adds a full name and returns its index. A nested class is found through the class around it.
    pub fn add_name(&mut self, name_table: &mut NameTable, full_name: &str) -> FactId {
        if self.has_capitalized_packages {
            let (package_text, own_text) = full_name.rsplit_once('.').unwrap_or(("", full_name));

            // the namespace of a C# type is every name but the last
            let listed_name = name_table.intern(full_name);
            let package_and_type_name = (name_table.intern(package_text), name_table.intern(own_text));
            self.full_names.insert(package_and_type_name, listed_name);
            self.csharp_names.insert(listed_name);
            return listed_name;
        }

        // read the parts of a Java or Kotlin name
        let name_parts: Vec<&str> = full_name.split('.').collect();
        let last_index = name_parts.len().saturating_sub(1);

        // a package ends before the first capitalized name. a function's package is every name but the last
        let type_part_index = name_parts
            .iter()
            .position(|name_part| starts_with_uppercase(name_part))
            .unwrap_or(last_index);
        let package_name = name_table.intern(&name_parts.get(..type_part_index).unwrap_or_default().join("."));
        let own_name = name_table.intern(name_parts.get(type_part_index).copied().unwrap_or_default());

        // give the class around a nested class an index too and each name from that class to the nested class
        for end_index in type_part_index..=last_index {
            let outer_name = name_table.intern(&name_parts.get(..=end_index).unwrap_or_default().join("."));
            if end_index == type_part_index {
                self.full_names.insert((package_name, own_name), outer_name);
            }
        }
        name_table.intern(full_name)
    }

    /// Adds every full name of a list and returns their indexes.
    pub fn add_names(&mut self, name_table: &mut NameTable, full_names: &[String]) -> NameSet {
        full_names
            .iter()
            .map(|full_name| self.add_name(name_table, full_name))
            .collect()
    }

    /// Adds a C# namespace with listed extension methods or attributes and returns its index.
    pub fn add_namespace(&mut self, name_table: &mut NameTable, namespace_text: &str) -> FactId {
        let namespace_name = name_table.intern(namespace_text);
        self.member_namespaces.insert(namespace_name);
        namespace_name
    }

    /// Lists the C# namespaces with listed extension methods or attributes.
    pub fn list_namespaces(&self) -> impl Iterator<Item = FactId> {
        self.member_namespaces.iter().copied()
    }

    /// Says whether a C# namespace holds listed extension methods or attributes.
    pub fn has_namespace(&self, namespace_name: FactId) -> bool {
        self.member_namespaces.contains(&namespace_name)
    }

    /// Finds the full name of a listed class or function of a package.
    pub fn find(&self, package_name: FactId, own_name: FactId) -> Option<FactId> {
        self.full_names.get(&(package_name, own_name)).copied()
    }

    /// Says whether an index marks the full name of a listed C# type.
    pub fn has_full_name(&self, full_name: FactId) -> bool {
        self.csharp_names.contains(&full_name)
    }

    /// Lists the package and the own name of each listed name.
    pub fn list_names(&self) -> impl Iterator<Item = (FactId, FactId)> {
        self.full_names.keys().copied()
    }
}

impl RuleNames for ListedNames {
    fn add_type(&mut self, name_table: &mut NameTable, full_name: &str) -> FactId {
        self.add_name(name_table, full_name)
    }
}

/// Holds the rule lists of a read with the index of each name. The lists of another language are empty.
#[derive(Debug, Default)]
pub struct LinkedRules {
    /// Finds a listed class or function by its package and its own name.
    pub listed_names: ListedNames,
    /// Lists the packages whose names a Java file uses with no import.
    pub java_default_packages: Vec<FactId>,
    /// Lists the packages whose names a Kotlin file uses with no import.
    pub kotlin_default_packages: Vec<FactId>,
    /// Lists the starts of the platform's own package names.
    pub platform_prefixes: Vec<String>,
    /// Lists the calls that keep a collection's element type.
    pub kept_element_operations: NameSet,
    /// Lists the repository types whose calls wait for their rows.
    pub repository_types: NameSet,
    /// Lists the repository types that return their rows as a stream.
    pub stream_repository_types: NameSet,
    /// Lists the repository operations that return the entity.
    pub entity_results: NameSet,
    /// Lists the repository operations that return every entity they read.
    pub entity_list_results: NameSet,
    /// Names the collection type that those operations return.
    pub entity_list_type: FactId,
    /// Lists the annotations that register a route.
    pub route_annotation_types: NameSet,
    /// Lists the Kotlin functions whose call registers a route.
    pub route_functions: NameSet,
    /// Holds what a member of a type outside the repository returns in C#.
    pub value_type_lists: ValueTypeLists,
    /// Holds what a member of a type outside the repository returns in Swift.
    pub swift_value_lists: SwiftValueLists,
    /// Holds the Performance checks of Java and Kotlin.
    pub performance_lists: Option<PerformanceLists>,
    /// Holds the Performance checks of C#.
    pub csharp_performance_lists: Option<CSharpPerformanceLists>,
    /// Holds the Security checks of C#.
    pub csharp_security_lists: Option<CSharpSecurityLists>,
    /// Lists the Security checks of Java and Kotlin.
    pub security_checks: Vec<OperandCheck>,
}

impl LinkedRules {
    /// Gives every name of the rule files its index.
    pub fn new(rule_files: &JvmRuleFiles, name_table: &mut NameTable) -> Self {
        let mut listed_names = ListedNames::default();
        let RepositoryMapRule {
            java_default_packages,
            kotlin_default_packages,
            platform_prefixes,
            kept_element_operations,
            repository_types,
            stream_repository_types,
            entity_results,
            entity_list_results,
            entity_list_type,
            route_annotation_types,
            route_functions,
        } = &rule_files.repository_map;

        // read the lists of the kind's checks before the lists that every kind reads
        let performance_lists = rule_files.performance_rule.as_ref().map(|performance_rule| {
            PerformanceLists::new(
                &mut listed_names,
                name_table,
                performance_rule,
                rule_files.coroutine_rule.as_ref(),
            )
        });
        let security_checks = rule_files
            .security_rules
            .iter()
            .map(|operand_rule| OperandCheck::new(&mut listed_names, name_table, operand_rule))
            .collect();

        // give the packages and the types of every kind's map their indexes
        let mut to_package_names = |package_names: &[String]| {
            package_names
                .iter()
                .map(|package_name| name_table.intern(package_name))
                .collect()
        };
        Self {
            java_default_packages: to_package_names(java_default_packages),
            kotlin_default_packages: to_package_names(kotlin_default_packages),
            platform_prefixes: platform_prefixes.clone(),
            kept_element_operations: to_name_set(name_table, kept_element_operations),
            repository_types: listed_names.add_names(name_table, repository_types),
            stream_repository_types: listed_names.add_names(name_table, stream_repository_types),
            entity_results: to_name_set(name_table, entity_results),
            entity_list_results: to_name_set(name_table, entity_list_results),
            entity_list_type: listed_names.add_name(name_table, entity_list_type),
            route_annotation_types: listed_names.add_names(name_table, route_annotation_types),
            route_functions: listed_names.add_names(name_table, route_functions),
            value_type_lists: ValueTypeLists::default(),
            swift_value_lists: SwiftValueLists::default(),
            performance_lists,
            csharp_performance_lists: None,
            csharp_security_lists: None,
            security_checks,
            listed_names,
        }
    }

    /// Gives every name of the Swift rule file its index.
    pub fn of_swift(value_rule: &SwiftValueRule, name_table: &mut NameTable) -> Self {
        Self {
            swift_value_lists: SwiftValueLists::new(value_rule, name_table),
            ..Self::default()
        }
    }

    /// Gives every name of the C# rule files its index.
    pub fn of_csharp(rule_files: &CSharpRuleFiles, name_table: &mut NameTable) -> Self {
        let mut listed_names = ListedNames::of_csharp();
        let performance_rule = rule_files.performance_rule.as_ref();
        let csharp_performance_lists = performance_rule
            .map(|performance_rule| CSharpPerformanceLists::new(&mut listed_names, name_table, performance_rule));

        // a read has the rules of one inspection kind, so the lists of the other kinds stay empty
        let security_rule = rule_files.security_rule.as_ref();
        let csharp_security_lists =
            security_rule.map(|security_rule| CSharpSecurityLists::new(&mut listed_names, name_table, security_rule));
        let value_type_lists = ValueTypeLists::new(&rule_files.value_rule, &mut listed_names, name_table);
        Self {
            listed_names,
            java_default_packages: Vec::new(),
            kotlin_default_packages: Vec::new(),
            platform_prefixes: Vec::new(),
            kept_element_operations: NameSet::default(),
            repository_types: NameSet::default(),
            stream_repository_types: NameSet::default(),
            entity_results: NameSet::default(),
            entity_list_results: NameSet::default(),
            entity_list_type: NO_FACT,
            route_annotation_types: NameSet::default(),
            route_functions: NameSet::default(),
            value_type_lists,
            swift_value_lists: SwiftValueLists::default(),
            performance_lists: None,
            csharp_performance_lists,
            csharp_security_lists,
            security_checks: Vec::new(),
        }
    }

    /// Says whether a full name belongs to the platform.
    pub fn is_platform_name(&self, full_name: &str) -> bool {
        self.platform_prefixes
            .iter()
            .any(|platform_prefix| full_name.starts_with(platform_prefix.as_str()))
    }

    /// Says whether a type is a repository of either kind.
    pub fn is_repository_type(&self, type_name: FactId) -> bool {
        self.repository_types.contains(&type_name) || self.stream_repository_types.contains(&type_name)
    }
}

/// Holds a Security check with the index of each name.
#[derive(Debug)]
pub struct OperandCheck {
    /// Names the check.
    pub check_name: CheckName,
    /// Reads the first operand alone.
    pub is_first_operand_only: bool,
    /// Lists the operations.
    pub operation_list: OperationList,
    /// Lists the Kotlin functions whose call is a candidate.
    pub function_names: NameSet,
}

impl OperandCheck {
    /// Gives every name of a Security check its index.
    fn new(listed_names: &mut ListedNames, name_table: &mut NameTable, operand_rule: &OperandRule) -> Self {
        Self {
            check_name: CheckName::new(&operand_rule.check_name, &operand_rule.subject),
            is_first_operand_only: operand_rule.is_first_operand_only,
            operation_list: OperationList::new(listed_names, name_table, &operand_rule.operations),
            function_names: listed_names.add_names(name_table, &operand_rule.functions),
        }
    }
}

/// Returns the indexes of the plain names of a list.
pub fn to_name_set(name_table: &mut NameTable, listed_names: &[String]) -> NameSet {
    listed_names
        .iter()
        .map(|listed_name| name_table.intern(listed_name))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::read_request::InspectionKind;

    /// Links the rule files of an inspection kind and returns the linked rules with the names.
    fn link_rules(inspection_kind: InspectionKind) -> (LinkedRules, NameTable) {
        let mut name_table = NameTable::default();
        let rule_files = JvmRuleFiles::load(inspection_kind).unwrap();
        (LinkedRules::new(&rule_files, &mut name_table), name_table)
    }

    #[test]
    fn finds_a_listed_class_by_its_package_and_name() {
        let (linked_rules, name_table) = link_rules(InspectionKind::Security);
        let find_name = |name: &str| name_table.find(name).unwrap();

        // find a class, the class around a nested class and nothing for another package's class of the same name
        let listed_names = &linked_rules.listed_names;
        assert_eq!(
            listed_names.find(find_name("java.io"), find_name("File")),
            Some(find_name("java.io.File"))
        );
        assert_eq!(
            listed_names.find(find_name("okhttp3"), find_name("Request")),
            Some(find_name("okhttp3.Request"))
        );
        assert_eq!(listed_names.find(find_name("java.nio.file"), find_name("File")), None);
        assert!(name_table.find("okhttp3.Request.Builder").is_some());
        assert!(
            linked_rules.is_platform_name("java.util.List") && !linked_rules.is_platform_name("javax.sql.DataSource")
        );
    }

    #[test]
    fn matches_an_operation_by_its_type_and_chain() {
        let (linked_rules, name_table) = link_rules(InspectionKind::Performance);
        let find_name = |name: &str| name_table.find(name).unwrap();
        let model_operations = &linked_rules.performance_lists.as_ref().unwrap().model_operations;
        let is_openai = |type_name: FactId| type_name == find_name("com.openai.client.OpenAIClient");

        // match the listed chain alone
        let (chat_name, completions_name, create_name) =
            (find_name("chat"), find_name("completions"), find_name("create"));
        assert!(model_operations.has_operation(is_openai, &[chat_name, completions_name], create_name));
        assert!(!model_operations.has_operation(is_openai, &[completions_name], create_name));
        assert!(!model_operations.has_operation(is_openai, &[], create_name));
        assert!(!model_operations.has_operation(|_| false, &[chat_name, completions_name], create_name));

        // match any chain for a client that the rule file lists with `*`.
        // match only a call on the value itself for a model that the rule file lists with no chain
        let is_chat_client =
            |type_name: FactId| type_name == find_name("org.springframework.ai.chat.client.ChatClient");
        assert!(model_operations.has_operation(is_chat_client, &[chat_name, completions_name], find_name("call")));
        let is_chat_model = |type_name: FactId| type_name == find_name("org.springframework.ai.chat.model.ChatModel");
        assert!(model_operations.has_operation(is_chat_model, &[], find_name("call")));
        assert!(!model_operations.has_operation(is_chat_model, &[chat_name], find_name("call")));
    }

    #[test]
    fn counts_a_construction_of_a_listed_type() {
        // find the check for a path of the file system
        let (linked_rules, name_table) = link_rules(InspectionKind::Security);
        let file_system_path = linked_rules
            .security_checks
            .iter()
            .find(|operand_check| operand_check.check_name.check_name == "fileSystemPath")
            .unwrap();

        // count a construction of the type that the rule file marks
        assert!(
            file_system_path
                .operation_list
                .is_constructed(name_table.find("java.io.File").unwrap())
        );

        // count no construction of a type that the rule file lists for its operations alone
        assert!(
            !file_system_path
                .operation_list
                .is_constructed(name_table.find("java.nio.file.Files").unwrap())
        );
    }
}
