//! Finds what an operation of one Swift file calls, reads or makes, in the compiler's order: a member of the value's
//! type and of the types above it, a function or a variable outside every type, and then a member that an extension
//! adds to a type outside the repository. The labels of a call belong to the name: `load(id:)` is no `load(from:)`.

use crate::swift_syntax::INITIALIZER_NAME;
use crate::swift_syntax::argument_labels::fits_parameters;
use crate::typed_languages::declared_names::{DeclaredKind, DeclaredName, list_declaring_files};
use crate::typed_languages::facts::{FactId, NO_FACT, OperationFact, OperationKind, UNKNOWN_EXPRESSION};
use crate::typed_languages::project_types::{FoundMember, MEMBER_CONSTANT, MEMBER_PRIVATE, MEMBER_STATIC, TypeMember};
use crate::typed_languages::value_types::ValueType;
use crate::typed_languages::value_typing::{FileTyping, MemberLookup, OperationResolution};

/// Names the function of a type that a call of one of its values calls.
const CALLED_VALUE_FUNCTION: &str = "callAsFunction";

/// Lists the marks before the name of a property that has a wrapper. They lead to the wrapper itself.
const WRAPPER_MARKS: [char; 2] = ['$', '_'];

/// Says which members of a name an operation can use.
#[derive(Clone, Copy)]
pub(super) enum WantedName<'labels> {
    /// Wants a property or a variable.
    Property,
    /// Wants a function that a call with these labels can call.
    Function(&'labels str),
    /// Wants a function that gets a value for each parameter from a call with these labels.
    FilledFunction(&'labels str),
    /// Wants every function, whatever its labels are.
    AnyFunction,
}

impl WantedName<'_> {
    /// Leaves out the functions with a parameter that the call leaves out.
    pub(super) fn to_filled(self) -> Self {
        match self {
            Self::Function(call_labels) => Self::FilledFunction(call_labels),
            _ => self,
        }
    }

    /// Returns the labels of the call.
    pub(super) fn labels(&self) -> Option<&str> {
        match self {
            Self::Function(call_labels) | Self::FilledFunction(call_labels) => Some(*call_labels),
            _ => None,
        }
    }

    /// Says whether a member with some parameters is wanted. A property has none.
    pub(super) fn takes(self, parameter_labels: Option<&str>) -> bool {
        match self {
            Self::Property => parameter_labels.is_none(),
            Self::AnyFunction => parameter_labels.is_some(),
            Self::Function(call_labels) => {
                parameter_labels.is_some_and(|parameter_labels| fits_parameters(call_labels, parameter_labels))
            }
            Self::FilledFunction(call_labels) => parameter_labels.is_some_and(|parameter_labels| {
                fits_parameters(call_labels, parameter_labels)
                    && call_labels.matches(':').count() >= parameter_labels.matches(':').count()
            }),
        }
    }
}

impl FileTyping<'_, '_> {
    /// Finds the function that a call names and what the call returns.
    pub(crate) fn find_swift_call(
        &mut self,
        member_lookup: MemberLookup,
        operation_fact: &OperationFact,
    ) -> OperationResolution {
        let link_index = self.link_index();
        let mut operation_resolution = OperationResolution::new(member_lookup.receiver_type);
        let wanted_name = WantedName::Function(link_index.name_table.text(operation_fact.labels));
        let is_bare = operation_fact.kind == OperationKind::BareCall;

        // 1. a function of the value's type. 2. one outside every type. 3. one of an extension
        if let Some(found_member) = self.find_swift_member(member_lookup, wanted_name) {
            self.set_called_member(&mut operation_resolution, found_member);
        } else if let Some(found_field) = self.find_swift_member(member_lookup, WantedName::Property) {
            self.set_called_property(&mut operation_resolution, found_field, wanted_name);
            return operation_resolution;
        } else if is_bare && self.set_swift_global(&mut operation_resolution, member_lookup.member_name, wanted_name) {
            // the file sees such a function, even if no single one settles the name
        } else if let Some(found_member) = self.find_outside_function(member_lookup, operation_fact) {
            self.set_called_member(&mut operation_resolution, found_member);
        } else {
            // a few types have a name in lower case
            let made_value = if is_bare {
                self.find_swift_construction(operation_fact)
            } else {
                operation_resolution
            };
            if made_value.is_construction && made_value.call_file != NO_FACT {
                return made_value;
            }

            // 4. a function of a type outside the repository
            let first_argument = self.file_facts().list_arguments(operation_fact).first().copied();
            let argument_type =
                first_argument.map_or(ValueType::NONE, |first_argument| self.find_known_type(first_argument));
            operation_resolution.value_type = link_index.linked_rules.swift_value_lists.find_result(
                member_lookup.receiver_type,
                member_lookup.member_name,
                argument_type,
            );
        }

        // `decode(Order.self, from: data)` returns an order, or a list of them
        self.set_named_result(&mut operation_resolution, operation_fact.type_argument);
        operation_resolution
    }

