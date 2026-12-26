//! Types the calls of the methods that Rails and the other libraries of Ruby have: on a model, on a query, on rows and on
//! an object of a listed class.

use super::RubyLanguage;
use super::declared_relations::{type_declared_relation, type_relation_dataset, type_relation_keys};
use super::method_calls::MethodCall;
use super::query_calls::{find_scoped_relation, has_block, takes_row_count, type_closure_results, type_query_call};
use super::ruby_declarations::PROPERTY_SIGN;
use super::template_functions::can_call_helpers;
use crate::name_table::FactId;
use crate::ruby_syntax::relation_names::{RelationSize, to_class_name};
use crate::ruby_syntax::ruby_reader::array_values::ARRAY_METHOD;
use crate::type_ref::TypeRef;
use crate::untyped_languages::facts::{EMPTY_LIST, Expression, TypeKind};
use crate::untyped_languages::link_index::LinkIndex;
use crate::untyped_languages::loaded_relations::NO_RELATIONS_LOADED;
use crate::untyped_languages::name_roles::{ClassRoles, MethodResult, MethodRoles};
use crate::untyped_languages::value_types::{ValueKind, ValueType};
use crate::untyped_languages::value_typing::FileTyping;

/// Starts the name of a function that returns a row for the signed-in user, such as `current_account`.
const CURRENT_ROW_START: &str = "current_";

/// Lists the methods of Pundit and Action Policy that return the row or the query that they get. They add a condition
/// for the signed-in user to a query.
const POLICY_METHODS: [&str; 4] = ["authorize", "authorized_scope", "policy_scope", "policy_scope!"];

