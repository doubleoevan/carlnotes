//! Lists the rows that a PHP file passes to templates and to API resources.

use crate::name_table::FactId;
use crate::php_syntax::declared_names::FileId;
use crate::php_syntax::name_roles::ClassRoles;
use crate::php_syntax::rendered_templates::RenderedTemplate;
use crate::php_syntax::used_operations::{OperationKind, UsedOperation};
use crate::php_syntax::value_types::{ValueKind, ValueType};
use crate::php_syntax::value_typing::FileTyping;
use crate::php_syntax::written_names::is_method_name;
use crate::type_ref::TypeRef;

/// Names the parameter that takes the row of an API resource, and the property that holds the row.
pub const ROW_PROPERTY: &str = "resource";

/// Names the parameter that takes the class of an API resource.
const CLASS_PARAMETER: &str = "resourceClass";

/// Names the methods that create an API resource for each row of a list and for one row.
const RESOURCE_METHODS: [(&str, ValueKind); 2] = [("collection", ValueKind::Rows), ("make", ValueKind::Row)];

/// Names the methods of rows and of one row that find an API resource for them.
const ROW_METHODS: [(&str, ValueKind); 2] = [
    ("toResourceCollection", ValueKind::Rows),
    ("toResource", ValueKind::Row),
];

/// Holds the part of a model's namespace that Laravel replaces to find the model's API resource.
const MODEL_NAMESPACE: &str = r"\Models\";

/// Holds the part of an API resource's namespace that takes the place of `\Models\`.
const RESOURCE_NAMESPACE: &str = r"\Http\Resources\";

/// Lists the ends of an API resource's name after the name of its model.
const RESOURCE_ENDINGS: [&str; 2] = ["Resource", ""];

/// Names what gets rows in a file.
#[derive(Clone, Copy, Debug, Eq, Hash, PartialEq)]
pub enum RowDestination {
    /// Holds the name of a template's variable.
    Variable(FactId),
    /// Holds the type of an API resource.
    Resource(u32),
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

/// Lists the rows that a file passes to other files.
pub fn list_passed_rows(
    file_typing: &FileTyping<'_, '_>,
    used_operations: &[UsedOperation],
    rendered_templates: &[RenderedTemplate<'_>],
) -> Vec<PassedRow> {
    let template_rows = rendered_templates
        .iter()
        .flat_map(|rendered_template| list_template_rows(file_typing, rendered_template));
    let resource_rows = used_operations
        .iter()
        .filter_map(|used_operation| find_resource_row(file_typing, used_operation));

    // leave out each value with no class of the read, because no relation is known for it
    let passed_rows = template_rows.chain(resource_rows);
    passed_rows
        .filter(|passed_row| passed_row.value_type.class.to_project().is_some())
        .collect()
}

/// Lists the values that a template gets. The template itself runs once, so an element of a list counts as one row.
fn list_template_rows(
    file_typing: &FileTyping<'_, '_>,
    rendered_template: &RenderedTemplate<'_>,
) -> impl Iterator<Item = PassedRow> {
    let file_id = file_typing.link_index.find_file(rendered_template.path);
    let template_variables = rendered_template.variables.iter();
    template_variables.filter_map(move |(variable_name, variable_value)| {
        Some(PassedRow {
            file_id: file_id?,
            row_destination: RowDestination::Variable(*variable_name),
            value_type: ValueType {
                is_item: false,
                is_lazy: false,
                ..file_typing.value_type(*variable_value)
            },
        })
    })
}

/// Finds the row that a call or a creation passes to an API resource. The rows of a list go to the resource one by one.
fn find_resource_row(file_typing: &FileTyping<'_, '_>, used_operation: &UsedOperation) -> Option<PassedRow> {
    let link_index = file_typing.link_index;
    let is_api_resource = |class_type: TypeRef| link_index.class_roles(class_type).has(ClassRoles::RESOURCE);

    // read how many rows the method takes
    let method_text = link_index.name_table.text(used_operation.operation_name);
    let find_row_kind = |row_methods: [(&str, ValueKind); 2]| {
        let named_method = row_methods
            .into_iter()
            .find(|(method_name, _)| is_method_name(method_text, &[method_name]));
        named_method.map(|(_, row_kind)| row_kind)
    };

    // read the first argument, which holds the rows or the class of the resource
    let is_first_label = |argument_label: &str| [ROW_PROPERTY, CLASS_PARAMETER].contains(&argument_label);
    let mut row_arguments = file_typing.list_arguments(used_operation.argument_list, is_first_label, 0);
    let mut read_argument_type = || {
        let first_argument = row_arguments.next();
        first_argument.map_or(ValueType::UNKNOWN, |argument_value| {
            file_typing.value_type(argument_value)
        })
    };

    // tell `new OrderResource($order)`, `OrderResource::collection($orders)` and `$order->toResource()` apart
    let object_type = used_operation.object_type;
    let (resource_class, row_kind, row_type) = match (used_operation.operation_kind, object_type.kind) {
        (OperationKind::Creation, _) if is_api_resource(object_type.class) => {
            (object_type.class, ValueKind::Row, read_argument_type())
        }
        (OperationKind::Method, ValueKind::ClassName) if is_api_resource(object_type.class) => (
            object_type.class,
            find_row_kind(RESOURCE_METHODS)?,
            read_argument_type(),
        ),

        // find the resource of a row by its model if no argument names one
        (OperationKind::Method, ValueKind::Row | ValueKind::Rows) => {
            let row_kind = find_row_kind(ROW_METHODS)?;
            let argument_type = read_argument_type();
            let named_resource = (argument_type.kind == ValueKind::ClassName).then_some(argument_type.class);
            let resource_class = named_resource.or_else(|| find_model_resource(file_typing, object_type.class))?;
            (resource_class, row_kind, object_type)
        }
        _ => return None,
    };
    if row_type.kind != row_kind || !is_api_resource(resource_class) {
        return None;
    }

    // give the resource each row of a list
    let resource_id = resource_class.to_project()?;
    let is_list = row_kind == ValueKind::Rows;
    Some(PassedRow {
        file_id: link_index.linked_type(resource_id)?.file_id,
        row_destination: RowDestination::Resource(resource_id),
        value_type: ValueType {
            is_lazy: false,
            ..if is_list {
                row_type.to_item()
            } else {
                row_type
            }
        },
    })
}

/// Finds the API resource that Laravel takes for a model with no named one: `App\Http\Resources\OrderResource` or
/// `App\Http\Resources\Order` for `App\Models\Order`.
fn find_model_resource(file_typing: &FileTyping<'_, '_>, model_class: TypeRef) -> Option<TypeRef> {
    let link_index = file_typing.link_index;
    let model_type = link_index.linked_type(model_class.to_project()?)?;
    let model_name = link_index.name_table.text(model_type.name);
    let (root_namespace, inner_name) = model_name.split_once(MODEL_NAMESPACE)?;

    // take the first of the two names that a class of the read has
    RESOURCE_ENDINGS.iter().find_map(|name_ending| {
        let resource_text = format!("{root_namespace}{RESOURCE_NAMESPACE}{inner_name}{name_ending}");
        let resource_name = link_index.name_table.find(&resource_text)?;
        let class_link = link_index.find_class(file_typing.linked_file.project_id, resource_name);
        Some(class_link.class).filter(|resource_class| resource_class.to_project().is_some())
    })
}
