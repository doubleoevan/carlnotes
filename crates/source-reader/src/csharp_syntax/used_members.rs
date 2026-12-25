//! Finds what an operation of one C# file calls or reads, in the compiler's order: a member of the value's type and of
//! its base types, then a static member that a using brings in, then an extension method, then what a rule file lists
//! for a type outside the repository.

use crate::csharp_syntax::full_type_names::MAXIMUM_NAME_PARTS;
use crate::csharp_syntax::project_names::NAMESPACE_PART;
use crate::typed_languages::facts::{Expression, FactId, NO_FACT};
use crate::typed_languages::project_types::WantedMember;
use crate::typed_languages::value_types::{TypeRef, ValueType};
use crate::typed_languages::value_typing::{FileTyping, MemberLookup, OperationResolution};

/// Holds one call of a C# file.
#[derive(Clone, Copy)]
pub(crate) struct CSharpCall {
    /// Holds the called name and the type of the value before it.
    pub(crate) member_lookup: MemberLookup,
    /// Marks the value before the called name.
    pub(crate) receiver_id: FactId,
    /// Marks a call with no value before the called name.
    pub(crate) is_bare: bool,
    /// Counts the arguments, or nothing for a call with more arguments than its operation keeps.
    pub(crate) argument_count: Option<u8>,
    /// Marks the first written type between the angle brackets.
    pub(crate) type_argument: FactId,
}

impl FileTyping<'_, '_> {
    /// Finds the method that a call names and what the call returns.
    pub(crate) fn find_csharp_call(&mut self, csharp_call: CSharpCall) -> OperationResolution {
        let mut operation_resolution = self.find_called_method(csharp_call);
        let Some(found_member) = operation_resolution.found_member else {
            return operation_resolution;
        };

        // the value before the name says what the type parameter of its type stands for. the call can write what the
        // one of the method stands for, as in `Load<Order>()`
        let value_type_lists = &self.link_index().linked_rules.value_type_lists;
        let type_argument = self.find_type_argument(operation_resolution.receiver_type, found_member.owner_id);
        let method_argument = self.file_scope.type_of_written(csharp_call.type_argument);

        // put both types into what the method returns
        operation_resolution.value_type = operation_resolution
            .value_type
            .replace_type_parameter(value_type_lists.type_parameter, type_argument)
            .replace_type_parameter(value_type_lists.method_parameter, method_argument);
        operation_resolution
    }

    /// Finds the method that a call names and the type that the method declares for what it returns.
    fn find_called_method(&mut self, csharp_call: CSharpCall) -> OperationResolution {
        let CSharpCall {
            member_lookup,
            is_bare,
            argument_count,
            ..
        } = csharp_call;
        let MemberLookup {
            receiver_type,
            member_name,
            ..
        } = member_lookup;
        let mut operation_resolution = OperationResolution::new(receiver_type);
        let wanted_method = WantedMember::CSharpMethod { argument_count };

        // a task has the members of its own type and none of the type that it yields
        if !receiver_type.is_task {
            // 1. a function inside a function of the file. the map records no call for it
            if is_bare && let Some(return_type) = self.find_local_function(member_name) {
                operation_resolution.value_type = return_type;
                return operation_resolution;
            }

            // 2. a method of the value's type, of one of its parts or of a base type
            if let Some(found_member) = self.find_member(member_lookup, wanted_method) {
                self.set_called_member(&mut operation_resolution, found_member);
                self.set_alias_file(&mut operation_resolution, csharp_call.receiver_id);
                return operation_resolution;
            }

            // a method that only a file of another part of a split read declares, or an extension method on such a
            // value
            if self.has_unread_members(member_lookup) {
                operation_resolution.value_type = ValueType::UNREAD;
                if !is_bare {
                    self.add_unread_extensions(member_name);
                }
                return operation_resolution;
            }

            // 3. a static method that a using brings in
            if is_bare && self.set_static_method(&mut operation_resolution, member_name, wanted_method) {
                return operation_resolution;
            }
        }

        // 4. an extension method that one visible file declares. only a value has any
        if !is_bare
            && !self.is_type_receiver(receiver_type, csharp_call.receiver_id)
            && self.set_extension_method(&mut operation_resolution, csharp_call)
        {
            return operation_resolution;
        }

        // 5. a method of a type outside the repository
        operation_resolution.value_type = self.find_outside_result(csharp_call);
        operation_resolution
    }