impl RubyLanguage<'_> {
    /// Types a call of a method that no file of the read declares.
    pub(super) fn type_library_call(&self, file_typing: &mut FileTyping<'_, '_>, method_call: MethodCall) -> ValueType {
        let link_index = file_typing.link_index;
        let object_type = method_call.object_type;
        let method_roles = link_index.find_method_roles(method_call.written_name);

        // read a relation that `belongs_to :customer` declares in the body of a model or of a module of one
        if method_roles.relation_kind != ValueKind::Unknown && file_typing.is_model_object(object_type) {
            return type_declared_relation(file_typing, method_call, method_roles.relation_kind);
        }

        // go on with the query of a relation, as in `album.tracks_dataset`, or with the keys of its rows
        let relation_part = type_relation_dataset(file_typing, method_call);
        if let Some(relation_part) = relation_part.or_else(|| type_relation_keys(file_typing, method_call)) {
            return relation_part;
        }

        // return what the block of `map` returns for each element
        let argument_values = file_typing.file_facts.list_values(method_call.argument_list);
        if method_roles.returns_closure_results && has_block(file_typing.file_facts, argument_values) {
            return type_closure_results(file_typing, argument_values);
        }

        // go on with a query, with rows and with one row
        let class_roles = link_index.class_roles(object_type.class);
        match object_type.kind {
            ValueKind::Pending => ValueType::PENDING,
            ValueKind::Query => type_query_call(file_typing, method_call, object_type, method_roles),
            ValueKind::Rows | ValueKind::List => type_list_call(file_typing, method_call, method_roles),

            // go on with an object that is no list, because Ruby asks each side of `price + fee` for its array too
            _ if link_index.name_table.text(method_call.written_name) == ARRAY_METHOD => object_type,
            ValueKind::ClassName
                if class_roles.has(ClassRoles::MODEL)
                    && starts_query(link_index, method_call.written_name, method_roles) =>
            {
                let model_query = file_typing.to_model_query(object_type.class);
                type_query_call(file_typing, method_call, model_query, method_roles)
            }

            // go on with the query that an unknown method of a model starts, such as the scope of a gem
            ValueKind::CallResult if class_roles.has(ClassRoles::MODEL) && method_roles.belongs_to_queries_alone => {
                let model_query = file_typing.to_model_query(object_type.class);
                type_query_call(file_typing, method_call, model_query, method_roles)
            }
            ValueKind::Row if method_roles.result_on_row == MethodResult::SameValue => object_type,
            ValueKind::Row if class_roles.has(ClassRoles::MODEL) && !is_own_object(file_typing, method_call) => {
                ValueType::UNKNOWN
            }
            _ => self.type_plain_object_call(file_typing, method_call, method_roles),
        }
    }

    /// Types a call on an object that is no row: a listed member, a function of the templates or the signed-in user.
    fn type_plain_object_call(
        &self,
        file_typing: &mut FileTyping<'_, '_>,
        method_call: MethodCall,
        method_roles: MethodRoles,
    ) -> ValueType {
        let link_index = file_typing.link_index;
        let object_type = method_call.object_type;
        if let Some(member_type) = file_typing.find_member_type(object_type, method_call.written_name) {
            return member_type;
        }

        // go on with the rows that a policy lets through
        let method_text = link_index.name_table.text(method_call.written_name);
        let first_argument = file_typing.file_facts.list_values(method_call.argument_list).first();
        if let Some(first_argument) = first_argument.filter(|_| POLICY_METHODS.contains(&method_text)) {
            let argument_type = file_typing.value_type(*first_argument);
            return file_typing.to_started_query(argument_type, method_call.written_name);
        }

        // take the class that a listed method returns
        if let Some(returned_type) = link_index.linked_rules.returned_type(method_call.written_name, false) {
            return ValueType::new(ValueKind::Object, TypeRef::outside(returned_type));
        }

        // type the rows of a table with no model as rows of no known class. a repository of ROM names such a table by a
        // method of its own
        let class_roles = link_index.class_roles(object_type.class);
        let table_query = ValueType::with_rows(ValueKind::Query, TypeRef::NONE, NO_RELATIONS_LOADED);
        let is_own_table = class_roles.has(ClassRoles::REPOSITORY)
            && method_call.argument_list == EMPTY_LIST
            && is_own_object(file_typing, method_call);

        // start or continue a query of such a table
        if is_own_table || class_roles.has(ClassRoles::STARTS_TABLE_QUERY) && method_roles.is_table_method {
            return table_query;
        }
        if class_roles.has(ClassRoles::QUERY) {
            return type_query_call(file_typing, method_call, table_query, method_roles);
        }

        // give a controller its parameters, its cookies and its request. a model can have a column of the same name
        let library_object = link_index.linked_rules.function_returned_type(method_call.written_name);
        if let Some(library_object) =
            library_object.filter(|_| can_call_framework_function(file_typing, method_call, class_roles))
        {
            return link_index.type_object(TypeRef::outside(library_object));
        }

        // look for a function of the templates, and else go on with the class that the chain of calls starts at
        let shared_result = self.type_shared_function(file_typing, method_call);
        shared_result.unwrap_or_else(|| ValueType::new(ValueKind::CallResult, object_type.class))
    }

    /// Types a call of a helper that another module declares, and the user that Devise signs in.
    fn type_shared_function(&self, file_typing: &mut FileTyping<'_, '_>, method_call: MethodCall) -> Option<ValueType> {
        let link_index = file_typing.link_index;
        let calls_helper = match file_typing.file_facts.expression(method_call.object_value) {
            Expression::OwnObject(_) => can_call_helpers(link_index, file_typing.linked_file.path),
            Expression::Call { method_name, .. } => {
                let object_name = link_index.name_table.text(method_name);
                link_index.language_data.helper_objects.contains(&object_name)
            }
            _ => return None,
        };

        // take the one helper of the name
        if calls_helper {
            let project_id = file_typing.linked_file.project_id;
            let helper_functions = self.list_helper_functions(link_index, project_id, method_call.written_name);
            if let [helper_function] = helper_functions[..] {
                file_typing.set_called_function(method_call.call_id, helper_function);
                return Some(link_index.linked_function(helper_function)?.result_type);
            }
        }

        // give a controller and a module of one the signed-in user
        let class_type = method_call.object_type.class;
        let linked_type = link_index.linked_type(class_type.to_project()?)?;

        // ask only in the code that runs for a request
        let is_request_code = calls_helper
            || linked_type.kind == TypeKind::Trait
            || link_index.class_roles(class_type).has(ClassRoles::CONTROLLER);
        is_request_code
            .then(|| self.type_signed_in_user(file_typing, method_call.written_name))
            .flatten()
    }

    /// Types the row of the user that Devise or another library signs in, such as `current_admin` for the model `Admin`.
    pub(super) fn type_signed_in_user(
        &self,
        file_typing: &FileTyping<'_, '_>,
        function_name: FactId,
    ) -> Option<ValueType> {
        let ruby_declarations = self.ruby_declarations.borrow();
        let template_functions = &ruby_declarations.template_functions;
        let Some(user_type_id) = template_functions.find_signed_in_type(function_name) else {
            return type_current_model(file_typing, function_name);
        };

        // give the function an object of the class that signs in
        let user_class = TypeRef::project(file_typing.link_index.main_type(user_type_id));
        Some(file_typing.link_index.type_object(user_class))
    }
}

