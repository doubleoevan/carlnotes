//! Follows the rows that Ruby code gives to a serializer, and what the macros of the serializer read from each row.

use super::library_calls::is_library_type;
use super::passed_arguments::{list_row_arguments, to_row_type};
use crate::name_table::{FactId, NO_FACT};
use crate::ruby_syntax::relation_names::MODULE_SEPARATOR;
use crate::type_ref::TypeRef;
use crate::untyped_languages::facts::{EMPTY_LIST, Expression, ParameterKey};
use crate::untyped_languages::name_roles::ClassRoles;
use crate::untyped_languages::passed_rows::{PassedRow, RowDestination};
use crate::untyped_languages::used_operations::UsedOperation;
use crate::untyped_languages::value_types::{ValueKind, ValueType};
use crate::untyped_languages::value_typing::FileTyping;

/// Names the parent of the serializers that Rails takes for `render json: rentals`. One inside another shows none of its
/// own relations.
const MODEL_SERIALIZER: &str = "ActiveModel::Serializer";

/// Names the module of the serializers that give the row to each method that a macro names.
const ROW_SERIALIZER: &str = "Alba::Resource";

/// Lists the types whose serializers a library finds by the name of a model, each with the ends of the serializers'
/// names.
const NAMED_SERIALIZERS: [(&str, &[&str]); 2] = [
    (MODEL_SERIALIZER, &["Serializer"]),
    (ROW_SERIALIZER, &["Resource", "Serializer"]),
];

/// Lists the modules of the serializers that show only the keys of a relation.
const KEY_SERIALIZERS: [&str; 2] = ["FastJsonapi::ObjectSerializer", "JSONAPI::Serializer"];

/// Names the macro whose key is a column of the row.
const KEY_COLUMN_MACRO: &str = "belongs_to";

/// Lists the macros that show a relation.
const RELATION_MACROS: [&str; 3] = [KEY_COLUMN_MACRO, "has_many", "has_one"];

/// Lists the calls that write a template or rows.
pub(super) const ROW_RENDER_CALLS: [&str; 2] = ["render", "render_to_string"];

/// Names the option of these calls with the rows.
const JSON_OPTION: &str = "json";

/// Holds a call in the body of a class with the class.
struct ClassMacro<'link> {
    /// Marks the class among the types of the file.
    type_index: FactId,
    /// Holds the class.
    own_class: TypeRef,
    /// Names the called macro.
    macro_name: &'link str,
    /// Lists the arguments.
    argument_list: FactId,
}

/// Lists the calls of the members that a serializer's macro shows. They run once for each row.
pub(super) fn list_serialized_members(file_typing: &FileTyping<'_, '_>, call_value: FactId) -> Vec<FactId> {
    let Some(class_macro) = read_class_macro(file_typing, call_value) else {
        return Vec::new();
    };

    // take the calls on an object of the class, which only a macro of a serializer has
    let file_facts = file_typing.file_facts;
    let macro_arguments = file_facts.list_values(class_macro.argument_list).iter().copied();
    let serialized_members = macro_arguments.filter(|macro_argument| match file_facts.expression(*macro_argument) {
        Expression::Call { object_value, .. } => {
            matches!(file_facts.expression(object_value), Expression::OwnObject(_))
        }
        _ => false,
    });

    // leave out a relation that the serializer passes over
    let serialized_members: Vec<FactId> = serialized_members.collect();
    if serialized_members.is_empty() || skips_relation(file_typing, &class_macro) {
        return Vec::new();
    }
    serialized_members
}

/// Returns the row that the block of a serializer's macro gets, as in `field(:title) { |rental| rental.title }`.
pub(super) fn find_block_row(file_typing: &FileTyping<'_, '_>, call_value: FactId) -> Option<ValueType> {
    if file_typing.received_rows.row_types.is_empty() {
        return None;
    }
    file_typing.find_received_row(read_class_macro(file_typing, call_value)?.type_index)
}

