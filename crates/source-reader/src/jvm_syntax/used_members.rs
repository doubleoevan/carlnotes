//! Finds what an operation of one Java or Kotlin file calls or reads, in the order of the language's rules.

use crate::jvm_syntax::bean_names::{to_field_name, to_getter_name};
use crate::typed_languages::fact_builder::starts_with_uppercase;
use crate::typed_languages::facts::FactId;
use crate::typed_languages::project_types::{FoundMember, WantedMember};
use crate::typed_languages::value_types::{TypeRef, ValueType};
use crate::typed_languages::value_typing::{FileTyping, MemberLookup, OperationResolution};

impl FileTyping<'_, '_> {
    /// Finds the method that a call names and what the call returns.
    pub(crate) fn find_call(&mut self, member_lookup: MemberLookup, argument_count: Option<u8>) -> OperationResolution {
        let MemberLookup {
            receiver_type,
            member_name,
            is_own,
        } = member_lookup;
        let link_index = self.file_scope.link_index;
        let is_kotlin = self.file_scope.file_facts.is_kotlin();
        let mut operation_resolution = OperationResolution::new(receiver_type);
        let wanted_method = WantedMember::Method { argument_count };

        // 1. a method that the receiver's type declares or inherits from a declared type
        if let Some(found_member) = self.find_member(member_lookup, wanted_method) {
            self.set_called_member(&mut operation_resolution, found_member);
            return operation_resolution;
        }

        // 2. a getter of a field by the bean convention, like a Lombok getter or a Kotlin property that Java reads.
        // the call has the field's type and the map records no call
        let field_text = to_field_name(link_index.name_table.text(member_name));
        let field_name = field_text.and_then(|field_text| link_index.name_table.find(&field_text));
        let field_lookup = field_name.map(|field_name| MemberLookup::on_value(receiver_type, field_name));
        let read_field = field_lookup.and_then(|field_lookup| self.find_member(field_lookup, WantedMember::Field));
        if let Some(found_member) = read_field {
            operation_resolution.set_member(found_member);
            return operation_resolution;
        }

        // 3. a listed operation of a repository
        if let Some(repository_result) = self.find_repository_result(receiver_type, member_name) {
            operation_resolution.value_type = repository_result;
            return operation_resolution;
        }

        // 4. a call with no receiver. Java calls a static import. Kotlin calls a constructor or a top-level function
        if is_own {
            return if is_kotlin {
                self.find_kotlin_bare_call(operation_resolution, member_name, argument_count)
            } else {
                self.find_static_call(operation_resolution, member_name, argument_count)
            };
        }

        // 5. a Kotlin extension function
        if is_kotlin {
            let declared_extensions = self.list_extensions(receiver_type, member_name);
            if !declared_extensions.is_empty() {
                self.set_callable(
                    &mut operation_resolution,
                    &declared_extensions,
                    member_name,
                    wanted_method,
                );
                return operation_resolution;
            }
        }

        // 6. a call that keeps the element type of a collection
        if receiver_type.argument_count == 1 && link_index.linked_rules.kept_element_operations.contains(&member_name) {
            operation_resolution.value_type = ValueType {
                is_type_name: false,
                ..receiver_type
            };
        }
        operation_resolution
    }

    /// Finds the field or the property that a read names and the type of what it reads.
    pub(crate) fn find_read(&mut self, member_lookup: MemberLookup) -> OperationResolution {
        let MemberLookup {
            receiver_type,
            member_name,
            is_own,
        } = member_lookup;
        let link_index = self.file_scope.link_index;
        let is_kotlin = self.file_scope.file_facts.is_kotlin();
        let name_text = link_index.name_table.text(member_name);
        let mut operation_resolution = OperationResolution::new(receiver_type);

        // 1. a field or a property that the receiver's type declares or inherits from a declared type
        if let Some(found_member) = self.find_member(member_lookup, WantedMember::Field) {
            operation_resolution.set_member(found_member);
            return operation_resolution;
        }

        // take the receiver's type if the code writes the type's name before the point
        let named_type = if receiver_type.is_type_name {
            receiver_type.base_type
        } else {
            TypeRef::NONE
        };

        // 2. a nested type that the name of the type around it reads
        if let Some(type_id) = named_type.to_project()
            && let Some(nested_type) = link_index.project_types.find_nested(type_id, member_name)
        {
            operation_resolution.value_type = ValueType::type_name(TypeRef::project(nested_type));
            return operation_resolution;
        }

        // a capitalized name can be a nested class of a class outside the selection
        if let Some(outside_name) = named_type.to_outside() {
            // find the full name of the nested class
            let nested_name = format!("{}.{name_text}", link_index.name_table.text(outside_name));
            let nested_type = link_index
                .name_table
                .find(&nested_name)
                .filter(|_| starts_with_uppercase(name_text));

            // any other name of the class reads a value with no known type
            operation_resolution.value_type = nested_type.map_or(ValueType::NONE, |nested_type| {
                ValueType::type_name(TypeRef::outside(nested_type))
            });
            return operation_resolution;
        }
        if !is_kotlin {
            return operation_resolution;
        }

        // 3. a Java getter that Kotlin reads as a property
        let getter_name = link_index.name_table.find(&to_getter_name(name_text));
        let getter_lookup = getter_name.map(|getter_name| MemberLookup::on_value(receiver_type, getter_name));
        let wanted_getter = WantedMember::Method {
            argument_count: Some(0),
        };
        if let Some(found_member) =
            getter_lookup.and_then(|getter_lookup| self.find_member(getter_lookup, wanted_getter))
        {
            operation_resolution.set_member(found_member);
            return operation_resolution;
        }

        // 4. a top-level property for a name with no receiver and an extension property for any other name
        let declared_names = if is_own {
            self.file_scope.resolve_callable(member_name).declared_names.clone()
        } else {
            self.list_extensions(receiver_type, member_name)
        };
        self.set_callable(
            &mut operation_resolution,
            &declared_names,
            member_name,
            WantedMember::Field,
        );
        operation_resolution
    }