    /// Gives a call of a property what the property's function returns.
    fn set_called_property(
        &self,
        operation_resolution: &mut OperationResolution,
        found_field: FoundMember,
        wanted_name: WantedName<'_>,
    ) {
        // the type of a function lists what the function returns and what it gets
        let field_type = found_field.type_member.value_type;
        if field_type.base_type.is_none() && field_type.argument_count > 1 {
            operation_resolution.value_type = ValueType::of(field_type.argument_type);
            return;
        }

        // a type can say what a call of its values does
        let name_table = &self.file_scope.link_index.name_table;
        let called_function = name_table.find(CALLED_VALUE_FUNCTION).and_then(|function_name| {
            self.find_swift_member(MemberLookup::on_value(field_type, function_name), wanted_name)
        });
        if let Some(called_function) = called_function {
            self.set_called_member(operation_resolution, called_function);
        } else if found_field.type_member.flags & MEMBER_CONSTANT != 0 {
            // the case of an enum with values makes one more value of the enum
            operation_resolution.value_type = field_type;
        }
    }

    /// Puts the type that a call names as an argument in the place of a type that only the call knows.
    fn set_named_result(&mut self, operation_resolution: &mut OperationResolution, type_argument: FactId) {
        let result_type = operation_resolution.value_type;
        if type_argument == NO_FACT || result_type.base_type.to_project().is_some() {
            return;
        }

        // take the type that the call names, as `decode(Order.self, from: data)` does
        let named_type = self.file_scope.type_of_written(type_argument);
        if named_type.is_none() || result_type.argument_type.to_project().is_some() {
            return;
        }
        operation_resolution.value_type = if result_type.argument_count == 1 {
            ValueType {
                argument_type: named_type.base_type,
                ..result_type
            }
        } else {
            named_type
        };
    }

    /// Finds the property, the variable or the type that a read names.
    pub(crate) fn find_swift_read(&mut self, member_lookup: MemberLookup) -> OperationResolution {
        let MemberLookup {
            receiver_type,
            member_name,
            is_own,
        } = member_lookup;
        let link_index = self.link_index();
        let mut operation_resolution = OperationResolution::new(receiver_type);

        // 1. a property of the value's type. the wrapper of a property has a mark before the property's name
        if let Some(found_member) = self.find_swift_member(member_lookup, WantedName::Property) {
            operation_resolution.set_member(found_member);
            return operation_resolution;
        }
        let name_text = link_index.name_table.text(member_name);
        let wrapped_name = name_text.strip_prefix(WRAPPER_MARKS);
        if let Some(wrapped_name) = wrapped_name.and_then(|wrapped_name| link_index.name_table.find(wrapped_name)) {
            let wrapped_lookup = MemberLookup {
                member_name: wrapped_name,
                ..member_lookup
            };
            if let Some(found_member) = self.find_swift_member(wrapped_lookup, WantedName::Property) {
                operation_resolution.set_member(found_member);
                return operation_resolution;
            }
        }

        // 2. a variable outside every type. 3. a type inside the type before the name
        if is_own && self.set_swift_global(&mut operation_resolution, member_name, WantedName::Property) {
            return operation_resolution;
        }

        // read a type inside the type that stands before it
        if receiver_type.is_type_name
            && let Some(outer_type) = receiver_type.base_type.to_project()
        {
            let inner_type = self
                .file_scope
                .find_nested_swift_type(outer_type, member_name)
                .base_type;

            // return it as the name of a type
            if !inner_type.is_none() {
                operation_resolution.value_type = ValueType::type_name(inner_type);
                return operation_resolution;
            }
        }

        // 4. a property that an extension adds, or one of a type outside the repository
        let outside_member = self.find_outside_member(member_lookup, WantedName::Property);
        if let Some(outside_member) = outside_member.filter(|outside_member| !outside_member.is_open) {
            operation_resolution.set_member(outside_member.found_member);
        } else {
            // Use the value rule only when no declaration supplies the result.
            let value_lists = &link_index.linked_rules.swift_value_lists;
            operation_resolution.value_type = value_lists.find_result(receiver_type, member_name, ValueType::NONE);
        }
        operation_resolution
    }

