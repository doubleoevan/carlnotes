//! Types what the call of a method in a Ruby file returns and keeps the method of the read that the call reaches. Ruby
//! reads a relation and an attribute of an object by a call too.

use super::RubyLanguage;
use super::library_calls::is_library_type;
use super::query_calls::{to_unread_query, type_relation};
use crate::name_table::FactId;
use crate::ruby_syntax::ruby_reader::assignments::to_setting_name;
use crate::type_ref::TypeRef;
use crate::untyped_languages::facts::Expression;
use crate::untyped_languages::link_index::LinkIndex;
use crate::untyped_languages::linked_language::LinkedLanguage;
use crate::untyped_languages::name_roles::ClassRoles;
use crate::untyped_languages::value_types::{ValueKind, ValueType};
use crate::untyped_languages::value_typing::{FileTyping, to_result_type};

/// Lists the classes that every mailer extends.
const MAILER_TYPES: [&str; 2] = ["ActionMailer::Base", "ApplicationMailer"];

/// Names the method that gives a mailer the values for its mails and returns the mailer again.
const MAIL_VALUES_METHOD: &str = "with";

/// Names the methods of Active Job and Sidekiq that run a job at once in the process of the caller.
const JOB_RUN_METHODS: [&str; 3] = ["perform_now", "perform_inline", "perform_sync"];

/// Names the method that holds the work of a job.
const JOB_METHOD: &str = "perform";

/// Holds one call of a method.
#[derive(Clone, Copy, Debug)]
pub(super) struct MethodCall {
    /// Marks the call.
    pub call_id: FactId,
    /// Marks the value that the call is made on.
    pub object_value: FactId,
    /// Holds the type of that value.
    pub object_type: ValueType,
    /// Names the method as the code writes it.
    pub written_name: FactId,
    /// Lists the arguments.
    pub argument_list: FactId,
}