    /// Says whether the code before a called name is a type, as in `string.IsNullOrEmpty(name)`. A name that leads
    /// nowhere is one too, unless the type around the code can inherit a member of the name from outside the
    /// repository.
    pub(super) fn is_type_receiver(&self, receiver_type: ValueType, receiver_id: FactId) -> bool {
        if receiver_type.is_type_name {
            return true;
        }

        // a longer name counts only if it starts with the type around the code
        let file_facts = self.file_facts();
        let Expression::Member { receiver_id, .. } = file_facts.expression(receiver_id) else {
            return matches!(file_facts.expression(receiver_id), Expression::TypeName(_));
        };
        let Expression::Own(own_type) = file_facts.expression(receiver_id) else {
            return false;
        };

        // another part of that type or a type above it can have the member
        let can_have_unseen_member = file_facts.types.get(own_type as usize).is_some_and(|type_fact| {
            type_fact.is_partial || {
                let own_value_type = ValueType::of(TypeRef::project(self.file_scope.to_type_id(own_type)));
                !self.list_outside_names(own_value_type).is_empty()
            }
        });
        receiver_type.is_none() && !can_have_unseen_member
    }

    /// Returns what a function inside a function of the file returns.
    fn find_local_function(&mut self, function_name: FactId) -> Option<ValueType> {
        let function_index = *self.file_scope.visible_names.local_functions.get(&function_name)?;
        let return_type = self.file_facts().functions.get(function_index)?.return_type;
        Some(self.file_scope.type_of_written(return_type))
    }

    /// Records a static call through the alias of another file under that file.
    fn set_alias_file(&mut self, operation_resolution: &mut OperationResolution, receiver_id: FactId) {
        if !operation_resolution.receiver_type.is_type_name || operation_resolution.call_file == NO_FACT {
            return;
        }
        let written_name = match self.file_facts().expression(receiver_id) {
            Expression::Member {
                receiver_id,
                member_name,
            } if matches!(self.file_facts().expression(receiver_id), Expression::Own(_)) => member_name,
            Expression::TypeName(type_name) => type_name,
            _ => return,
        };
        let alias_file = self.file_scope.resolve_type(written_name).alias_file;
        if alias_file != NO_FACT {
            operation_resolution.call_file = alias_file;
        }
    }

    /// Returns the type that stands for a type parameter in a member of a value: the first type argument of the value's
    /// type, or the first one that the type gives a base type of the repository, as in `Orders : Repository<Order>`.
    fn find_type_argument(&self, value_type: ValueType, owner_id: u32) -> ValueType {
        if value_type.argument_count > 0 {
            return ValueType::of(value_type.argument_type);
        }

        // the code of a type cannot know what its own type parameter stands for
        let project_types = &self.link_index().project_types;
        let Some(type_id) = value_type.base_type.to_project() else {
            return ValueType::NONE;
        };
        if project_types.to_first_type_part(owner_id) == project_types.to_first_type_part(type_id) {
            return ValueType::NONE;
        }

        // take the argument that a type below the owner writes for it
        let type_lineage = project_types.list_lineage(type_id).into_iter();
        let supertype_with_argument = type_lineage
            .flat_map(|lineage_type| project_types.list_supertypes(lineage_type))
            .find(|known_supertype| {
                known_supertype.base_type.to_project().is_some() && !known_supertype.argument_type.is_none()
            });

        // a parameter that no type fills has no known type
        supertype_with_argument.map_or(ValueType::NONE, |known_supertype| {
            ValueType::of(known_supertype.argument_type)
        })
    }

