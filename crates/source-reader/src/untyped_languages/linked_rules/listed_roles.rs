//! Joins the lists of the rule files into the roles of each class, attribute, method and function.

use super::ListedNames;
use crate::name_table::NameMap;
use crate::untyped_languages::loaded_relations::LOADING_METHODS;
use crate::untyped_languages::name_roles::{
    AttributeRole, ClassRoles, ClosureInput, FunctionResult, FunctionRoles, MethodResult, MethodRoles, QueriedValues,
};
use crate::untyped_languages::rule_files::RuleFiles;
use crate::untyped_languages::value_types::ValueKind;

/// Returns the result of a function for the text beside its name.
type ToFunctionResult = fn(String) -> FunctionResult;

/// Gives each listed class its roles.
pub(super) fn list_class_roles(rule_files: &RuleFiles, listed_names: &mut ListedNames<'_>) -> NameMap<ClassRoles> {
    let (repository_map, library_types) = (&rule_files.repository_map, &rule_files.library_types);
    let request_rule = &rule_files.request_rule;
    let role_types = [
        (ClassRoles::MODEL, &repository_map.model_types),
        (ClassRoles::QUERY, &repository_map.query_types),
        (ClassRoles::ONE_RELATION, &repository_map.one_relation_types),
        (ClassRoles::MANY_RELATION, &repository_map.many_relation_types),
        (ClassRoles::MODEL_COLLECTION, &repository_map.model_collection_types),
        (ClassRoles::COLLECTION, &repository_map.collection_types),
        (ClassRoles::REPOSITORY, &repository_map.repository_types),
        (ClassRoles::ENTITY_MANAGER, &repository_map.entity_manager_types),
        (ClassRoles::STARTS_TABLE_QUERY, &repository_map.table_types),
        (ClassRoles::FACADE, &library_types.facade_types),
        (ClassRoles::SIGNED_IN_USER, &library_types.signed_in_user_types),
        (ClassRoles::REQUEST, &request_rule.request_types),
        (ClassRoles::RESOURCE, &repository_map.resource_types),
        (
            ClassRoles::SETS_UP_DATABASE,
            &rule_files.database_rule.database_setup_types,
        ),
        (ClassRoles::LOADS_MODELS, &library_types.model_loading_types),
        (ClassRoles::TABLE_CLASS, &library_types.table_class_types),
        (ClassRoles::CONTROLLER, &request_rule.controller_types),
        (ClassRoles::CONTROLLER, &request_rule.browser_component_types),
        (ClassRoles::BROWSER_COMPONENT, &request_rule.browser_component_types),
        (ClassRoles::CONSOLE_CONTROLLER, &request_rule.console_controller_types),
        (ClassRoles::BACKGROUND, &rule_files.background_rule.background_types),
        (ClassRoles::WORKER, &rule_files.background_rule.worker_types),
    ];

    // join the roles of a class that several lists name
    let mut class_roles: NameMap<ClassRoles> = NameMap::default();
    for (class_role, type_names) in role_types {
        // join the roles of a type, because it can have several
        for type_name in listed_names.add_names(type_names) {
            let known_roles = class_roles.entry(type_name).or_default();
            *known_roles = known_roles.join(class_role);
        }
    }
    class_roles
}

/// Gives each listed attribute what it declares.
pub(super) fn list_attribute_roles(
    rule_files: &RuleFiles,
    listed_names: &mut ListedNames<'_>,
) -> NameMap<AttributeRole> {
    let (repository_map, background_rule) = (&rule_files.repository_map, &rule_files.background_rule);
    let role_attributes = [
        (AttributeRole::Entity, &repository_map.entity_attributes),
        (AttributeRole::OneRelation, &repository_map.one_relation_attributes),
        (AttributeRole::ManyRelation, &repository_map.many_relation_attributes),
        (AttributeRole::Scope, &repository_map.scope_attributes),
        (AttributeRole::Route, &rule_files.request_rule.route_attributes),
        (AttributeRole::Template, &rule_files.template_rule.template_attributes),
        (AttributeRole::Worker, &background_rule.worker_attributes),
        (AttributeRole::Background, &background_rule.background_attributes),
    ];

    // give each attribute one role, because it declares one thing
    let mut attribute_roles = NameMap::default();
    for (attribute_role, attribute_names) in role_attributes {
        attribute_roles.extend(
            listed_names
                .add_names(attribute_names)
                .into_iter()
                .map(|attribute_name| (attribute_name, attribute_role)),
        );
    }
    attribute_roles
}