    /// Returns what a listed operation of a repository returns. The result is the entity that the repository's first
    /// type argument names or every entity that the operation read.
    fn find_repository_result(&self, receiver_type: ValueType, operation_name: FactId) -> Option<ValueType> {
        let link_index = self.file_scope.link_index;
        let linked_rules = &link_index.linked_rules;
        let is_entity_result = linked_rules.entity_results.contains(&operation_name);
        if !is_entity_result && !linked_rules.entity_list_results.contains(&operation_name) {
            return None;
        }

        // find the repository that the receiver's type is or extends
        let (repository_name, entity_type) = link_index
            .project_types
            .list_outside_ancestors(receiver_type)
            .into_iter()
            .find_map(|ancestor_type| {
                // keep a repository type whose first type argument names the entity
                let ancestor_name = ancestor_type.base_type.to_outside()?;
                (linked_rules.is_repository_type(ancestor_name) && !ancestor_type.argument_type.is_none())
                    .then_some((ancestor_name, ancestor_type.argument_type))
            })?;

        // a repository that returns streams has no collection type. its results only have elements
        let repository_result = if linked_rules.stream_repository_types.contains(&repository_name) {
            ValueType::elements_of(entity_type)
        } else if is_entity_result {
            ValueType::of(entity_type)
        } else {
            ValueType {
                argument_type: entity_type,
                argument_count: 1,
                ..ValueType::of(TypeRef::outside(linked_rules.entity_list_type))
            }
        };
        Some(repository_result)
    }

    /// Finds the static method that a Java call with no receiver imports.
    fn find_static_call(
        &mut self,
        mut operation_resolution: OperationResolution,
        method_name: FactId,
        argument_count: Option<u8>,
    ) -> OperationResolution {
        let owner_type = self.file_scope.resolve_static_owner(method_name);
        if owner_type.base_type.is_none() {
            return operation_resolution;
        }

        // read the call as a call on the imported type
        operation_resolution.receiver_type = owner_type;
        let member_lookup = MemberLookup::on_value(owner_type, method_name);
        if let Some(found_member) = self.find_member(member_lookup, WantedMember::Method { argument_count }) {
            self.set_called_member(&mut operation_resolution, found_member);
        }
        operation_resolution
    }

    /// Finds the constructor or the top-level function that a Kotlin call with no receiver names. The function
    /// belongs to the file's package or to an import.
    fn find_kotlin_bare_call(
        &mut self,
        mut operation_resolution: OperationResolution,
        call_name: FactId,
        argument_count: Option<u8>,
    ) -> OperationResolution {
        // read a capitalized name as a constructor if the name stands for a type
        let link_index = self.file_scope.link_index;
        if starts_with_uppercase(link_index.name_table.text(call_name)) {
            let construction_resolution = self.find_construction(call_name);
            if construction_resolution.is_construction {
                return construction_resolution;
            }
        }

        // find the top-level function that any other name stands for
        let resolved_callable = self.file_scope.resolve_callable(call_name).clone();
        operation_resolution.outside_function = resolved_callable.outside_name;
        self.set_callable(
            &mut operation_resolution,
            &resolved_callable.declared_names,
            call_name,
            WantedMember::Method { argument_count },
        );
        operation_resolution
    }

    /// Finds the member that a capitalized name with no receiver reads. A Java file reads a field that the file
    /// imports with `static`. A Kotlin file reads a top-level property of another file.
    pub(crate) fn find_named_member(&mut self, member_name: FactId) -> Option<FoundMember> {
        if self.file_scope.file_facts.is_kotlin() {
            let member_lookup = MemberLookup {
                receiver_type: ValueType::NONE,
                member_name,
                is_own: true,
            };
            return self.find_read(member_lookup).found_member;
        }
        let owner_type = self.file_scope.resolve_static_owner(member_name);
        self.find_member(MemberLookup::on_value(owner_type, member_name), WantedMember::Field)
    }
}
