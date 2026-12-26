//! Types the calls of the methods that a PHP library has: what a repository, an entity manager, a container and a
//! factory return.

use crate::name_table::{FactId, NO_FACT};
use crate::php_syntax::php_language::PhpLanguage;
use crate::php_syntax::written_names::is_method_name;
use crate::type_ref::TypeRef;
use crate::untyped_languages::facts::Expression;
use crate::untyped_languages::loaded_relations::NO_RELATIONS_LOADED;
use crate::untyped_languages::name_roles::{ClassRoles, MethodResult, MethodRoles};
use crate::untyped_languages::value_types::{ValueKind, ValueType};
use crate::untyped_languages::value_typing::FileTyping;

/// Names the method in which a factory of Magento creates an object.
const CREATE_METHOD: &str = "create";

/// Starts the names that a repository of Doctrine reads as conditions, with what each one returns.
const FINDER_STARTS: [(&str, MethodResult); 2] = [("findby", MethodResult::Rows), ("findoneby", MethodResult::Row)];

impl PhpLanguage<'_> {
    /// Types a call of a method that no file of the read declares. The name is as the code writes it.
    pub(super) fn type_library_call(
        &self,
        file_typing: &FileTyping<'_, '_>,
        object_value: FactId,
        object_type: ValueType,
        written_name: FactId,
        argument_list: FactId,
    ) -> ValueType {
        let method_name = file_typing.link_index.name_key(written_name);
        let method_roles = file_typing.link_index.linked_rules.method_roles(method_name);
        let class_roles = file_typing.link_index.class_roles(object_type.class);

        // read a relation that `$this->belongsTo(Customer::class)` declares inside a model or a trait of one
        if method_roles.relation_kind != ValueKind::Unknown && file_typing.is_model_object(object_type) {
            let related_class = self.first_argument_type(file_typing, argument_list).class;
            let relation_set_id = file_typing.link_index.default_relation_set_id(related_class);
            return ValueType::with_rows(method_roles.relation_kind, related_class, relation_set_id);
        }

        // go on with a query. a call on a model or on a repository of a package starts one
        let query_type = file_typing.to_started_query(object_type, written_name);
        if query_type.is_query() {
            return self.type_query_call(file_typing, object_value, query_type, method_roles, argument_list);
        }

        // go on with a row, with many rows or with the repository of an entity
        match object_type.kind {
            ValueKind::Pending => return ValueType::PENDING,
            ValueKind::Row => {
                return self.type_row_call(file_typing, object_value, object_type, method_roles, argument_list);
            }

            // read the methods that a list and a collection of rows share
            ValueKind::Rows | ValueKind::List => {
                return file_typing.type_rows_call(object_type, method_roles, argument_list);
            }
            ValueKind::Repository => {
                return type_repository_call(file_typing, object_type.class, method_roles, written_name);
            }
            _ => {}
        }

        // look for a listed member. `Drupal::entityTypeManager()` returns an object of a known class
        if let Some(member_type) = file_typing.find_member_type(object_type, written_name) {
            return self.to_named_table(file_typing, member_type, argument_list);
        }
        if let Some(created_object) = self.type_created_object(file_typing, object_type, written_name) {
            return created_object;
        }

        // look for a listed method of Doctrine, as each call of `$this->getDoctrine()->getManager()->getConnection()`
        // is
        let is_entity_manager = class_roles.has(ClassRoles::ENTITY_MANAGER);
        let returned_type = file_typing
            .link_index
            .linked_rules
            .returned_type(method_name, is_entity_manager);

        // take the table that a call such as `$this->fetchTable('Orders')` names
        if let Some(returned_type) = returned_type {
            let returned_object = ValueType::new(ValueKind::Object, TypeRef::outside(returned_type));
            return self.to_named_table(file_typing, returned_object, argument_list);
        }

        // take the class that `$container->get(OrderList::class)` names
        if method_roles.is_container_method {
            let argument_type = self.first_argument_type(file_typing, argument_list);
            if argument_type.kind == ValueKind::ClassName {
                return file_typing.link_index.type_object(argument_type.class);
            }
        }

        // read the rows of a repository and of an entity manager of Doctrine
        if class_roles.has(ClassRoles::REPOSITORY) {
            let repository_id = object_type.class.to_project();
            let entity_class =
                repository_id.map(|type_id| self.find_repository_entity(file_typing.link_index, type_id));
            return type_repository_call(
                file_typing,
                entity_class.unwrap_or(TypeRef::NONE),
                method_roles,
                written_name,
            );
        }
        if is_entity_manager {
            return self.type_manager_call(method_roles, self.first_argument_type(file_typing, argument_list).class);
        }

        // read rows of no known class for a table with no model and for the class of a query itself
        let table_query = ValueType::with_rows(ValueKind::Query, TypeRef::NONE, NO_RELATIONS_LOADED);
        if class_roles.has(ClassRoles::STARTS_TABLE_QUERY) && method_roles.is_table_method {
            return table_query;
        }
        if class_roles.has(ClassRoles::QUERY) {
            return self.type_query_call(file_typing, object_value, table_query, method_roles, argument_list);
        }

        // take the signed-in user for `auth()->user()`. any other result goes on with the class that the chain of calls
        // starts at
        if class_roles.has(ClassRoles::SIGNED_IN_USER) && method_roles.is_signed_in_user_method {
            return type_signed_in_user(file_typing);
        }
        ValueType::new(ValueKind::CallResult, object_type.class)
    }

    /// Types a call on a query. A call can also name the entity whose rows the query reads.
    fn type_query_call(
        &self,
        file_typing: &FileTyping<'_, '_>,
        object_value: FactId,
        query_type: ValueType,
        method_roles: MethodRoles,
        argument_list: FactId,
    ) -> ValueType {
        if method_roles.result_on_query == MethodResult::NamesEntity {
            let argument_type = self.first_argument_type(file_typing, argument_list);
            return add_named_entity(file_typing, query_type, argument_type);
        }
        file_typing.type_query_call(object_value, query_type, method_roles, argument_list)
    }

    /// Types a call on one row that its model does not declare.
    fn type_row_call(
        &self,
        file_typing: &FileTyping<'_, '_>,
        object_value: FactId,
        row_type: ValueType,
        method_roles: MethodRoles,
        argument_list: FactId,
    ) -> ValueType {
        match method_roles.result_on_row {
            MethodResult::SameValue => row_type,
            MethodResult::LoadsRelations => {
                file_typing.add_loaded_relation_names(row_type, file_typing.file_facts.list_values(argument_list))
            }

            // go on with a query of a new object for a method in no list, as in `(new Order)->on('replica')`
            _ => match file_typing.file_facts.expression(object_value) {
                Expression::New { .. } => self.type_query_call(
                    file_typing,
                    object_value,
                    file_typing.to_model_query(row_type.class),
                    method_roles,
                    argument_list,
                ),
                _ => ValueType::UNKNOWN,
            },
        }
    }

    /// Types the object that `$this->orderFactory->create()` of Magento returns.
    fn type_created_object(
        &self,
        file_typing: &FileTyping<'_, '_>,
        object_type: ValueType,
        written_name: FactId,
    ) -> Option<ValueType> {
        let link_index = file_typing.link_index;
        let factory_name = object_type.class.to_outside()?;
        let is_creation = is_method_name(link_index.name_table.text(written_name), &[CREATE_METHOD]);
        if object_type.kind != ValueKind::Object || !is_creation {
            return None;
        }

        // return an object of the class that the factory is named after
        let created_class = self.find_created_class(link_index, file_typing.linked_file.project_id, factory_name)?;
        Some(link_index.type_object(created_class))
    }

    /// Returns the table that a call names by its first argument, as `$this->fetchTable('Orders')` does. A call that
    /// names no table of the read returns an object of the listed class.
    fn to_named_table(
        &self,
        file_typing: &FileTyping<'_, '_>,
        listed_type: ValueType,
        argument_list: FactId,
    ) -> ValueType {
        let link_index = file_typing.link_index;
        if !link_index.class_roles(listed_type.class).has(ClassRoles::TABLE_CLASS) {
            return listed_type;
        }

        // find the class of the table by the name in the first argument
        let first_argument = file_typing.file_facts.list_values(argument_list).first();
        let table_text = first_argument.and_then(|first_argument| file_typing.read_text(*first_argument));
        let table_class = table_text.and_then(|table_text| self.find_table_class(link_index, table_text));
        table_class.map_or(listed_type, |table_class| link_index.type_object(table_class))
    }

    /// Returns the type of a call's first argument.
    fn first_argument_type(&self, file_typing: &FileTyping<'_, '_>, argument_list: FactId) -> ValueType {
        let first_argument = file_typing.file_facts.list_values(argument_list).first();
        let Some(first_argument) = first_argument else {
            return ValueType::UNKNOWN;
        };

        // read the text of older code that names a class by one
        match file_typing.file_facts.expression(*first_argument) {
            Expression::Text(class_name) => {
                let project_id = file_typing.linked_file.project_id;
                let class_link = file_typing.link_index.find_class(project_id, class_name);

                // leave out a text that names something else, such as a table
                match class_link.class.to_project() {
                    Some(type_id) if is_written_as_declared(file_typing, type_id, class_name) => {
                        ValueType::new(ValueKind::ClassName, class_link.class)
                    }
                    _ => ValueType::UNKNOWN,
                }
            }
            _ => file_typing.value_type(*first_argument),
        }
    }

    /// Types a call on an entity manager. The first argument names the entity.
    fn type_manager_call(&self, method_roles: MethodRoles, entity_class: TypeRef) -> ValueType {
        match method_roles.result_on_entity_manager {
            MethodResult::Row => ValueType::with_rows(ValueKind::Row, entity_class, NO_RELATIONS_LOADED),
            MethodResult::Query => ValueType::with_rows(ValueKind::Query, TypeRef::NONE, NO_RELATIONS_LOADED),

            // look for the repository that an entity names as its own
            MethodResult::Repository => {
                let own_repository = entity_class
                    .to_project()
                    .map_or(TypeRef::NONE, |type_id| self.find_entity_repository(type_id));
                match own_repository.is_none() {
                    true => ValueType::with_rows(ValueKind::Repository, entity_class, NO_RELATIONS_LOADED),
                    false => ValueType::new(ValueKind::Object, own_repository),
                }
            }
            _ => ValueType::UNKNOWN,
        }
    }
}