/// Lists the rows that a call gives to a serializer, as `RentalBlueprint.render(rentals)` and `render json: rentals` do.
/// The macro `has_many :bikes` gives the rows of the relation to the serializer of a bike.
pub(super) fn list_serializer_rows(file_typing: &FileTyping<'_, '_>, used_operation: &UsedOperation) -> Vec<PassedRow> {
    let operation_fact = used_operation.operation_fact;
    let class_macro =
        read_class_macro(file_typing, operation_fact.expression).filter(|_| operation_fact.function == NO_FACT);
    let mut passed_rows =
        list_rows_for_serializer(file_typing, used_operation, class_macro.as_ref()).unwrap_or_default();

    // give the methods of the class their row too
    if let Some(class_macro) = &class_macro {
        passed_rows.extend(list_method_rows(file_typing, class_macro, operation_fact.expression));
    }
    passed_rows
}

/// Lists the rows that a call gives to another serializer: its first argument with rows, or every member that a macro
/// shows.
fn list_rows_for_serializer(
    file_typing: &FileTyping<'_, '_>,
    used_operation: &UsedOperation,
    class_macro: Option<&ClassMacro<'_>>,
) -> Option<Vec<PassedRow>> {
    if class_macro.is_some_and(|class_macro| keeps_relation(file_typing, class_macro)) {
        return None;
    }
    let mut row_arguments = list_row_arguments(file_typing, used_operation.argument_list);
    if class_macro.is_none() {
        row_arguments.truncate(1);
    }

    // find the serializer by its class or by the name of the model
    let link_index = file_typing.link_index;
    let (row_label, row_type) = row_arguments.first().copied()?;
    let given_class = find_given_class(file_typing, used_operation, class_macro.is_some());
    let serializer_class = match given_class {
        Some(given_class) => given_class,
        None => {
            let writes_json = writes_json_rows(file_typing, used_operation, row_label);
            find_model_serializer(file_typing, used_operation, class_macro, writes_json, row_type.class)?
        }
    };
    let serializer_id = serializer_class.to_project()?;
    let file_id = link_index.linked_type(serializer_id)?.file_id;

    // give it the rows one by one
    let is_inner_serializer =
        class_macro.is_some_and(|class_macro| is_library_type(link_index, class_macro.own_class, &[MODEL_SERIALIZER]));
    let row_destination = match is_inner_serializer {
        true => RowDestination::InnerResource(serializer_id),
        false => RowDestination::Resource(serializer_id),
    };
    let passed_rows = row_arguments.into_iter().map(|(_, value_type)| PassedRow {
        file_id,
        row_destination,
        value_type: to_row_type(value_type),
    });
    Some(passed_rows.collect())
}

/// Lists the rows that a macro gives to the methods of its own serializer. Alba calls each method with the row.
fn list_method_rows(
    file_typing: &FileTyping<'_, '_>,
    class_macro: &ClassMacro<'_>,
    call_value: FactId,
) -> Vec<PassedRow> {
    let link_index = file_typing.link_index;
    let Some(row_type) = file_typing.find_received_row(class_macro.type_index) else {
        return Vec::new();
    };
    if !is_library_type(link_index, class_macro.own_class, &[ROW_SERIALIZER]) {
        return Vec::new();
    }

    // find the methods behind the names
    let serialized_members = list_serialized_members(file_typing, call_value).into_iter();
    let member_methods =
        serialized_members.filter_map(|serialized_member| file_typing.called_function(serialized_member));
    member_methods
        .filter_map(|method_id| {
            Some(PassedRow {
                file_id: link_index.function_file(method_id)?.file_id,
                row_destination: RowDestination::Parameter(method_id, ParameterKey::Index(0)),
                value_type: row_type,
            })
        })
        .collect()
}

