//! Types the calls of a library's methods: what a query, a row, a repository, an entity manager and a container return.

use super::FileTyping;
use crate::name_table::{FactId, NO_FACT};
use crate::php_syntax::facts::{PhpExpression, PhpTypeKind};
use crate::php_syntax::loaded_relations::{ALL_RELATIONS_LOADED, NO_RELATIONS_LOADED};
use crate::php_syntax::name_roles::{ClassRoles, ClosureInput, MethodResult, MethodRoles};
use crate::php_syntax::value_types::{ValueKind, ValueType};
use crate::php_syntax::written_names::is_method_name;
use crate::type_ref::TypeRef;

/// Names the method in which a factory of Magento creates an object.
const CREATE_METHOD: &str = "create";

/// Starts the names that a repository of Doctrine reads as conditions, with what each one returns.
const FINDER_STARTS: [(&str, MethodResult); 2] = [("findby", MethodResult::Rows), ("findoneby", MethodResult::Row)];

impl FileTyping<'_, '_> {
    /// Types a call of a method that no file of the read declares. The name is as the code writes it.
    pub(super) fn type_library_call(
        &self,
        object_value: FactId,
        object_type: ValueType,
        written_name: FactId,
        argument_list: FactId,
    ) -> ValueType {
        let method_name = self.link_index.lower_name(written_name);
        let method_roles = self.link_index.linked_rules.method_roles(method_name);
        let class_roles = self.link_index.class_roles(object_type.class);

        // read a relation that `$this->belongsTo(Customer::class)` declares inside a model or a trait of one
        if method_roles.relation_kind != ValueKind::Unknown && self.is_model_object(object_type) {
            let related_class = self.first_argument_type(argument_list).class;
            let relation_set_id = self.link_index.default_relation_set_id(related_class);
            return ValueType::with_rows(method_roles.relation_kind, related_class, relation_set_id);
        }

        // go on with a query. a call on a model or on a repository of a package starts one
        let query_type = self.to_started_query(object_type, written_name);
        if query_type.is_query() {
            return self.type_query_call(object_value, query_type, method_roles, argument_list);
        }
        match object_type.kind {
            ValueKind::Pending => return ValueType::PENDING,
            ValueKind::Row => return self.type_row_call(object_value, object_type, method_roles, argument_list),
            ValueKind::Rows | ValueKind::List => return self.type_rows_call(object_type, method_roles, argument_list),
            ValueKind::Repository => {
                return self.type_repository_call(object_type.class, method_roles, written_name);
            }
            _ => {}
        }

        // look for a listed member. `Drupal::entityTypeManager()` returns an object of a known class
        if let Some(member_type) = self.find_member_type(object_type, written_name) {
            return self.to_named_table(member_type, argument_list);
        }
        if let Some(created_object) = self.type_created_object(object_type, written_name) {
            return created_object;
        }

        // look for a listed method of Doctrine, as each call of `$this->getDoctrine()->getManager()->getConnection()`
        // is
        let is_entity_manager = class_roles.has(ClassRoles::ENTITY_MANAGER);
        let returned_type = self
            .link_index
            .linked_rules
            .returned_type(method_name, is_entity_manager);

        // take the table that a call such as `$this->fetchTable('Orders')` names
        if let Some(returned_type) = returned_type {
            let returned_object = ValueType::new(ValueKind::Object, TypeRef::outside(returned_type));
            return self.to_named_table(returned_object, argument_list);
        }

        // take the class that `$container->get(OrderList::class)` names
        if method_roles.is_container_method {
            let argument_type = self.first_argument_type(argument_list);
            if argument_type.kind == ValueKind::ClassName {
                return self.link_index.type_object(argument_type.class);
            }
        }

        // read the rows of a repository and of an entity manager of Doctrine
        if class_roles.has(ClassRoles::REPOSITORY) {
            let repository_id = object_type.class.to_project();
            let entity_class = repository_id.map(|type_id| self.link_index.find_repository_entity(type_id));
            return self.type_repository_call(entity_class.unwrap_or(TypeRef::NONE), method_roles, written_name);
        }
        if is_entity_manager {
            return self.type_manager_call(method_roles, self.first_argument_type(argument_list).class);
        }

        // read rows of no known class for a table with no model and for the class of a query itself
        let table_query = ValueType::with_rows(ValueKind::Query, TypeRef::NONE, NO_RELATIONS_LOADED);
        if class_roles.has(ClassRoles::STARTS_TABLE_QUERY) && method_roles.is_table_method {
            return table_query;
        }
        if class_roles.has(ClassRoles::QUERY) {
            return self.type_query_call(object_value, table_query, method_roles, argument_list);
        }

        // take the signed-in user for `auth()->user()`. any other result goes on with the class that the chain of calls
        // starts at
        if class_roles.has(ClassRoles::SIGNED_IN_USER) && method_roles.is_signed_in_user_method {
            return self.type_signed_in_user();
        }
        ValueType::new(ValueKind::CallResult, object_type.class)
    }