    /// Finds what a call of a type's name makes. The map records the call under the type's own name, and under the
    /// file of the initializer that the labels fit.
    pub(crate) fn find_swift_construction(&mut self, operation_fact: &OperationFact) -> OperationResolution {
        let link_index = self.link_index();
        let wanted_name = WantedName::Function(link_index.name_table.text(operation_fact.labels));

        // find the made type by its name, or by the type that the code expects
        let mut operation_resolution =
            if operation_fact.receiver == UNKNOWN_EXPRESSION || operation_fact.kind == OperationKind::BareCall {
                self.find_construction(operation_fact.name)
            } else {
                self.find_expected_construction(operation_fact.receiver)
            };
        let made_type = operation_resolution.value_type.base_type.to_project();
        let Some(made_type) = made_type.filter(|_| operation_resolution.call_file != NO_FACT) else {
            // a function can start in upper case too, and an extension can add an initializer to a type outside the
            // repository
            if made_type.is_none()
                && !self.set_swift_global(&mut operation_resolution, operation_fact.name, wanted_name)
            {
                self.set_added_initializer(&mut operation_resolution, operation_fact);
            }
            return operation_resolution;
        };

        // an extension in another file can hold the initializer
        let initializer_name = link_index.name_table.find(INITIALIZER_NAME).unwrap_or(NO_FACT);
        let project_types = &link_index.project_types;
        let type_parts = project_types.list_type_parts(made_type).into_iter();
        let mut found_initializers = type_parts.filter(|type_part| {
            self.find_member_of_type(*type_part, initializer_name, wanted_name)
                .is_some()
        });

        // lead to the file of the part that declares the initializer
        if let Some(type_part) = found_initializers
            .next()
            .and_then(|type_part| project_types.get(type_part))
        {
            operation_resolution.call_file = type_part.file_id;
        }
        operation_resolution
    }

    /// Finds what `.init(id: id)` makes, by a value of the type that the code around the call expects.
    fn find_expected_construction(&mut self, expected_value: FactId) -> OperationResolution {
        let mut operation_resolution = OperationResolution::new(ValueType::NONE);
        let expected_type = self.find_known_type(expected_value);
        if expected_type.base_type.is_none() {
            return operation_resolution;
        }
        operation_resolution.is_construction = true;
        operation_resolution.value_type = ValueType {
            is_type_name: false,
            ..expected_type
        };

        // record the call under the type's own name, as every other new object of the type
        let link_index = self.link_index();
        let made_type = expected_type.base_type.to_project();
        if let Some(project_type) = made_type.and_then(|made_type| link_index.project_types.get(made_type)) {
            operation_resolution.call_name = link_index.to_called_name(project_type.name);
            operation_resolution.call_file = project_type.file_id;
        }
        operation_resolution
    }

    /// Returns the type of a value that is typed already, or no type.
    pub(super) fn find_known_type(&mut self, expression_id: FactId) -> ValueType {
        self.type_of(expression_id)
    }

    /// Finds the first member of one declaration that an operation can use. A private one counts only in its own file.
    fn find_member_of_type(
        &self,
        type_id: u32,
        member_name: FactId,
        wanted_name: WantedName<'_>,
    ) -> Option<TypeMember> {
        self.list_wanted_members(type_id, member_name, wanted_name).next()
    }