/// Reads a call on the class around it.
fn read_class_macro<'link>(file_typing: &FileTyping<'link, '_>, call_value: FactId) -> Option<ClassMacro<'link>> {
    let Expression::Call {
        object_value,
        method_name,
        argument_list,
    } = file_typing.file_facts.expression(call_value)
    else {
        return None;
    };
    let Expression::OwnClass(type_index) = file_typing.file_facts.expression(object_value) else {
        return None;
    };
    Some(ClassMacro {
        type_index,
        own_class: file_typing.value_type(object_value).class,
        macro_name: file_typing.link_index.name_table.text(method_name),
        argument_list,
    })
}

/// Says whether a serializer gives the relation that a macro names to no other serializer: it shows the keys alone, or it
/// does not read the relation at all.
fn keeps_relation(file_typing: &FileTyping<'_, '_>, class_macro: &ClassMacro<'_>) -> bool {
    let shows_keys = is_library_type(file_typing.link_index, class_macro.own_class, &KEY_SERIALIZERS);
    shows_keys && RELATION_MACROS.contains(&class_macro.macro_name) || skips_relation(file_typing, class_macro)
}

/// Says whether a serializer does not read the relation that a macro names: its key is a column of the row, or the
/// serializer stands inside another one.
fn skips_relation(file_typing: &FileTyping<'_, '_>, class_macro: &ClassMacro<'_>) -> bool {
    let (link_index, own_class) = (file_typing.link_index, class_macro.own_class);
    if !RELATION_MACROS.contains(&class_macro.macro_name) {
        return false;
    }
    if class_macro.macro_name == KEY_COLUMN_MACRO && is_library_type(link_index, own_class, &KEY_SERIALIZERS) {
        return true;
    }

    // check whether only another serializer gives it rows
    let row_types = &file_typing.received_rows.row_types;
    let gets_inner_rows = own_class.to_project().is_some_and(|serializer_id| {
        row_types.contains_key(&RowDestination::InnerResource(serializer_id))
            && !row_types.contains_key(&RowDestination::Resource(serializer_id))
    });
    gets_inner_rows && is_library_type(link_index, own_class, &[MODEL_SERIALIZER])
}

/// Finds the serializer that a call names: the class that it is made on, or a class among its arguments.
fn find_given_class(
    file_typing: &FileTyping<'_, '_>,
    used_operation: &UsedOperation,
    is_class_macro: bool,
) -> Option<TypeRef> {
    let link_index = file_typing.link_index;
    let is_serializer = |class_type: &TypeRef| link_index.class_roles(*class_type).has(ClassRoles::RESOURCE);

    // leave out a method that the serializer declares itself, whose code gets the rows by its parameters
    let object_type = used_operation.object_type;
    if !is_class_macro && object_type.kind == ValueKind::ClassName && is_serializer(&object_type.class) {
        let calls_own_method = file_typing
            .called_function(used_operation.operation_fact.expression)
            .is_some();
        return (!calls_own_method).then_some(object_type.class);
    }

    // look for `with: RentalEntity`, `[Types::RentalType]` and `Types::RentalType.connection_type`
    let named_arguments = file_typing
        .list_named_arguments(used_operation.argument_list)
        .into_iter();
    let mut named_classes =
        named_arguments.filter_map(|(_, argument_value)| find_argument_class(file_typing, argument_value));
    named_classes.find(is_serializer)
}

/// Finds the class that an argument names, also as a text, as the item of a list and as the object of a call.
fn find_argument_class(file_typing: &FileTyping<'_, '_>, argument_value: FactId) -> Option<TypeRef> {
    let file_facts = file_typing.file_facts;
    let class_value = match file_facts.expression(argument_value) {
        Expression::Array(item_list) => *file_facts.list_values(item_list).get(1)?,
        Expression::Text(class_name) => return find_named_class(file_typing, class_name),
        Expression::Call {
            object_value,
            argument_list: EMPTY_LIST,
            ..
        } => object_value,
        _ => argument_value,
    };
    let class_type = file_typing.value_type(class_value);
    (class_type.kind == ValueKind::ClassName).then_some(class_type.class)
}