/// Gives each listed method its roles.
pub(super) fn list_method_roles(rule_files: &RuleFiles, listed_names: &mut ListedNames<'_>) -> NameMap<MethodRoles> {
    let (repository_map, library_types) = (&rule_files.repository_map, &rule_files.library_types);
    let mut method_roles: NameMap<MethodRoles> = NameMap::default();
    let mut set_roles = |method_names: &[String], set_role: &dyn Fn(&mut MethodRoles)| {
        for method_name in listed_names.add_names(method_names) {
            set_role(method_roles.entry(method_name).or_default());
        }
    };

    // say what each method returns for a query
    let query_methods = &repository_map.query_methods;
    let query_results = [
        (MethodResult::SameValue, &query_methods.keeps_query),
        (MethodResult::LoadsRelations, &query_methods.loads_relations),
        (MethodResult::LoadsParent, &query_methods.loads_parent),
        (MethodResult::JoinsRelation, &query_methods.joins_relation),
        (MethodResult::SelectsAlias, &query_methods.selects_alias),
        (MethodResult::NamesEntity, &query_methods.names_entity),
        (MethodResult::LimitsRows, &query_methods.limits_rows),
        (MethodResult::Rows, &query_methods.returns_rows),
        (MethodResult::LimitedRows, &query_methods.returns_limited_rows),
        (
            MethodResult::RowsWithoutRelations,
            &query_methods.returns_rows_without_relations,
        ),
        (MethodResult::Row, &query_methods.returns_row),
        (MethodResult::RowOfRows, &query_methods.returns_row_of_rows),
        (MethodResult::ValueOfRows, &query_methods.returns_value_of_rows),
        (MethodResult::OtherValue, &query_methods.returns_value),
    ];
    for (method_result, method_names) in query_results {
        set_roles(method_names, &|method_roles| {
            method_roles.result_on_query = method_result
        });
    }

    // say what each method returns for a query if a block reads the rows
    let block_methods = &repository_map.block_methods;
    for (method_result, method_names) in [
        (MethodResult::Rows, &block_methods.returns_rows),
        (MethodResult::RowOfRows, &block_methods.returns_row),
        (MethodResult::ValueOfRows, &block_methods.returns_value),
    ] {
        set_roles(method_names, &|method_roles| {
            method_roles.result_with_block = method_result
        });
    }

    // say what each method returns for one row
    let (row_methods, rows_methods) = (&repository_map.row_methods, &repository_map.rows_methods);
    set_roles(&row_methods.keeps_row, &|method_roles| {
        method_roles.result_on_row = MethodResult::SameValue
    });
    set_roles(&row_methods.starts_query, &|method_roles| {
        method_roles.result_on_row = MethodResult::Query
    });

    // say what each method returns for many rows
    set_roles(&rows_methods.keeps_rows, &|method_roles| {
        method_roles.result_on_rows = MethodResult::SameValue
    });
    set_roles(&rows_methods.returns_row, &|method_roles| {
        method_roles.result_on_rows = MethodResult::Row
    });

    // give the loading methods their role. `load` adds relations to rows that the code already has
    for method_name in LOADING_METHODS.map(str::to_owned) {
        set_roles(&[method_name], &|method_roles| {
            method_roles.result_on_row = MethodResult::LoadsRelations;
            method_roles.result_on_rows = MethodResult::LoadsRelations;
        });
    }

    // say what each method returns for a repository and for an entity manager
    let repository_methods = &repository_map.repository_methods;
    let manager_methods = &repository_map.entity_manager_methods;
    for (method_result, method_names) in [
        (MethodResult::Rows, &repository_methods.returns_rows),
        (MethodResult::Row, &repository_methods.returns_row),
        (MethodResult::Query, &repository_methods.starts_query),
    ] {
        set_roles(method_names, &|method_roles| {
            method_roles.result_on_repository = method_result
        });
    }
    for (method_result, method_names) in [
        (MethodResult::Repository, &manager_methods.returns_repository),
        (MethodResult::Row, &manager_methods.returns_row),
        (MethodResult::Query, &manager_methods.starts_query),
    ] {
        set_roles(method_names, &|method_roles| {
            method_roles.result_on_entity_manager = method_result
        });
    }

    // say on which values each method runs a query. a method of a query runs it if it returns rows or another value
    for (queried_value, method_names) in [
        (QueriedValues::QUERY, &query_methods.returns_rows),
        (QueriedValues::QUERY, &query_methods.returns_limited_rows),
        (QueriedValues::QUERY, &query_methods.returns_rows_without_relations),
        (QueriedValues::QUERY, &query_methods.returns_row),
        (QueriedValues::QUERY, &query_methods.returns_row_of_rows),
        (QueriedValues::QUERY, &query_methods.returns_value_of_rows),
        (QueriedValues::QUERY, &query_methods.returns_value),
        (QueriedValues::LOADED_RELATION, &repository_map.loaded_relation_methods),
        (QueriedValues::ROW, &row_methods.runs_query),
        (QueriedValues::ROWS, &rows_methods.runs_query),
        (QueriedValues::REPOSITORY, &repository_methods.runs_query),
        (QueriedValues::ENTITY_MANAGER, &manager_methods.runs_query),
    ] {
        set_roles(method_names, &|method_roles| {
            method_roles.queried_values.add(queried_value)
        });
    }

    // take out the methods that run no query, and mark the ones whose arguments change what they do
    set_roles(&query_methods.runs_no_query, &|method_roles| {
        method_roles.queried_values.remove(QueriedValues::QUERY);
    });
    set_roles(&query_methods.starts_query_without_arguments, &|method_roles| {
        method_roles.can_start_query_without_arguments = true
    });

    // mark the methods that a number of rows changes, and the ones that every class has
    set_roles(&query_methods.takes_row_count, &|method_roles| {
        method_roles.takes_row_count = true
    });
    set_roles(&query_methods.belongs_to_every_class, &|method_roles| {
        method_roles.belongs_to_every_class = true
    });

    // mark the ones that only a query has
    set_roles(&query_methods.belongs_to_queries_alone, &|method_roles| {
        method_roles.belongs_to_queries_alone = true
    });

    // say what each method's closure gets
    for (closure_input, method_names) in [
        (ClosureInput::EachElement, &repository_map.per_element_methods),
        (ClosureInput::ResultAndElement, &repository_map.reduce_methods),
        (ClosureInput::Batch, &repository_map.batch_methods),
        (ClosureInput::SameValue, &repository_map.query_closure_methods),
    ] {
        set_roles(method_names, &|method_roles| method_roles.closure_input = closure_input);
    }
    set_roles(&repository_map.mapping_methods, &|method_roles| {
        method_roles.returns_closure_results = true
    });

    // mark the methods that declare a relation or ask a container
    for (relation_kind, method_names) in [
        (ValueKind::OneRelation, &repository_map.one_relation_methods),
        (ValueKind::ManyRelation, &repository_map.many_relation_methods),
    ] {
        set_roles(method_names, &|method_roles| method_roles.relation_kind = relation_kind);
    }
    set_roles(&library_types.container_methods, &|method_roles| {
        method_roles.is_container_method = true
    });

    // mark the methods that start a query of a table or return the user
    set_roles(&repository_map.table_methods, &|method_roles| {
        method_roles.is_table_method = true
    });
    set_roles(&library_types.signed_in_user_methods, &|method_roles| {
        method_roles.is_signed_in_user_method = true
    });
    method_roles
}

