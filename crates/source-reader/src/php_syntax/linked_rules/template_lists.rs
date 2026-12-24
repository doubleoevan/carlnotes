//! Holds the calls that render a template with the index of each name in lower case.

use super::{to_name_set, to_operation_list};
use crate::linked_checks::{NameSet, OperationList};
use crate::name_table::NameTable;
use crate::php_syntax::rule_files::TemplateRule;

/// Holds calls that take the name and the data of a template at the same indexes.
#[derive(Debug)]
pub struct TemplateCall {
    /// Lists the methods and the constructions.
    pub operations: OperationList,
    /// Lists the functions.
    pub functions: NameSet,
    /// Lists the labels that name a template.
    pub name_labels: Vec<String>,
    /// Counts the arguments before a template's name with no label.
    pub name_argument_index: usize,
    /// Lists the labels of the template's data.
    pub data_labels: Vec<String>,
    /// Counts the arguments before the template's data with no label.
    pub data_argument_index: usize,
}

/// Holds the calls that render a template and where a project keeps its templates.
#[derive(Debug)]
pub struct TemplateLists {
    /// Lists the calls by the indexes of their arguments.
    pub template_calls: Vec<TemplateCall>,
    /// Lists the name of every method and every function above to rule out most operations with one lookup.
    pub call_names: NameSet,
    /// Lists the methods that pass more data to the template of an earlier call.
    pub data_methods: NameSet,
    /// Lists the folders of a project that hold its templates.
    pub template_folders: Vec<String>,
    /// Lists the endings that a template's name can leave out.
    pub template_endings: Vec<String>,
}

impl TemplateLists {
    /// Gives every name of the lists its index.
    pub(super) fn new(template_rule: &TemplateRule, name_table: &mut NameTable) -> Self {
        let mut call_names = NameSet::default();
        let template_calls = template_rule.template_calls.iter().map(|call_rule| {
            let template_functions = to_name_set(name_table, &call_rule.functions);
            call_names.extend(&template_functions);
            for type_operation in &call_rule.operations {
                call_names.extend(to_name_set(name_table, &type_operation.operations));
            }

            // keep where the arguments stand
            TemplateCall {
                operations: to_operation_list(name_table, &call_rule.operations),
                functions: template_functions,
                name_labels: call_rule.name_labels.clone(),
                name_argument_index: call_rule.name_argument_index,
                data_labels: call_rule.data_labels.clone(),
                data_argument_index: call_rule.data_argument_index,
            }
        });
        let template_calls = template_calls.collect();

        // keep the later calls and the project's folders
        Self {
            template_calls,
            call_names,
            data_methods: to_name_set(name_table, &template_rule.template_data_methods),
            template_folders: template_rule.template_folders.clone(),
            template_endings: template_rule.template_endings.clone(),
        }
    }
}