/// Says whether a text names a class by an alias or with the capital letters of its declaration.
/// `$this->db->get('orders')` names a table, also in an app that has the class `Orders`.
fn is_written_as_declared(file_typing: &FileTyping<'_, '_>, type_id: u32, class_name: FactId) -> bool {
    let name_table = &file_typing.link_index.name_table;
    let written_name = name_table.text(class_name).trim_start_matches('\\');
    let linked_type = file_typing.link_index.linked_type(type_id);
    let declared_name = linked_type.map_or("", |linked_type| name_table.text(linked_type.name));
    declared_name == written_name || !declared_name.eq_ignore_ascii_case(written_name)
}

/// Types a call on a repository that its class does not declare. A name such as `findByStatus` is in no list.
fn type_repository_call(
    file_typing: &FileTyping<'_, '_>,
    entity_class: TypeRef,
    method_roles: MethodRoles,
    written_name: FactId,
) -> ValueType {
    let name_table = &file_typing.link_index.name_table;
    let method_text = name_table.text(written_name).to_ascii_lowercase();
    let named_finder = FINDER_STARTS
        .iter()
        .find(|(name_start, _)| method_text.starts_with(name_start));

    // prefer the result of a listed method
    let repository_result = match method_roles.result_on_repository {
        MethodResult::Unknown => named_finder.map_or(MethodResult::Unknown, |(_, method_result)| *method_result),
        known_result => known_result,
    };

    // give each result the rows of the entity
    let row_kind = match repository_result {
        MethodResult::Rows => ValueKind::Rows,
        MethodResult::Row => ValueKind::Row,
        MethodResult::Query => ValueKind::Query,
        _ => return ValueType::UNKNOWN,
    };
    ValueType::with_rows(row_kind, entity_class, NO_RELATIONS_LOADED)
}