/// Finds the class of a text such as `Entities::Bike`.
fn find_named_class(file_typing: &FileTyping<'_, '_>, class_name: FactId) -> Option<TypeRef> {
    let link_index = file_typing.link_index;
    let class_text = link_index.name_table.text(class_name);
    let is_class_name = class_text.starts_with(|first_letter: char| first_letter.is_ascii_uppercase());

    // look the name up in the project of the file
    let project_id = file_typing.linked_file.project_id;
    is_class_name.then(|| link_index.find_class(project_id, class_name).class)
}

/// Says whether a call writes the rows of an argument as JSON, as `render json: rentals` does.
fn writes_json_rows(file_typing: &FileTyping<'_, '_>, used_operation: &UsedOperation, row_label: ParameterKey) -> bool {
    let name_table = &file_typing.link_index.name_table;
    let has_json_label =
        matches!(row_label, ParameterKey::Label(row_label) if name_table.text(row_label) == JSON_OPTION);
    has_json_label && ROW_RENDER_CALLS.contains(&name_table.text(used_operation.operation_name))
}

/// Finds the serializer that a library takes for the rows of a model if the code names none: the one of
/// `render json: rentals`, or the one of a relation that a serializer shows.
fn find_model_serializer(
    file_typing: &FileTyping<'_, '_>,
    used_operation: &UsedOperation,
    class_macro: Option<&ClassMacro<'_>>,
    writes_json: bool,
    model_class: TypeRef,
) -> Option<TypeRef> {
    let link_index = file_typing.link_index;

    // take the library of the serializer around the macro, or the one that Rails asks
    let outer_class = match class_macro {
        Some(class_macro) => class_macro.own_class,
        None => {
            let outer_type = file_typing.find_outer_type(used_operation.operation_fact.function);
            TypeRef::project(file_typing.linked_file.first_type_id.checked_add(outer_type)?)
        }
    };
    let mut named_serializers = NAMED_SERIALIZERS.into_iter();
    let (library_type, serializer_name_ends) = named_serializers.find(|(library_type, _)| match class_macro {
        Some(_) => is_library_type(link_index, outer_class, &[library_type]),
        None => writes_json,
    })?;

    // list the names that the library looks for
    let to_type_name = |class_type: TypeRef| {
        let linked_type = link_index.linked_type(class_type.to_project()?)?;
        Some(link_index.name_table.text(linked_type.name))
    };

    // take the first one that a serializer of the library has
    let serializer_names = list_serializer_names(
        to_type_name(outer_class)?,
        to_type_name(model_class)?,
        serializer_name_ends,
    );
    let mut serializer_classes = serializer_names.iter().filter_map(|serializer_name| {
        let serializer_name = link_index.name_table.find(serializer_name)?;
        let class_link = link_index.find_class(file_typing.linked_file.project_id, serializer_name);
        Some(class_link.class)
    });
    serializer_classes.find(|serializer_class| is_library_type(link_index, *serializer_class, &[library_type]))
}

/// Lists the names under which a library looks for the serializer of a model: in the class around the code, in the
/// module of that class, in the module of the model and at the top level.
fn list_serializer_names(outer_name: &str, model_name: &str, serializer_name_ends: &[&str]) -> Vec<String> {
    let to_module = |type_name: &str| match type_name.rfind(MODULE_SEPARATOR) {
        Some(module_end) => type_name[..module_end + MODULE_SEPARATOR.len()].to_owned(),
        None => String::new(),
    };
    let module_names = [
        format!("{outer_name}{MODULE_SEPARATOR}"),
        to_module(outer_name),
        to_module(model_name),
        String::new(),
    ];

    // add each end to the model's own name
    let own_name = model_name.rsplit(MODULE_SEPARATOR).next().unwrap_or_default();
    let mut serializer_names = Vec::new();
    for module_name in &module_names {
        let to_serializer_name = |serializer_name_end: &&str| format!("{module_name}{own_name}{serializer_name_end}");
        serializer_names.extend(serializer_name_ends.iter().map(to_serializer_name));
    }
    serializer_names
}
