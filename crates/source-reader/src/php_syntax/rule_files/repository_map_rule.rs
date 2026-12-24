//! Holds the rule file of the PHP models, queries, rows and lists as its lists of names.

use std::collections::BTreeMap;

use serde::Deserialize;

/// Lists the methods of a query by what they return.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct QueryMethods {
    /// Lists the methods that load the relations that their arguments name.
    pub loads_relations: Vec<String>,
    /// Lists the methods after which each row of a relation brings its parent.
    pub loads_parent: Vec<String>,
    /// Lists the methods that join a relation with an alias.
    pub joins_relation: Vec<String>,
    /// Lists the methods that select the alias of a joined relation.
    pub selects_alias: Vec<String>,
    /// Lists the methods whose first argument names the entity.
    pub names_entity: Vec<String>,
    /// Lists the methods that limit the rows.
    pub limits_rows: Vec<String>,
    /// Lists the methods that return every row.
    pub returns_rows: Vec<String>,
    /// Lists the methods that return some of the rows or read them in batches.
    pub returns_limited_rows: Vec<String>,
    /// Lists the methods that return every row one by one and load no relation.
    pub returns_rows_without_relations: Vec<String>,
    /// Lists the methods that return one row.
    pub returns_row: Vec<String>,
    /// Lists the methods that return no row.
    pub returns_value: Vec<String>,
    /// Lists the methods of the lists above that run no query.
    pub runs_no_query: Vec<String>,
    /// Lists the methods of the lists above that only start a query if they get no argument.
    pub starts_query_without_arguments: Vec<String>,
}

/// Lists the methods of one row by what they return.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RowMethods {
    /// Lists the methods that return the row itself.
    pub keeps_row: Vec<String>,
    /// Lists the methods that start a query.
    pub starts_query: Vec<String>,
    /// Lists the methods that run a query.
    pub runs_query: Vec<String>,
}

/// Lists the methods of many rows or of a list by what they return.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RowsMethods {
    /// Lists the methods that return the rows or some of them.
    pub keeps_rows: Vec<String>,
    /// Lists the methods that return one of the rows.
    pub returns_row: Vec<String>,
    /// Lists the methods that run a query.
    pub runs_query: Vec<String>,
}

/// Lists the methods of a repository by what they return.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RepositoryMethods {
    /// Lists the methods that return many rows.
    pub returns_rows: Vec<String>,
    /// Lists the methods that return one row.
    pub returns_row: Vec<String>,
    /// Lists the methods that start a query.
    pub starts_query: Vec<String>,
    /// Lists the methods that run a query.
    pub runs_query: Vec<String>,
}

/// Lists the methods of an entity manager by what they return for the entity that their first argument names.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct EntityManagerMethods {
    /// Lists the methods that return the entity's repository.
    pub returns_repository: Vec<String>,
    /// Lists the methods that return one row.
    pub returns_row: Vec<String>,
    /// Lists the methods that start a query.
    pub starts_query: Vec<String>,
    /// Lists the methods that run a query.
    pub runs_query: Vec<String>,
    /// Finds the class of the object that a method returns by the method's name.
    pub returned_types: BTreeMap<String, String>,
}

/// Holds what every inspection kind's repository map reads from PHP files.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RepositoryMapRule {
    /// Lists the classes whose children are models.
    pub model_types: Vec<String>,
    /// Lists the attributes of an entity.
    pub entity_attributes: Vec<String>,
    /// Lists the attributes of a property that leads to one row.
    pub one_relation_attributes: Vec<String>,
    /// Lists the attributes of a property that leads to many rows.
    pub many_relation_attributes: Vec<String>,
    /// Lists the attributes of a method that adds conditions to a query of its model.
    pub scope_attributes: Vec<String>,
    /// Lists the methods that declare a relation to one row.
    pub one_relation_methods: Vec<String>,
    /// Lists the methods that declare a relation to many rows.
    pub many_relation_methods: Vec<String>,

    /// Lists the types of a query.
    pub query_types: Vec<String>,
    /// Lists the types of a relation to one row.
    pub one_relation_types: Vec<String>,
    /// Lists the types of a relation to many rows.
    pub many_relation_types: Vec<String>,
    /// Lists the types of many models.
    pub model_collection_types: Vec<String>,
    /// Lists the types of many rows.
    pub collection_types: Vec<String>,

    /// Lists the methods of a query.
    pub query_methods: QueryMethods,
    /// Lists the methods whose closure can change the query that it gets.
    pub query_closure_methods: Vec<String>,
    /// Lists the methods of one row.
    pub row_methods: RowMethods,
    /// Lists the methods of many rows.
    pub rows_methods: RowsMethods,
    /// Lists the types of a repository.
    pub repository_types: Vec<String>,
    /// Lists the methods of a repository.
    pub repository_methods: RepositoryMethods,
    /// Lists the types of an entity manager.
    pub entity_manager_types: Vec<String>,
    /// Lists the methods of an entity manager.
    pub entity_manager_methods: EntityManagerMethods,
    /// Lists the types that start a query for a table with no model.
    pub table_types: Vec<String>,
    /// Lists the methods that start such a query.
    pub table_methods: Vec<String>,

    /// Lists the methods whose closure runs once for each element.
    pub per_element_methods: Vec<String>,
    /// Lists the methods whose closure gets the result so far before each element.
    pub reduce_methods: Vec<String>,
    /// Lists the methods whose closure gets many rows at a time.
    pub batch_methods: Vec<String>,
    /// Lists the functions that call a closure for each element of a list that comes after the closure.
    pub closure_first_functions: Vec<String>,
    /// Lists the functions that call a closure for each element of a list that comes before the closure.
    pub list_first_functions: Vec<String>,
    /// Lists the functions that return elements of their first argument.
    pub kept_list_functions: Vec<String>,
    /// Lists the functions that return one element of their first argument.
    pub item_functions: Vec<String>,

    /// Lists the classes whose children write a row as JSON.
    pub resource_types: Vec<String>,

    /// Finds the project folder that a function returns, by the function's name.
    pub project_folder_functions: BTreeMap<String, String>,
    /// Finds the end of the path that a function returns for the folder of a file, by the function's name.
    pub file_folder_functions: BTreeMap<String, String>,
    /// Lists the functions that return the folder of a WordPress theme.
    pub theme_folder_functions: Vec<String>,
    /// Finds the end of the path that a function returns for the same path, by the function's name.
    pub same_path_functions: BTreeMap<String, String>,
}