/// Returns the row of the signed-in user. The first listed class that the project declares counts.
fn type_signed_in_user(file_typing: &FileTyping<'_, '_>) -> ValueType {
    let user_types = file_typing.link_index.linked_rules.user_types.iter();
    let mut user_classes = user_types.map(|user_type| {
        let class_link = file_typing
            .link_index
            .find_class(file_typing.linked_file.project_id, *user_type);
        class_link.class
    });

    // return an object of the class
    let user_class = user_classes.find(|user_class| user_class.to_project().is_some());
    user_class.map_or(ValueType::UNKNOWN, |user_class| {
        file_typing.link_index.type_object(user_class)
    })
}

/// Returns a query once a call names its entity. `QueryBuilder::for($query)` goes on with another query.
fn add_named_entity(file_typing: &FileTyping<'_, '_>, query_type: ValueType, argument_type: ValueType) -> ValueType {
    let named_query = file_typing.to_started_query(argument_type, NO_FACT);
    if named_query.is_query() {
        return named_query;
    }

    // take the class of the rows from the entity of Doctrine, which names nothing else
    let has_entity = argument_type.kind == ValueKind::ClassName;
    ValueType {
        class: if has_entity {
            argument_type.class
        } else {
            query_type.class
        },
        ..query_type
    }
}