    /// Types the object that `$this->orderFactory->create()` of Magento returns.
    fn type_created_object(&self, object_type: ValueType, written_name: FactId) -> Option<ValueType> {
        let link_index = self.link_index;
        let factory_name = object_type.class.to_outside()?;
        let is_creation = is_method_name(link_index.name_table.text(written_name), &[CREATE_METHOD]);
        if object_type.kind != ValueKind::Object || !is_creation {
            return None;
        }

        // return an object of the class that the factory is named after
        let created_class = link_index.find_created_class(self.linked_file.project_id, factory_name)?;
        Some(link_index.type_object(created_class))
    }

    /// Returns the table that a call names by its first argument, as `$this->fetchTable('Orders')` does. A call that
    /// names no table of the read returns an object of the listed class.
    fn to_named_table(&self, listed_type: ValueType, argument_list: FactId) -> ValueType {
        let link_index = self.link_index;
        if !link_index.class_roles(listed_type.class).has(ClassRoles::TABLE_CLASS) {
            return listed_type;
        }

        // find the class of the table by the name in the first argument
        let first_argument = self.file_facts.list_values(argument_list).first();
        let table_text = first_argument.and_then(|first_argument| self.read_text(*first_argument));
        let table_class = table_text.and_then(|table_text| link_index.find_table_class(table_text));
        table_class.map_or(listed_type, |table_class| link_index.type_object(table_class))
    }

    /// Returns the type of a call's first argument.
    fn first_argument_type(&self, argument_list: FactId) -> ValueType {
        let first_argument = self.file_facts.list_values(argument_list).first();
        let Some(first_argument) = first_argument else {
            return ValueType::UNKNOWN;
        };

        // read the text of older code that names a class by one
        match self.file_facts.expression(*first_argument) {
            PhpExpression::Text(class_name) => {
                let class_link = self.link_index.find_class(self.linked_file.project_id, class_name);
                match class_link.class.to_project() {
                    Some(type_id) if self.is_written_as_declared(type_id, class_name) => {
                        ValueType::new(ValueKind::ClassName, class_link.class)
                    }
                    _ => ValueType::UNKNOWN,
                }
            }
            _ => self.value_type(*first_argument),
        }
    }

    /// Says whether a text names a class by an alias or with the capital letters of its declaration.
    /// `$this->db->get('orders')` names a table, also in an app that has the class `Orders`.
    fn is_written_as_declared(&self, type_id: u32, class_name: FactId) -> bool {
        let name_table = &self.link_index.name_table;
        let written_name = name_table.text(class_name).trim_start_matches('\\');
        let linked_type = self.link_index.linked_type(type_id);
        let declared_name = linked_type.map_or("", |linked_type| name_table.text(linked_type.name));
        declared_name == written_name || !declared_name.eq_ignore_ascii_case(written_name)
    }

    /// Says whether a value is an object of a model or of a trait that a model can use.
    fn is_model_object(&self, object_type: ValueType) -> bool {
        let type_id = object_type.class.to_project();
        let linked_type = type_id.and_then(|type_id| self.link_index.linked_type(type_id));
        linked_type.is_some_and(|linked_type| {
            linked_type.roles.has(ClassRoles::MODEL) || linked_type.kind == PhpTypeKind::Trait
        })
    }

    /// Types a call on a query. A method that no list names keeps the query.
    fn type_query_call(
        &self,
        object_value: FactId,
        query_type: ValueType,
        method_roles: MethodRoles,
        argument_list: FactId,
    ) -> ValueType {
        let argument_values = self.file_facts.list_values(argument_list);
        if method_roles.can_start_query_without_arguments && argument_values.is_empty() {
            return query_type;
        }
        match method_roles.result_on_query {
            MethodResult::LoadsRelations => self.add_loaded_relation_names(query_type, argument_values),
            MethodResult::LoadsParent => self.add_parent_relation(object_value, query_type, argument_values),
            MethodResult::SelectsAlias => self.add_selected_relations(object_value, query_type, argument_values),
            MethodResult::JoinsRelation => self.add_joined_relation(object_value, query_type, argument_values),
            MethodResult::NamesEntity => self.add_named_entity(query_type, self.first_argument_type(argument_list)),
            MethodResult::LimitsRows => ValueType {
                is_limited: true,
                ..query_type
            },
            MethodResult::Rows | MethodResult::LimitedRows => query_type.to_rows(ValueKind::Rows),
            MethodResult::RowsWithoutRelations => {
                ValueType::with_rows(ValueKind::Rows, query_type.class, NO_RELATIONS_LOADED)
            }

            // return several rows for `find([1, 2])`
            MethodResult::Row => {
                let first_argument = argument_values
                    .first()
                    .map(|argument_value| self.file_facts.expression(*argument_value));
                match first_argument {
                    Some(PhpExpression::Array(_)) => query_type.to_rows(ValueKind::Rows),
                    _ => query_type.to_rows(ValueKind::Row),
                }
            }
            MethodResult::OtherValue => ValueType::UNKNOWN,
            _ if method_roles.closure_input == ClosureInput::SameValue => {
                self.join_closure_queries(query_type, argument_values)
            }
            _ => query_type,
        }
    }

