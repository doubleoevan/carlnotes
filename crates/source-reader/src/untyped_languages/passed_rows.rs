//! Lists the rows that a file passes to templates, to serializers and to methods of other files.

use std::collections::HashMap;
use std::sync::Arc;

use crate::name_table::FactId;
use crate::untyped_languages::declared_names::FileId;
use crate::untyped_languages::facts::ParameterKey;
use crate::untyped_languages::file_links::RenderedTemplate;
use crate::untyped_languages::loaded_relations::RELATIONS_KNOWN_TO_CALLERS;
use crate::untyped_languages::used_operations::UsedOperation;
use crate::untyped_languages::value_types::ValueType;
use crate::untyped_languages::value_typing::FileTyping;

/// Names what gets rows in a file.
#[derive(Clone, Copy, Debug, Eq, Hash, PartialEq)]
pub enum RowDestination {
    /// Holds the name of a template's variable.
    Variable(FactId),
    /// Holds the type of a serializer.
    Resource(u32),
    /// Holds the type of a serializer that gets the rows from another serializer and shows none of its own relations.
    InnerResource(u32),
    /// Holds a function by its index among the functions of the read, and one of its parameters.
    Parameter(u32, ParameterKey),
}

/// Holds one row or many rows that a file passes to another one.
#[derive(Clone, Copy, Debug, Eq, Hash, PartialEq)]
pub struct PassedRow {
    /// Marks the file that gets the rows.
    pub file_id: FileId,
    /// Names what gets the rows in the file.
    pub row_destination: RowDestination,
    /// Holds the type of the rows.
    pub value_type: ValueType,
}

/// Holds a row with the function that passes it.
#[derive(Clone, Copy, Debug)]
pub struct SentRow {
    /// Holds the row.
    pub passed_row: PassedRow,
    /// Marks the function by its index in the file, or none for code outside every function.
    pub sending_function: FactId,
}

/// Holds the rows that a file gets for one check.
#[derive(Debug, Default)]
pub struct ReceivedRows {
    /// Finds the type of the rows by what gets them.
    pub row_types: HashMap<RowDestination, ValueType>,
    /// Names the function that passes them if the candidates of the language name it.
    pub sender_name: Option<Arc<str>>,
    /// Says whether the check comes after the ones with rows. A documented parameter with no rows takes the relations
    /// of its declaration then.
    pub is_last_check: bool,
}

/// Lists the rows that a file passes to other files.
pub fn list_sent_rows(
    file_typing: &FileTyping<'_, '_>,
    used_operations: &[UsedOperation],
    rendered_templates: &[RenderedTemplate<'_>],
) -> Vec<SentRow> {
    let template_rows = rendered_templates
        .iter()
        .flat_map(|rendered_template| list_template_rows(file_typing, rendered_template));

    // list the rows of the arguments
    let argument_rows = used_operations.iter().flat_map(|used_operation| {
        let passed_rows = file_typing
            .link_index
            .linked_language
            .list_argument_rows(file_typing, used_operation);
        passed_rows.into_iter().map(|passed_row| SentRow {
            passed_row,
            sending_function: used_operation.operation_fact.function,
        })
    });

    // leave out each value with no class of the read, because no relation is known for it, and each documented
    // parameter whose own rows can still come
    let sent_rows = template_rows.chain(argument_rows);
    let mut sent_rows: Vec<SentRow> = sent_rows
        .filter(|sent_row| {
            let value_type = sent_row.passed_row.value_type;
            value_type.class.to_project().is_some() && value_type.relation_set_id != RELATIONS_KNOWN_TO_CALLERS
        })
        .collect();

    // count a row that goes on like one of the file itself
    for sent_row in &mut sent_rows {
        sent_row.passed_row.value_type.has_received_rows = false;
    }
    sent_rows
}

/// Lists the values that a template gets.
fn list_template_rows(
    file_typing: &FileTyping<'_, '_>,
    rendered_template: &RenderedTemplate<'_>,
) -> impl Iterator<Item = SentRow> {
    let file_id = file_typing.link_index.find_file(rendered_template.path);
    let sending_function = rendered_template.rendering_function;
    let template_variables = rendered_template.variables.iter();
    template_variables.filter_map(move |(variable_name, value_type)| {
        Some(SentRow {
            passed_row: PassedRow {
                file_id: file_id?,
                row_destination: RowDestination::Variable(*variable_name),
                value_type: *value_type,
            },
            sending_function,
        })
    })
}