impl RubyLanguage<'_> {
    /// Types a call of a method and keeps the method that it reaches.
    pub(super) fn type_method_call(
        &self,
        file_typing: &mut FileTyping<'_, '_>,
        call_id: FactId,
        object_value: FactId,
        written_name: FactId,
        argument_list: FactId,
    ) -> ValueType {
        // return the row that a serializer holds
        if let Some(row_type) = file_typing.find_wrapped_row(object_value, written_name) {
            return row_type;
        }
        let method_call = MethodCall {
            call_id,
            object_value,
            object_type: file_typing.find_member_owner(object_value, written_name),
            written_name,
            argument_list,
        };

        // look for the method in the read before the library's own ones
        let type_id = method_call.object_type.class.to_project();
        let own_result = type_id.and_then(|type_id| self.type_own_call(file_typing, method_call, type_id));
        own_result.unwrap_or_else(|| self.type_library_call(file_typing, method_call))
    }

    /// Types a call of a method that the read declares.
    fn type_own_call(
        &self,
        file_typing: &mut FileTyping<'_, '_>,
        method_call: MethodCall,
        type_id: u32,
    ) -> Option<ValueType> {
        let object_type = method_call.object_type;
        let is_parent_call = matches!(
            file_typing.file_facts.expression(method_call.object_value),
            Expression::ParentClass(_)
        );

        // search above the type for `super`
        if is_parent_call {
            let parent_method = find_parent_method(file_typing.link_index, type_id, method_call.written_name)?;
            return self.type_reached_method(file_typing, method_call, parent_method);
        }
        match object_type.kind {
            ValueKind::ClassName | ValueKind::Query | ValueKind::Rows => {
                self.type_class_call(file_typing, method_call, type_id)
            }
            ValueKind::Object | ValueKind::Row => self.type_object_call(file_typing, method_call, type_id),
            _ => None,
        }
    }

    /// Types a call of a class method. A query and the rows of a relation pass such a call on to their model.
    fn type_class_call(
        &self,
        file_typing: &mut FileTyping<'_, '_>,
        method_call: MethodCall,
        type_id: u32,
    ) -> Option<ValueType> {
        let link_index = file_typing.link_index;
        let object_type = method_call.object_type;
        let Some(class_method) = self.find_class_method(link_index, type_id, method_call.written_name) else {
            // go on with the work of the job that the class starts
            if let Some(job_method) = find_job_method(link_index, type_id, method_call.written_name) {
                return self.type_reached_method(file_typing, method_call, job_method);
            }

            // go on with the object behind the class of a mailer or of the current request
            let class_roles = link_index.class_roles(object_type.class);
            if object_type.kind != ValueKind::ClassName || !class_roles.has(ClassRoles::FACADE) {
                return None;
            }
            return match is_library_type(link_index, object_type.class, &MAILER_TYPES) {
                true => self.type_mailer_call(file_typing, method_call, type_id),
                false => self.type_object_call(file_typing, method_call, type_id),
            };
        };

        // take the rows of the called class, also if its parent class or a concern declares the method
        file_typing.set_called_function(method_call.call_id, class_method.function_id);
        let mut result_type = link_index.linked_function(class_method.function_id)?.result_type;
        let declaring_types = [class_method.owner_id, class_method.declaring_id];
        if declaring_types.map(TypeRef::project).contains(&result_type.class) {
            result_type.class = object_type.class;
        }

        // add the conditions of a scope to the query that it is called on
        if result_type.is_query() && result_type.class == object_type.class {
            let started_query = match object_type.kind {
                ValueKind::Query => to_unread_query(file_typing, method_call.object_value, object_type),
                _ => file_typing.to_model_query(object_type.class),
            };
            return Some(file_typing.type_scoped_query(started_query, class_method.function_id));
        }
        Some(to_result_type(result_type, object_type, link_index))
    }

    /// Types a call on the class of a mailer. A method of the mailer gives the caller a mail to send, no matter what the
    /// method itself returns.
    fn type_mailer_call(
        &self,
        file_typing: &mut FileTyping<'_, '_>,
        method_call: MethodCall,
        type_id: u32,
    ) -> Option<ValueType> {
        let method_name = file_typing.link_index.name_table.text(method_call.written_name);
        if method_name == MAIL_VALUES_METHOD {
            return Some(method_call.object_type);
        }

        // keep the reached method, and return a mail that has the mailer's class
        self.type_object_call(file_typing, method_call, type_id)?;
        Some(ValueType::new(ValueKind::CallResult, method_call.object_type.class))
    }

    /// Types a call of an object's method, relation or attribute.
    fn type_object_call(
        &self,
        file_typing: &mut FileTyping<'_, '_>,
        method_call: MethodCall,
        type_id: u32,
    ) -> Option<ValueType> {
        let link_index = file_typing.link_index;
        let own_method = link_index.find_method(type_id, method_call.written_name);
        if let Some(own_method) = own_method.or_else(|| find_job_method(link_index, type_id, method_call.written_name))
        {
            return self.type_reached_method(file_typing, method_call, own_method);
        }

        // read what the class keeps for the whole request, as `Current.session = session` sets it
        let object_type = method_call.object_type;
        if link_index.class_roles(object_type.class).has(ClassRoles::FACADE) {
            let set_value = find_class_setting(file_typing, object_type.class, method_call.written_name);
            if set_value.is_some() {
                return set_value;
            }
        }

        // read the variable of the class behind `attr_reader :total`
        let variable_name = self.find_read_variable(link_index, type_id, method_call.written_name)?;
        Some(self.type_instance_variable(file_typing, type_id, variable_name))
    }

    /// Keeps the method that a call reaches and types its result. A relation is no method that the code writes.
    fn type_reached_method(
        &self,
        file_typing: &mut FileTyping<'_, '_>,
        method_call: MethodCall,
        function_id: u32,
    ) -> Option<ValueType> {
        let link_index = file_typing.link_index;
        let object_type = method_call.object_type;
        let result_type = link_index.linked_function(function_id)?.result_type;
        if matches!(result_type.kind, ValueKind::OneRelation | ValueKind::ManyRelation) {
            return Some(type_relation(
                file_typing,
                object_type,
                result_type,
                method_call.written_name,
            ));
        }

        // look the method up among the listed ones if its declaration tells no result
        file_typing.set_called_function(method_call.call_id, function_id);
        let own_result = to_result_type(result_type, object_type, link_index);
        match own_result.kind {
            ValueKind::Unknown => file_typing
                .find_member_type(object_type, method_call.written_name)
                .or(Some(own_result)),
            _ => Some(own_result),
        }
    }
}

/// Finds the method that `super` calls: the first one that a module or a parent of the class declares.
fn find_parent_method(link_index: &LinkIndex<'_>, type_id: u32, method_name: FactId) -> Option<u32> {
    link_index.visit_type_and_ancestors(type_id, |visited_type_id, linked_type| {
        let parent_type = (visited_type_id != type_id).then_some(linked_type)?;
        link_index.find_own_method(visited_type_id, parent_type, method_name)
    })
}

/// Finds the method that does the work of a job if the called one runs the job at once.
fn find_job_method(link_index: &LinkIndex<'_>, type_id: u32, called_name: FactId) -> Option<u32> {
    let runs_at_once = JOB_RUN_METHODS.contains(&link_index.name_table.text(called_name));
    let job_method = link_index.name_table.find(JOB_METHOD).filter(|_| runs_at_once)?;
    link_index.find_method(type_id, job_method)
}

/// Finds what some file of the read sets on a class. The first value with a known type counts.
fn find_class_setting(
    file_typing: &FileTyping<'_, '_>,
    class_type: TypeRef,
    setting_name: FactId,
) -> Option<ValueType> {
    let link_index = file_typing.link_index;
    let setting_name = to_setting_name(
        link_index.own_class_name(class_type),
        link_index.name_table.text(setting_name),
    );
    let setting_functions = link_index.list_functions(
        file_typing.linked_file.project_id,
        link_index.name_table.find(&setting_name)?,
    );
    let mut setting_types = setting_functions
        .iter()
        .filter_map(|function_id| link_index.linked_function(*function_id))
        .map(|linked_function| linked_function.result_type);
    setting_types.find(|setting_type| setting_type.kind != ValueKind::Unknown)
}
