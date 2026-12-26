//! Types what the call of a method in a PHP file returns and keeps the function of the read that the call reaches.

use crate::name_table::FactId;
use crate::php_syntax::php_language::PhpLanguage;
use crate::untyped_languages::facts::Expression;
use crate::untyped_languages::name_roles::ClassRoles;
use crate::untyped_languages::value_types::{ValueKind, ValueType};
use crate::untyped_languages::value_typing::{FileTyping, to_result_type};

impl PhpLanguage<'_> {
    /// Types a call of a method and keeps the function that it reaches.
    pub(super) fn type_method_call(
        &self,
        file_typing: &mut FileTyping<'_, '_>,
        call_id: FactId,
        object_value: FactId,
        written_name: FactId,
        argument_list: FactId,
    ) -> ValueType {
        if let Some(loaded_rows) = self.type_loaded_relation(file_typing, object_value, written_name, argument_list) {
            return loaded_rows;
        }
        let object_type = file_typing.find_member_owner(object_value, written_name);
        let method_name = file_typing.link_index.name_key(written_name);

        // look for the method in the read before the library's own ones
        let own_result = object_type.class.to_project().and_then(|type_id| {
            self.type_own_call(file_typing, call_id, object_value, object_type, type_id, method_name)
        });
        own_result.unwrap_or_else(|| {
            self.type_library_call(file_typing, object_value, object_type, written_name, argument_list)
        })
    }

    /// Types a call of a method that the read declares.
    fn type_own_call(
        &self,
        file_typing: &mut FileTyping<'_, '_>,
        call_id: FactId,
        object_value: FactId,
        object_type: ValueType,
        type_id: u32,
        method_name: FactId,
    ) -> Option<ValueType> {
        // look for a local scope, which a query of a model, the model's class and an object of it call by its short
        // name
        if let Some(scope_method) = self.find_scope(file_typing.link_index, type_id, method_name) {
            let query_type = match object_type.kind {
                ValueKind::Row => file_typing.to_model_query(object_type.class),
                _ => file_typing.to_started_query(object_type, method_name),
            };
            if query_type.is_query() {
                file_typing.set_called_function(call_id, scope_method);
                return Some(file_typing.type_scoped_query(query_type, scope_method));
            }
        }

        // leave out a query and a list, which have the methods of their library alone
        if !matches!(
            object_type.kind,
            ValueKind::Object | ValueKind::ClassName | ValueKind::Row
        ) {
            return None;
        }

        // start at what the class extends for `parent::`
        let is_parent_call = matches!(
            file_typing.file_facts.expression(object_value),
            Expression::ParentClass(_)
        );
        let own_method = if is_parent_call {
            file_typing.link_index.find_inherited_method(type_id, method_name)
        } else {
            file_typing.link_index.find_method(type_id, method_name)
        };

        // keep the method, and take the related rows for the getter of an entity's relation
        if let Some(own_method) = own_method {
            file_typing.set_called_function(call_id, own_method);
            let is_getter = self
                .find_entity_relation(file_typing.link_index, type_id, method_name)
                .is_some();
            let related_rows = is_getter
                .then(|| self.type_relation(file_typing, object_type, type_id, method_name))
                .flatten();

            // take the declared result of any other method
            let result_type = file_typing.link_index.linked_function(own_method)?.result_type;
            let own_result =
                related_rows.unwrap_or_else(|| to_result_type(result_type, object_type, file_typing.link_index));

            // look the method up among the listed ones if its declaration tells no result. a library that the
            // repository holds itself can declare it so
            return match own_result.kind {
                ValueKind::Unknown => file_typing
                    .find_member_type(object_type, method_name)
                    .or(Some(own_result)),
                _ => Some(own_result),
            };
        }

        // leave out every other class but a facade
        let class_roles = file_typing.link_index.class_roles(object_type.class);
        if !class_roles.has(ClassRoles::FACADE) {
            return None;
        }

        // follow a facade to the class behind it, which gets the call
        let facade_class = self.find_facade_class(file_typing.link_index, type_id);
        let class_id = facade_class.to_project()?;
        let facade_method = file_typing.link_index.find_method(class_id, method_name)?;

        // keep the method and return its result
        file_typing.set_called_function(call_id, facade_method);
        let result_type = file_typing.link_index.linked_function(facade_method)?.result_type;
        let class_type = file_typing.link_index.type_object(facade_class);
        Some(to_result_type(result_type, class_type, file_typing.link_index))
    }
}
