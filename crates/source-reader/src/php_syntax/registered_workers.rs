//! Lists the places where a PHP file registers code that runs on a queue or on a schedule.

use crate::php_syntax::facts::{NO_FACT, PhpTypeKind};
use crate::php_syntax::name_roles::{AttributeRole, ClassRoles};
use crate::php_syntax::used_operations::UsedOperation;
use crate::php_syntax::value_typing::FileTyping;
use crate::type_ref::TypeRef;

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
    for php_attribute in &file_typing.file_facts.attributes {
        let attribute_name = link_index.lower_name(php_attribute.class_name);
        if link_index.linked_rules.attribute_role(attribute_name) == Some(AttributeRole::Worker) {
            registered_workers.push(RegisteredWorker {
                line: php_attribute.line,
                operation_text: format!("#[{}]", link_index.own_name(php_attribute.class_name)),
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
        let outer_roles = file_typing.find_outer_roles(used_operation.php_operation.function);
        if !outer_roles.has(ClassRoles::SETS_UP_DATABASE) {
            registered_workers.push(RegisteredWorker {
                line: used_operation.php_operation.line,
                operation_text: used_operation.describe_operation(file_typing),
            });
        }
    }
}

/// Adds each class whose code runs on a queue.
fn add_worker_classes(file_typing: &FileTyping<'_, '_>, registered_workers: &mut Vec<RegisteredWorker>) {
    let link_index = file_typing.link_index;
    let first_type_id = file_typing.linked_file.first_type_id;
    for (type_id, php_type) in (first_type_id..).zip(&file_typing.file_facts.types) {
        // leave out an interface and an anonymous class, which are no job
        let worker_class = TypeRef::project(type_id);
        let is_worker = link_index.class_roles(worker_class).has(ClassRoles::WORKER);
        if !is_worker || php_type.kind != PhpTypeKind::Class || php_type.name == NO_FACT {
            continue;
        }

        // name the listed type that the class or one of its parents implements
        let mut worker_types = link_index.linked_rules.worker_types.iter();
        let worker_type = worker_types.find(|(lower_name, _)| link_index.is_type(worker_class, *lower_name));
        if let Some((_, worker_name)) = worker_type {
            registered_workers.push(RegisteredWorker {
                line: php_type.line,
                operation_text: format!("{} implements {worker_name}", link_index.own_class_name(worker_class)),
            });
        }
    }
}
