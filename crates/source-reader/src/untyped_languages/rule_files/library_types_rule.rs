//! Holds the rule file of the objects that libraries and frameworks give as its lists of names.

use std::collections::BTreeMap;

use serde::Deserialize;

/// Names the objects that the members of a library's class give.
#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields, default)]
pub struct MemberTypesRule {
    /// Lists the full names of the classes with the members.
    pub types: Vec<String>,
    /// Finds the class of an object by the property that holds it or by the method that returns it. A list of such
    /// objects has `[]` after the class.
    pub members: BTreeMap<String, String>,
}

/// Names the class of the object that code gets from a library or a framework.
#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields, default)]
pub struct LibraryTypesRule {
    /// Finds the class of the object that a method returns by the method's name, no matter which object has the method.
    pub returned_types: BTreeMap<String, String>,
    /// Finds the class of the object that a function of a framework returns by the function's name.
    pub function_returned_types: BTreeMap<String, String>,
    /// Finds the class of the object that a property holds by the property's name, if nothing else types it.
    pub property_types: BTreeMap<String, String>,
    /// Lists the objects that the members of a library's classes give.
    pub member_types: Vec<MemberTypesRule>,
    /// Finds the class that a framework registers with a global name, for the classes of its plugins to extend.
    pub registered_parents: BTreeMap<String, String>,
    /// Lists the types that keep each loaded model in a property with the model's name.
    pub model_loading_types: Vec<String>,
    /// Lists the types whose children read the rows of one table and have its name, with or without `Table` after it.
    pub table_class_types: Vec<String>,

    /// Lists the functions that return an object of the class that they get.
    pub container_functions: Vec<String>,
    /// Lists the methods that return an object of the class that they get.
    pub container_methods: Vec<String>,
    /// Lists the classes whose children are facades.
    pub facade_types: Vec<String>,
    /// Holds the namespace of a framework's own facades.
    pub facade_namespace: String,
    /// Lists the framework's own facades, which also have a global name.
    pub facade_names: Vec<String>,
    /// Lists the types and the functions whose result knows the signed-in user.
    pub signed_in_user_types: Vec<String>,
    /// Lists the methods that return the signed-in user.
    pub signed_in_user_methods: Vec<String>,
    /// Lists the classes that a signed-in user can have. The first one that the project declares counts.
    pub user_types: Vec<String>,
}
