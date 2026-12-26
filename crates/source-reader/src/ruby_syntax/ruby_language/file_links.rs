//! Lists the other selected files that a Ruby file needs: the files of its constants, the ones that it requires, the
//! controllers of its routes and the templates that it renders. Lists the queries that it leaves to other code too.

use std::collections::HashSet;

use super::RubyLanguage;
use crate::name_table::FactId;
use crate::repository_map::file_imports::MISSING_TYPE_REASON;
use crate::untyped_languages::facts::Expression;
use crate::untyped_languages::file_links::FileLinks;
use crate::untyped_languages::name_roles::ClassRoles;
use crate::untyped_languages::used_operations::UsedOperation;
use crate::untyped_languages::value_typing::FileTyping;

/// Limits the missing constants that one file reports.
const MAXIMUM_MISSING_NAMES: usize = 256;

impl RubyLanguage<'_> {
    /// Adds the files of the constants, the required files, the routes and the rendered templates.
    pub(super) fn add_ruby_links<'link>(
        &self,
        file_typing: &FileTyping<'link, '_>,
        used_operations: &[UsedOperation],
        file_links: &mut FileLinks<'link>,
    ) {
        add_constant_links(file_typing, file_links);
        self.add_required_files(file_typing, used_operations, file_links);
        self.add_routes(file_typing, used_operations, file_links);
        add_unread_queries(file_typing, used_operations, file_links);
        file_links.rendered_templates = self.find_rendered_templates(file_typing, used_operations);
    }
}

/// Adds the line of each query that the code leaves to a template or to its caller, which runs it by reading the rows.
/// Leaves out a relation with no condition of its own, and a model, whose scopes only name the conditions of a query.
fn add_unread_queries(
    file_typing: &FileTyping<'_, '_>,
    used_operations: &[UsedOperation],
    file_links: &mut FileLinks<'_>,
) {
    let holds_query = |used_operation: &&UsedOperation| {
        let value_type = file_typing.value_type(used_operation.operation_fact.expression);
        let adds_condition = used_operation.object_type.is_query() || !value_type.is_relation;
        let outer_roles = file_typing.find_outer_roles(used_operation.operation_fact.function);
        value_type.is_query() && adds_condition && !outer_roles.has(ClassRoles::MODEL)
    };

    // go on only for a file with such a query
    let query_operations: Vec<&UsedOperation> = used_operations.iter().filter(holds_query).collect();
    if query_operations.is_empty() {
        return;
    }

    // leave out a query that a later call of the file goes on with
    let read_values: HashSet<FactId> = used_operations
        .iter()
        .map(|used_operation| used_operation.object_value)
        .collect();

    // add the line of each other one
    let unread_queries = query_operations
        .into_iter()
        .map(|used_operation| used_operation.operation_fact)
        .filter(|operation_fact| !read_values.contains(&operation_fact.expression));
    let query_lines = unread_queries.map(|operation_fact| operation_fact.line);
    file_links.query_lines.extend(query_lines);
}

/// Adds the files of each constant of a file, and the constants that the project has to hold and does not.
fn add_constant_links<'link>(file_typing: &FileTyping<'link, '_>, file_links: &mut FileLinks<'link>) {
    let (link_index, file_facts) = (file_typing.link_index, file_typing.file_facts);
    let project_id = file_typing.linked_file.project_id;
    let operation_facts = file_facts.operations.iter();
    let written_values: HashSet<FactId> = operation_facts
        .map(|operation_fact| operation_fact.expression)
        .collect();

    // read each constant from the place of its code
    for (expression_id, value_expression) in (0..).zip(&file_facts.expressions) {
        let Expression::ConstantName {
            constant_name,
            namespace_name,
        } = *value_expression
        else {
            continue;
        };

        // add the files of the constant
        let class_link = link_index.find_scoped_class(project_id, constant_name, namespace_name);
        file_links.referenced_paths.extend(class_link.paths.iter().copied());

        // leave out a class that only the name of a relation leads to
        let is_reported_name = class_link.is_missing && written_values.contains(&expression_id);
        if is_reported_name && file_links.unresolved_names.len() < MAXIMUM_MISSING_NAMES {
            let missing_name = format!("{}{MISSING_TYPE_REASON}", link_index.name_table.text(constant_name));
            file_links.unresolved_names.insert(missing_name);
        }
    }
}
