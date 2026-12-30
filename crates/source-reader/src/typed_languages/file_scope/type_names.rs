//! Keeps the type that each written name of a file stands for.

use crate::csharp_syntax::project_names::NAMESPACE_NAME;
use crate::typed_languages::MAXIMUM_TYPE_DEPTH;
use crate::typed_languages::declared_names::{DeclaredKind, DeclaredName, FileId, list_declaring_files};
use crate::typed_languages::facts::{ARRAY_TYPE_NAME, FactId, NO_FACT};
use crate::typed_languages::file_scope::{FileScope, NameResolution, ResolutionKind, ResolvedType, WantedDeclaration};
use crate::typed_languages::value_types::{TypeRef, ValueType};

/// Lists the C# names of the type that every other type extends.
const OBJECT_TYPE_NAMES: [&str; 3] = ["object", "Object", "System.Object"];

impl<'paths> FileScope<'_, 'paths> {
    /// Finds the type that a written name stands for. The name can be dotted.
    pub fn resolve_type(&mut self, written_name: FactId) -> &ResolvedType<'paths> {
        // resolve the name once
        if !self.resolved_types.contains_key(&written_name) {
            let resolved_type = if self.file_facts.is_csharp() {
                self.find_csharp_type(written_name)
            } else if self.file_facts.is_swift() {
                self.find_swift_type(written_name)
            } else {
                self.find_type(written_name)
            };

            // keep the answer for the next time
            self.resolved_types.insert(written_name, resolved_type);
        }

        // return the kept type
        static NO_TYPE: ResolvedType<'static> = ResolvedType {
            value_type: ValueType::NONE,
            file_ids: Vec::new(),
            outside_paths: Vec::new(),
            alias_file: NO_FACT,
            using_file: NO_FACT,
        };
        self.resolved_types.get(&written_name).unwrap_or(&NO_TYPE)
    }

    /// Returns the type that a written name stands for, with no declaring files.
    pub fn type_of_name(&mut self, written_name: FactId) -> ValueType {
        self.resolve_type(written_name).value_type
    }

    /// Returns the type of a written type with its first type argument. An array holds elements of its one argument.
    pub fn type_of_written(&mut self, written_type_id: FactId) -> ValueType {
        self.find_written_type(written_type_id, MAXIMUM_TYPE_DEPTH)
    }

    /// Resolves a written type and then its first argument, down to a fixed depth.
    fn find_written_type(&mut self, written_type_id: FactId, remaining_depth: usize) -> ValueType {
        let written_type_index = written_type_id as usize;
        if let Some(Some(value_type)) = self.written_types.get(written_type_index) {
            return *value_type;
        }
        let Some(written_type) = self.file_facts.written_types.get(written_type_index) else {
            return ValueType::NONE;
        };

        // resolve the first argument before the type itself. an array is nothing but its element type
        let argument_value = match written_type.arguments.first() {
            Some(argument_id) if remaining_depth > 0 => self.find_written_type(*argument_id, remaining_depth - 1),
            _ => ValueType::NONE,
        };

        // a list of C# tasks holds no values of the type that the tasks yield
        let first_argument = if argument_value.is_task {
            TypeRef::NONE
        } else {
            argument_value.base_type
        };

        // look an array up by its elements and any other type by its name
        let mut value_type = if self.link_index.name_table.text(written_type.name) == ARRAY_TYPE_NAME {
            ValueType::elements_of(first_argument)
        } else {
            self.type_of_name(written_type.name)
        };

        // a type alias brings its own arguments. the arguments that the code writes replace them. a class that no
        // file and no rule names still holds the elements that its one argument names
        if !written_type.arguments.is_empty() {
            value_type.argument_type = first_argument;
            value_type.argument_count = u8::try_from(written_type.arguments.len()).unwrap_or(u8::MAX);
        }

        if value_type.base_type.is_none() {
            value_type.base_type = self.find_unlisted_type(written_type.name);
        }

        // a C# task is what it yields, once the code waits for it
        let outside_name = value_type.base_type.to_outside();
        if outside_name.is_some_and(|type_name| self.link_index.linked_rules.value_type_lists.is_task_type(type_name)) {
            value_type = argument_value.to_task();
        }

        // keep the type for the next lookup
        if let Some(kept_type) = self.written_types.get_mut(written_type_index) {
            *kept_type = Some(value_type);
        }
        value_type
    }

    /// Returns a C# type by its written name if no file declares the type and no rule lists it. Returns nothing for
    /// `object`, because such a value can be of any type, and nothing for a name that a using gives to a namespace.
    pub(crate) fn find_unlisted_type(&mut self, written_name: FactId) -> TypeRef {
        let link_index = self.link_index;
        if self.file_facts.is_swift() {
            return self.find_outside_swift_type(written_name);
        }

        // a C# name counts only if no file of the read declares it
        let is_unlisted = self.file_facts.is_csharp()
            && !OBJECT_TYPE_NAMES.contains(&link_index.name_table.text(written_name))
            && !link_index.project_names.has_mark(written_name, NAMESPACE_NAME)
            && self.resolve_type(written_name).file_ids.is_empty();

        // keep the name as the type
        if is_unlisted {
            TypeRef::outside(written_name)
        } else {
            TypeRef::NONE
        }
    }

    /// Reads a name's resolution as a type. `rest_text` holds the dotted names that the code writes after the name.
    pub(crate) fn to_resolved_type(
        &self,
        name_resolution: &NameResolution<'paths>,
        rest_text: &str,
    ) -> ResolvedType<'paths> {
        let mut resolved_type = ResolvedType::none();
        match name_resolution.kind {
            ResolutionKind::Declared | ResolutionKind::OutsideRead => {}
            ResolutionKind::Platform | ResolutionKind::Outside => {
                // a nested class of a class outside the selection has a type only if its full name is interned. a
                // rule lists that name or a file of the read writes it
                let outside_name = self.to_outside_type_name(name_resolution.outside_name, rest_text);
                resolved_type.value_type = ValueType::of(TypeRef::outside(outside_name));
                return resolved_type;
            }
            ResolutionKind::Unknown | ResolutionKind::Missing => return resolved_type,
        }

        // find the declarations of the name that are types
        let type_names: Vec<&DeclaredName> = name_resolution
            .declared_names
            .iter()
            .filter(|declared_name| WantedDeclaration::Types.takes(declared_name.kind))
            .collect();

        // list the files of the read that declare the type and the files outside the read that can
        resolved_type.file_ids = list_declaring_files(type_names.iter().copied());
        resolved_type.outside_paths.clone_from(&name_resolution.outside_paths);

        // settle the type only if one declaration and no file outside the read can supply it
        let [declared_name] = type_names.as_slice() else {
            return resolved_type;
        };
        if name_resolution.outside_paths.is_empty() {
            self.settle_declared_type(&mut resolved_type, declared_name, name_resolution, rest_text);
        }
        resolved_type
    }

    /// Names a class outside the selection, or the class that it nests under the names of `rest_text`.
    pub(crate) fn to_outside_type_name(&self, outside_name: FactId, rest_text: &str) -> FactId {
        if rest_text.is_empty() {
            return outside_name;
        }
        let nested_name = format!("{}.{rest_text}", self.link_index.name_table.text(outside_name));
        self.link_index.name_table.find(&nested_name).unwrap_or(NO_FACT)
    }

    /// Settles the type of a name that one file declares. The name is a type or one that it nests, a type alias, or the
    /// class of a Kotlin file's top level.
    fn settle_declared_type(
        &self,
        resolved_type: &mut ResolvedType<'paths>,
        declared_name: &DeclaredName,
        name_resolution: &NameResolution<'paths>,
        rest_text: &str,
    ) {
        // list the names after the declared name
        let link_index = self.link_index;
        let rest_names = rest_text
            .split('.')
            .filter(|rest_name| !rest_name.is_empty())
            .map(|rest_name| link_index.name_table.find(rest_name).unwrap_or(NO_FACT));
        let mut nested_names = name_resolution.rest_names.iter().copied().chain(rest_names);

        // follow the names from a type into the types that it nests
        let to_project_type = |type_id: u32| ValueType::of(TypeRef::project(type_id));
        if declared_name.kind == DeclaredKind::Type {
            let nested_type = self.find_nested_type(declared_name.type_id, nested_names);
            resolved_type.value_type = nested_type.map_or(ValueType::NONE, to_project_type);
            return;
        }

        // a type alias and the class of a Kotlin file's top level take no further name
        if nested_names.next().is_some() {
            return;
        }
        match declared_name.kind {
            DeclaredKind::TypeAlias => {
                resolved_type.alias_file = declared_name.file_id;
                resolved_type.value_type = self.find_aliased_type(declared_name.file_id, name_resolution.name);
            }
            DeclaredKind::Facade => resolved_type.value_type = to_project_type(declared_name.type_id),
            _ => {}
        }
    }

    /// Follows names from a type into the types that it nests. Returns nothing if a name is no nested type.
    fn find_nested_type(&self, type_id: u32, nested_names: impl Iterator<Item = FactId>) -> Option<u32> {
        let mut nested_type = type_id;
        for nested_name in nested_names {
            nested_type = self.link_index.project_types.find_nested(nested_type, nested_name)?;
        }
        Some(nested_type)
    }

    /// Returns the type that a Kotlin type alias or the alias of a C# using of a file names. The pass that reads the
    /// aliases themselves follows no alias.
    pub(crate) fn find_aliased_type(&self, alias_file: FileId, alias_name: FactId) -> ValueType {
        if !self.should_follow_aliases {
            return ValueType::NONE;
        }
        let aliased_type = self.link_index.aliased_types.get(&(alias_file, alias_name));
        aliased_type.copied().unwrap_or(ValueType::NONE)
    }
}