    /// Lists the members of one declaration that an operation can use.
    pub(super) fn list_wanted_members<'typing>(
        &'typing self,
        type_id: u32,
        member_name: FactId,
        wanted_name: WantedName<'typing>,
    ) -> impl Iterator<Item = TypeMember> + 'typing {
        let link_index = self.file_scope.link_index;
        let declaring_file = link_index
            .project_types
            .get(type_id)
            .map(|project_type| project_type.file_id);
        let is_own_file = declaring_file == Some(self.file_scope.file_id);

        // leave out the members with other labels
        let named_members = link_index.project_types.list_members(type_id, member_name).iter();
        named_members
            .filter(move |type_member| {
                let parameter_labels = type_member.is_method().then(|| {
                    let labels_name = link_index.swift_names.signatures.to_labels(type_member.labels);
                    link_index.name_table.text(labels_name)
                });

                // keep a private member for its own file
                wanted_name.takes(parameter_labels) && (is_own_file || type_member.flags & MEMBER_PRIVATE == 0)
            })
            .copied()
    }

    /// Finds a member of the value's type or of a type above it. Code inside a type can also name the members of the
    /// types around it.
    pub(super) fn find_swift_member(
        &self,
        member_lookup: MemberLookup,
        wanted_name: WantedName<'_>,
    ) -> Option<FoundMember> {
        let project_types = &self.file_scope.link_index.project_types;
        let wants_static = member_lookup.receiver_type.is_type_name;
        for owner_type in self.list_owner_types(member_lookup) {
            let mut first_found = None;
            for owner_id in project_types.list_lineage(owner_type) {
                for type_member in self.list_wanted_members(owner_id, member_lookup.member_name, wanted_name) {
                    // a type's name leads to a member of the type itself, and a value to one of its values
                    let found_member = FoundMember { type_member, owner_id };
                    let is_static = type_member.flags & MEMBER_STATIC != 0;
                    if member_lookup.is_own || is_static == wants_static {
                        return Some(found_member);
                    }

                    // remember the first other one in case none fits better
                    first_found = first_found.or(Some(found_member));
                }
            }

            // the nearest type of the lineage wins
            if first_found.is_some() {
                return first_found;
            }
        }
        None
    }

    /// Gives an operation the function or the variable outside every type that a name stands for. Returns whether the
    /// file sees one. The file references each file of several ones.
    fn set_swift_global(
        &mut self,
        operation_resolution: &mut OperationResolution,
        own_name: FactId,
        wanted_name: WantedName<'_>,
    ) -> bool {
        // the file's own ones come first, the private ones too
        let link_index = self.link_index();
        let own_top_level = self.file_scope.facade_type();
        if own_top_level != NO_FACT
            && let Some(type_member) = self.find_member_of_type(own_top_level, own_name, wanted_name)
        {
            self.set_found_member(operation_resolution, type_member, own_top_level);
            return true;
        }

        // take the ones of the file's modules and then those of an imported module
        let wanted_kind = match wanted_name {
            WantedName::Property => DeclaredKind::Property,
            _ => DeclaredKind::Function,
        };
        let is_wanted = |declared_name: &DeclaredName| {
            declared_name.kind == wanted_kind
                && self
                    .find_member_of_type(declared_name.type_id, own_name, wanted_name)
                    .is_some()
        };
        let visible_names = link_index.swift_names.find_visible_names(
            &link_index.declared_names,
            self.file_scope.file_id,
            own_name,
            is_wanted,
        );
        if visible_names.declared_names.is_empty() {
            return false;
        }

        // the declaration of the most targets settles the name. the file references each file of several ones
        let declaring_files = list_declaring_files(&visible_names.declared_names);
        let mut settled_members = visible_names.settled_names.iter().filter_map(|declared_name| {
            let type_member = self.find_member_of_type(declared_name.type_id, own_name, wanted_name)?;
            Some((type_member, declared_name.type_id))
        });
        let settled_member = settled_members.next();
        drop(settled_members);

        // take the member of a type that the file sees
        if let Some((type_member, owner_id)) = settled_member {
            self.set_found_member(operation_resolution, type_member, owner_id);
        }

        // keep every declaring file as a candidate if the name stays open
        if settled_member.is_none() || declaring_files.len() > 1 {
            self.candidate_files.extend(declaring_files);
        }
        true
    }

    /// Lists the top levels of the files whose functions a name can mean: the file's own one, or else those that the
    /// modules of the file settle.
    pub(super) fn list_global_types(&self, function_name: FactId) -> Vec<u32> {
        let link_index = self.file_scope.link_index;

        // the functions of the own file come first
        let own_top_level = self.file_scope.facade_type();
        let is_own = own_top_level != NO_FACT
            && self
                .find_member_of_type(own_top_level, function_name, WantedName::AnyFunction)
                .is_some();
        if is_own {
            return vec![own_top_level];
        }

        // look through the other files that this one sees
        let visible_names = link_index.swift_names.find_visible_names(
            &link_index.declared_names,
            self.file_scope.file_id,
            function_name,
            |declared_name| declared_name.kind == DeclaredKind::Function,
        );
        let settled_names = visible_names.settled_names.iter();
        settled_names.map(|declared_name| declared_name.type_id).collect()
    }

    /// Gives an operation the member that it uses. The map records only a call.
    fn set_found_member(&self, operation_resolution: &mut OperationResolution, type_member: TypeMember, owner_id: u32) {
        let found_member = FoundMember { type_member, owner_id };

        // a method is called, and a property is read
        if type_member.is_method() {
            self.set_called_member(operation_resolution, found_member);
        } else {
            operation_resolution.set_member(found_member);
        }
    }
}
