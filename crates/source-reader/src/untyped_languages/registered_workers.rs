//! Lists the places where a file registers code that runs on a queue or on a schedule.

use crate::type_ref::TypeRef;
use crate::untyped_languages::facts::{NO_FACT, TypeKind};
use crate::untyped_languages::name_roles::{AttributeRole, ClassRoles};
use crate::untyped_languages::used_operations::UsedOperation;
use crate::untyped_languages::value_typing::FileTyping;

/// Holds one place that registers such code.
#[derive(Debug)]
pub struct RegisteredWorker {
    /// Holds the place's line.
    pub line: u32,
    /// Names the call, the attribute or the class.
    pub operation_text: String,
}

/// Lists the workers of a queue, the schedules and the consumers that a file registers.
pub fn list_registered_workers(
    file_typing: &FileTyping<'_, '_>,
    used_operations: &[UsedOperation],
) -> Vec<RegisteredWorker> {
    let mut registered_workers = Vec::new();
    add_worker_attributes(file_typing, &mut registered_workers);
    add_worker_calls(file_typing, used_operations, &mut registered_workers);
    add_worker_classes(file_typing, &mut registered_workers);
    registered_workers
}

/// Adds each attribute that registers its class or its method.
fn add_worker_attributes(file_typing: &FileTyping<'_, '_>, registered_workers: &mut Vec<RegisteredWorker>) {
    let link_index = file_typing.link_index;
    for attribute_fact in &file_typing.file_facts.attributes {
        let attribute_name = link_index.name_key(attribute_fact.class_name);
        if link_index.linked_rules.attribute_role(attribute_name) == Some(AttributeRole::Worker) {
            let [start_sign, end_sign] = link_index.language_data.attribute_signs;
            let own_name = link_index.own_name(attribute_fact.class_name);
            registered_workers.push(RegisteredWorker {
                line: attribute_fact.line,
                operation_text: format!("{start_sign}{own_name}{end_sign}"),
            });
        }
    }
}

/// Adds each call that registers a schedule or a consumer.
fn add_worker_calls(
    file_typing: &FileTyping<'_, '_>,
    used_operations: &[UsedOperation],
    registered_workers: &mut Vec<RegisteredWorker>,
) {
    let linked_rules = &file_typing.link_index.linked_rules;
    for used_operation in used_operations {
        let is_registration = used_operation.is_listed(file_typing, &linked_rules.worker_operations)
            || used_operation.is_listed_function(file_typing, &linked_rules.worker_functions);
        if !is_registration {
            continue;
        }

        // leave out code that sets up a database. a migration runs once, and a seeder and a factory fill a database for
        // development or for tests
        let outer_roles = file_typing.find_outer_roles(used_operation.operation_fact.function);
        if !outer_roles.has(ClassRoles::SETS_UP_DATABASE) {
            registered_workers.push(RegisteredWorker {
                line: used_operation.operation_fact.line,
                operation_text: used_operation.describe_operation(file_typing),
            });
        }
    }
}

/// Adds each class whose code runs on a queue.
fn add_worker_classes(file_typing: &FileTyping<'_, '_>, registered_workers: &mut Vec<RegisteredWorker>) {
    let link_index = file_typing.link_index;
    let first_type_id = file_typing.linked_file.first_type_id;
    for (type_id, type_fact) in (first_type_id..).zip(&file_typing.file_facts.types) {
        // leave out an interface and an anonymous class, which are no job
        let worker_class = TypeRef::project(type_id);
        let is_worker = link_index.class_roles(worker_class).has(ClassRoles::WORKER);
        if !is_worker || type_fact.kind != TypeKind::Class || type_fact.name == NO_FACT {
            continue;
        }

        // leave out a class such as `ApplicationJob`, which only the jobs extend
        let class_name = link_index.own_name(type_fact.name);
        let base_class_start = link_index.language_data.base_class_start;
        if base_class_start.is_some_and(|name_start| class_name.starts_with(name_start)) {
            continue;
        }

        // name the listed type that the class or one of its parents implements
        let mut worker_types = link_index.linked_rules.worker_types.iter();
        let worker_type = worker_types.find(|(name_key, _)| link_index.is_type(worker_class, *name_key));
        if let Some((_, worker_name)) = worker_type {
            let class_name = link_index.own_class_name(worker_class);
            let type_sign = link_index.language_data.worker_type_sign;
            registered_workers.push(RegisteredWorker {
                line: type_fact.line,
                operation_text: format!("{class_name}{type_sign}{worker_name}"),
            });
        }
    }
}