    /// Returns a query once a call names its entity. `QueryBuilder::for($query)` goes on with another query.
    fn add_named_entity(&self, query_type: ValueType, argument_type: ValueType) -> ValueType {
        let named_query = self.to_started_query(argument_type, NO_FACT);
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

    /// Returns a query after a call whose closure can change it, such as `when`.
    fn join_closure_queries(&self, query_type: ValueType, argument_values: &[FactId]) -> ValueType {
        let mut joined_type = query_type;
        for argument_value in argument_values {
            let PhpExpression::Closure(context_id) = self.file_facts.expression(*argument_value) else {
                continue;
            };

            // read what the closure returns
            let closure_context = self.file_facts.contexts.get(context_id as usize);
            let returned_type = closure_context.map_or(ValueType::UNKNOWN, |closure_context| {
                self.value_type(closure_context.returned_value)
            });

            // count every relation as loaded for a closure that returns no query, because it can still load one
            joined_type = if returned_type.is_query() {
                self.join_types(joined_type, returned_type)
            } else {
                ValueType {
                    relation_set_id: ALL_RELATIONS_LOADED,
                    ..joined_type
                }
            };
        }
        joined_type
    }

    /// Types a call on one row that its model does not declare.
    fn type_row_call(
        &self,
        object_value: FactId,
        row_type: ValueType,
        method_roles: MethodRoles,
        argument_list: FactId,
    ) -> ValueType {
        match method_roles.result_on_row {
            MethodResult::SameValue => row_type,
            MethodResult::LoadsRelations => {
                self.add_loaded_relation_names(row_type, self.file_facts.list_values(argument_list))
            }

            // go on with a query of a new object for a method in no list, as in `(new Order)->on('replica')`
            _ => match self.file_facts.expression(object_value) {
                PhpExpression::New { .. } => self.type_query_call(
                    object_value,
                    self.to_model_query(row_type.class),
                    method_roles,
                    argument_list,
                ),
                _ => ValueType::UNKNOWN,
            },
        }
    }

    /// Types a call on many rows or on a list.
    fn type_rows_call(&self, rows_type: ValueType, method_roles: MethodRoles, argument_list: FactId) -> ValueType {
        match method_roles.result_on_rows {
            MethodResult::SameValue => rows_type,
            MethodResult::LoadsRelations => {
                self.add_loaded_relation_names(rows_type, self.file_facts.list_values(argument_list))
            }
            MethodResult::Row => rows_type.to_element(),
            _ => ValueType::UNKNOWN,
        }
    }

    /// Types a call on a repository that its class does not declare. A name such as `findByStatus` is in no list.
    fn type_repository_call(
        &self,
        entity_class: TypeRef,
        method_roles: MethodRoles,
        written_name: FactId,
    ) -> ValueType {
        let method_text = self.link_index.name_table.text(written_name).to_ascii_lowercase();
        let named_finder = FINDER_STARTS
            .iter()
            .find(|(name_start, _)| method_text.starts_with(name_start));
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

    /// Types a call on an entity manager. The first argument names the entity.
    fn type_manager_call(&self, method_roles: MethodRoles, entity_class: TypeRef) -> ValueType {
        match method_roles.result_on_entity_manager {
            MethodResult::Row => ValueType::with_rows(ValueKind::Row, entity_class, NO_RELATIONS_LOADED),
            MethodResult::Query => ValueType::with_rows(ValueKind::Query, TypeRef::NONE, NO_RELATIONS_LOADED),

            // look for the repository that an entity names as its own
            MethodResult::Repository => {
                let own_repository = entity_class
                    .to_project()
                    .map_or(TypeRef::NONE, |type_id| self.link_index.find_entity_repository(type_id));
                match own_repository.is_none() {
                    true => ValueType::with_rows(ValueKind::Repository, entity_class, NO_RELATIONS_LOADED),
                    false => ValueType::new(ValueKind::Object, own_repository),
                }
            }
            _ => ValueType::UNKNOWN,
        }
    }

    /// Returns the row of the signed-in user. The first listed class that the project declares counts.
    fn type_signed_in_user(&self) -> ValueType {
        let user_types = self.link_index.linked_rules.user_types.iter();
        let mut user_classes = user_types.map(|user_type| {
            let class_link = self.link_index.find_class(self.linked_file.project_id, *user_type);
            class_link.class
        });

        // return an object of the class
        let user_class = user_classes.find(|user_class| user_class.to_project().is_some());
        user_class.map_or(ValueType::UNKNOWN, |user_class| self.link_index.type_object(user_class))
    }
}
