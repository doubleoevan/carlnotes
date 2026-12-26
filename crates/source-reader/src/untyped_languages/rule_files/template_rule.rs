//! Holds the rule file of the templates as its lists of names.

use serde::Deserialize;

use crate::linked_checks::TypeOperations;

/// Lists calls that render a template, with the index or the labels of the arguments for the template's name and data.
#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields, default)]
pub struct TemplateCallRule {
    /// Lists the methods and the constructions.
    pub operations: Vec<TypeOperations>,
    /// Lists the functions.
    #[serde(default)]
    pub functions: Vec<String>,
    /// Lists the labels that name a template.
    pub name_labels: Vec<String>,
    /// Counts the arguments before a template's name with no label.
    pub name_argument_index: usize,
    /// Lists the labels of the template's data.
    pub data_labels: Vec<String>,
    /// Counts the arguments before the template's data with no label.
    pub data_argument_index: usize,
}

/// Names the calls that render a template and the places where a project keeps its templates.
#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields, default)]
pub struct TemplateRule {
    /// Lists the calls that render a template.
    pub template_calls: Vec<TemplateCallRule>,
    /// Lists the methods that pass more data to the template of an earlier call.
    pub template_data_methods: Vec<String>,
    /// Lists the attributes that name the template of a method.
    pub template_attributes: Vec<String>,
    /// Lists the folders of a project that hold its templates.
    pub template_folders: Vec<String>,
    /// Lists the endings that a template's name can leave out.
    pub template_endings: Vec<String>,
}