/// Types the row that a name such as `current_user` stands for: one of the model `User`. Most projects write such a
/// function, and many of them read the row from a place that shows no class.
pub(super) fn type_current_model(file_typing: &FileTyping<'_, '_>, value_name: FactId) -> Option<ValueType> {
    let link_index = file_typing.link_index;
    let value_text = link_index.name_table.text(value_name).trim_start_matches(PROPERTY_SIGN);
    let model_name = to_class_name(value_text.strip_prefix(CURRENT_ROW_START)?, RelationSize::One);

    // find the model that the project declares by the name
    let class_name = link_index.name_table.find(&model_name)?;
    let model_class = link_index
        .find_class(file_typing.linked_file.project_id, class_name)
        .class;

    // return one of its rows
    let is_model = link_index.class_roles(model_class).has(ClassRoles::MODEL);
    is_model.then(|| link_index.type_object(model_class))
}

/// Says whether a class extends or includes one of the types of a library.
pub(super) fn is_library_type(link_index: &LinkIndex<'_>, class_type: TypeRef, type_names: &[&str]) -> bool {
    type_names.iter().any(|type_name| {
        let type_key = link_index.name_table.find(type_name);
        type_key.is_some_and(|type_key| link_index.is_type(class_type, type_key))
    })
}

/// Says whether a call is made on the object around the code.
fn is_own_object(file_typing: &FileTyping<'_, '_>, method_call: MethodCall) -> bool {
    matches!(
        file_typing.file_facts.expression(method_call.object_value),
        Expression::OwnObject(_)
    )
}

/// Says whether a call with no object can call a function that a framework gives the class around the code.
fn can_call_framework_function(
    file_typing: &FileTyping<'_, '_>,
    method_call: MethodCall,
    class_roles: ClassRoles,
) -> bool {
    let object_expression = file_typing.file_facts.expression(method_call.object_value);
    !class_roles.has(ClassRoles::MODEL)
        && matches!(object_expression, Expression::OwnObject(_) | Expression::OwnClass(_))
}

/// Says whether a method of a model's class starts a query: a listed one, or the scope of a file or a text.
fn starts_query(link_index: &LinkIndex<'_>, method_name: FactId, method_roles: MethodRoles) -> bool {
    let is_listed_method = method_roles.result_on_query != MethodResult::Unknown;
    is_listed_method && !method_roles.belongs_to_every_class
        || find_scoped_relation(link_index.name_table.text(method_name)).is_some()
}

/// Types a call on many rows or on a list. The rows of a query that the code loads early also have the methods of a
/// query, which read other rows.
fn type_list_call(file_typing: &FileTyping<'_, '_>, method_call: MethodCall, method_roles: MethodRoles) -> ValueType {
    let rows_type = method_call.object_type;
    let argument_values = file_typing.file_facts.list_values(method_call.argument_list);
    if takes_row_count(file_typing.file_facts, method_roles, argument_values) {
        return rows_type;
    }

    // type a method that the rows or the list have themselves
    let is_list_method = method_roles.result_on_rows != MethodResult::Unknown;
    if is_list_method || rows_type.kind == ValueKind::List || method_roles.result_on_query == MethodResult::Unknown {
        return file_typing.type_rows_call(rows_type, method_roles, method_call.argument_list);
    }

    // start a new query on the class of the rows. one on a batch reads no more than the batch
    let rows_query = ValueType {
        is_limited: rows_type.is_limited,
        ..file_typing.to_model_query(rows_type.class)
    };
    type_query_call(file_typing, method_call, rows_query, method_roles)
}