    /// Finds the field, the property or the type that a read names and the type of what it reads.
    pub(crate) fn find_csharp_read(&mut self, member_lookup: MemberLookup, receiver_id: FactId) -> OperationResolution {
        let MemberLookup {
            receiver_type,
            member_name,
            is_own,
        } = member_lookup;
        let mut operation_resolution = OperationResolution::new(receiver_type);
        if receiver_type.is_task {
            operation_resolution.value_type = self.find_task_result(receiver_type, member_name);
            return operation_resolution;
        }

        // 1. a field or a property of the value's type, of one of its parts or of a base type
        if let Some(found_member) = self.find_member(member_lookup, WantedMember::Field) {
            operation_resolution.set_member(found_member);

            // put the type argument of the value in the place of the declaring type's own type parameter
            let type_parameter = self.link_index().linked_rules.value_type_lists.type_parameter;
            let type_argument = self.find_type_argument(receiver_type, found_member.owner_id);
            operation_resolution.value_type = operation_resolution
                .value_type
                .replace_type_parameter(type_parameter, type_argument);
            return operation_resolution;
        }

        // 2. a member of a base type outside the repository, then a type, for a name with no value before it. a static
        // field that a using brings in comes last
        let has_unread_members = self.has_unread_members(member_lookup);
        if is_own {
            if let Some(member_type) = self.find_member_type(receiver_type, member_name) {
                operation_resolution.value_type = member_type;
                return operation_resolution;
            }

            // ponytail: a property of an unread base class reads as the type of the same name. keep the names of the
            // members in the scan if a split read ever gets a wrong candidate from one
            let named_type = self.file_scope.type_of_name(member_name).base_type;
            if !named_type.is_none() {
                operation_resolution.value_type = ValueType::type_name(named_type);
            } else if has_unread_members {
                operation_resolution.value_type = ValueType::UNREAD;
            } else {
                // a `using static` can bring a field in
                self.set_static_field(&mut operation_resolution, member_name);
            }
            return operation_resolution;
        }

        // 3. a type that the type before the name nests, or a static member of a type outside the repository
        if receiver_type.is_type_name {
            let nested_type = self.find_nested_name(receiver_type.base_type, member_name);
            let static_type = if has_unread_members {
                Some(ValueType::UNREAD)
            } else {
                self.find_member_type(receiver_type, member_name)
            };

            // take the nested type first
            operation_resolution.value_type = static_type.filter(|_| nested_type.is_none()).unwrap_or(nested_type);
            return operation_resolution;
        }

        // 4. what a value outside the repository holds. 5. a type behind its namespace. 6. an extension property
        operation_resolution.value_type = if let Some(member_type) = self.find_member_type(receiver_type, member_name) {
            member_type
        } else if has_unread_members {
            ValueType::UNREAD
        } else if receiver_type.is_none() {
            // the name before it can be a namespace
            self.find_dotted_name(receiver_id, member_name)
        } else if self.set_extension_property(&mut operation_resolution, member_name) {
            return operation_resolution;
        } else {
            self.find_list_call_type(receiver_type, member_name)
        };
        operation_resolution
    }

    /// Finds the type that a type nests under a name.
    fn find_nested_name(&self, outer_type: TypeRef, nested_name: FactId) -> ValueType {
        let link_index = self.link_index();
        if let Some(type_id) = outer_type.to_project() {
            let nested_type = link_index.project_types.find_nested(type_id, nested_name);
            return nested_type.map_or(ValueType::NONE, |nested_type| {
                ValueType::type_name(TypeRef::project(nested_type))
            });
        }

        // a type outside the repository nests a type only if a rule lists its full name
        let nested_text = link_index.name_table.text(nested_name);
        let outside_name = outer_type.to_outside().map_or(NO_FACT, |outside_name| {
            self.file_scope.to_outside_type_name(outside_name, nested_text)
        });

        // most names lead to no such type
        if outside_name == NO_FACT {
            ValueType::NONE
        } else {
            ValueType::type_name(TypeRef::outside(outside_name))
        }
    }

    /// Finds the type that a name with its namespace before it stands for, such as `System.IO.File`.
    fn find_dotted_name(&mut self, receiver_id: FactId, last_name: FactId) -> ValueType {
        let (link_index, file_facts) = (self.link_index(), self.file_facts());
        let mut dotted_names = vec![last_name];
        let mut current_id = receiver_id;
        while let Expression::Member {
            receiver_id,
            member_name,
        } = file_facts.expression(current_id)
        {
            if dotted_names.len() == MAXIMUM_NAME_PARTS {
                return ValueType::NONE;
            }
            dotted_names.push(member_name);
            current_id = receiver_id;
        }

        // only the first part of a namespace starts such a name
        let first_name = dotted_names.last().copied().unwrap_or(NO_FACT);
        let starts_with_namespace = matches!(file_facts.expression(current_id), Expression::Own(_))
            && link_index.project_names.has_mark(first_name, NAMESPACE_PART);
        if !starts_with_namespace {
            return ValueType::NONE;
        }

        // join the names in the order of the code
        let name_texts: Vec<&str> = dotted_names
            .iter()
            .rev()
            .map(|dotted_name| link_index.name_table.text(*dotted_name))
            .collect();

        // find the type that they lead to
        let named_type = self.file_scope.find_dotted_type(&name_texts.join("."));
        if named_type.value_type.base_type.is_none() {
            ValueType::NONE
        } else {
            ValueType::type_name(named_type.value_type.base_type)
        }
    }
}