/// Gives each listed function its roles.
pub(super) fn list_function_roles(
    rule_files: &RuleFiles,
    listed_names: &mut ListedNames<'_>,
) -> NameMap<FunctionRoles> {
    let repository_map = &rule_files.repository_map;
    let mut function_roles: NameMap<FunctionRoles> = NameMap::default();
    for (function_result, function_names) in [
        (FunctionResult::SameList, &repository_map.kept_list_functions),
        (FunctionResult::Item, &repository_map.item_functions),
        (
            FunctionResult::ContainerObject,
            &rule_files.library_types.container_functions,
        ),
        (FunctionResult::ThemeFolder, &repository_map.theme_folder_functions),
    ] {
        for function_name in listed_names.add_names(function_names) {
            function_roles.entry(function_name).or_default().result = function_result.clone();
        }
    }

    // give each function that returns a folder or a path the text of its own
    let path_functions: [(_, ToFunctionResult); 3] = [
        (&repository_map.project_folder_functions, FunctionResult::ProjectFolder),
        (&repository_map.file_folder_functions, FunctionResult::FileFolder),
        (&repository_map.same_path_functions, FunctionResult::SamePath),
    ];
    for (function_texts, to_result) in path_functions {
        for (function_name, path_text) in function_texts {
            let name_key = listed_names.intern_key(function_name);
            function_roles.entry(name_key).or_default().result = to_result(path_text.clone());
        }
    }

    // mark the functions that call a closure for each element of a list
    for (list_index, function_names) in [
        (1, &repository_map.closure_first_functions),
        (0, &repository_map.list_first_functions),
    ] {
        for function_name in listed_names.add_names(function_names) {
            function_roles.entry(function_name).or_default().element_list_index = Some(list_index);
        }
    }

    // mark the functions that register a route or run a query
    for function_name in listed_names.add_names(&rule_files.request_rule.route_functions) {
        function_roles.entry(function_name).or_default().is_route_function = true;
    }
    for function_name in listed_names.add_names(&rule_files.database_rule.database_functions) {
        function_roles.entry(function_name).or_default().is_query_function = true;
    }
    function_roles
}
