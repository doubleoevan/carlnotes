//! Resolves the type names that one file writes, in the order that the parent module states.

use crate::jvm_syntax::MAXIMUM_TYPE_DEPTH;
use crate::jvm_syntax::declared_names::{DeclaredKind, DeclaredName, FileId, list_declaring_files};
use crate::jvm_syntax::fact_builder::starts_with_uppercase;
use crate::jvm_syntax::facts::{ARRAY_TYPE_NAME, FactId, NO_FACT};
use crate::jvm_syntax::file_scope::{
    FileScope, ImportKind, NameResolution, ResolutionKind, ResolvedType, WantedDeclaration,
};
use crate::jvm_syntax::value_types::{TypeRef, ValueType};

impl<'paths> FileScope<'_, 'paths> {
    /// Finds the type that a written name stands for. The name can be dotted.
    pub fn resolve_type(&mut self, written_name: FactId) -> &ResolvedType<'paths> {
        // resolve the name once
        if !self.resolved_types.contains_key(&written_name) {
            let resolved_type = self.find_type(written_name);
            self.resolved_types.insert(written_name, resolved_type);
        }

        // return the kept type
        static NO_TYPE: ResolvedType<'static> = ResolvedType {
            value_type: ValueType::NONE,
            file_ids: Vec::new(),
            outside_paths: Vec::new(),
            alias_file: NO_FACT,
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
        let written_place = written_type_id as usize;
        if let Some(Some(value_type)) = self.written_types.get(written_place) {
            return *value_type;
        }
        let Some(written_type) = self.file_facts.written_types.get(written_place) else {
            return ValueType::NONE;
        };

        // resolve the first argument before the type itself. an array is nothing but its element type
        let first_argument = match written_type.arguments.first() {
            Some(argument_id) if remaining_depth > 0 => {
                self.find_written_type(*argument_id, remaining_depth - 1).base_type
            }
            _ => TypeRef::NONE,
        };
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

        // keep the type for the next lookup
        if let Some(kept_type) = self.written_types.get_mut(written_place) {
            *kept_type = Some(value_type);
        }
        value_type
    }

    /// Resolves a written type name in the compiler's order.
    fn find_type(&mut self, written_name: FactId) -> ResolvedType<'paths> {
        let link_index = self.link_index;
        let written_text = link_index.name_table.text(written_name);
        if written_name == NO_FACT || written_text.is_empty() {
            return ResolvedType::none();
        }

        // split the first name from the names that follow it
        let (first_text, rest_text) = written_text.split_once('.').unwrap_or((written_text, ""));
        let first_name = if rest_text.is_empty() {
            Some(written_name)
        } else {
            link_index.name_table.find(first_text)
        };

        // try each step with the first name
        let settled_type = first_name.and_then(|first_name| self.find_named_type(first_name, first_text, rest_text));
        if let Some(resolved_type) = settled_type {
            return resolved_type;
        }

        // read a dotted name that no step settles as a full name
        if rest_text.is_empty() {
            return ResolvedType::none();
        }
        let name_resolution = self.resolve_full_name(written_text);
        self.to_resolved_type(&name_resolution, "")
    }

    /// Resolves the first name of a written type through the file's own types, its imports, its package, its
    /// wildcard imports and the default packages. Returns nothing if no step knows the name.
    fn find_named_type(
        &mut self,
        first_name: FactId,
        first_text: &str,
        rest_text: &str,
    ) -> Option<ResolvedType<'paths>> {
        // 1. a type or a type alias of the file itself
        if let Some(own_type) = self.find_own_type(first_name, rest_text) {
            return Some(own_type);
        }

        // 2. an explicit import
        if let Some(import_place) = self.list_named_imports(first_name, ImportKind::Name).first() {
            let import_resolution = self.resolve_import(*import_place).clone();
            return Some(self.read_imported_type(&import_resolution, first_name, rest_text));
        }

        // 3. the file's own package
        let package_name = self.file_facts.package_name;
        let package_text = self.link_index.name_table.text(package_name);
        let package_resolution = self.find_in_package(
            (Some(package_name), package_text),
            (Some(first_name), first_text),
            WantedDeclaration::Types,
        );
        if package_resolution.kind != ResolutionKind::Unknown {
            return Some(self.to_resolved_type(&package_resolution, rest_text));
        }

        // 4. a wildcard import. two wildcards that both supply the name leave it unresolved
        let mut wildcard_resolutions = self.list_wildcard_resolutions(first_name, first_text);
        if wildcard_resolutions.len() > 1 {
            return Some(ResolvedType::none());
        }
        if let Some(wildcard_resolution) = wildcard_resolutions.pop() {
            return Some(self.read_imported_type(&wildcard_resolution, first_name, rest_text));
        }

        // 5. the packages that the language imports by default
        let default_resolution = self.find_default_resolution(first_name)?;
        Some(self.to_resolved_type(&default_resolution, rest_text))
    }

    /// Resolves a name that the file itself declares as a type or as a type alias.
    fn find_own_type(&self, own_name: FactId, rest_text: &str) -> Option<ResolvedType<'paths>> {
        // read a type of the file with the nested types that follow its name
        if let Some(local_type) = self.local_types.get(&own_name).copied() {
            let local_resolution = NameResolution {
                kind: ResolutionKind::Declared,
                name: own_name,
                declared_names: vec![DeclaredName {
                    file_id: self.file_id,
                    kind: DeclaredKind::Type,
                    type_id: local_type,
                }],
                ..NameResolution::default()
            };
            return Some(self.to_resolved_type(&local_resolution, rest_text));
        }

        // find a type alias of the file by its name
        let mut type_aliases = self.file_facts.type_aliases.iter();
        if !type_aliases.any(|type_alias| type_alias.name == own_name) {
            return None;
        }

        // read the alias as the type that it names. an alias nests no type
        let mut resolved_type = ResolvedType::none();
        if rest_text.is_empty() {
            resolved_type.value_type = self.find_aliased_type(self.file_id, own_name);
        }
        Some(resolved_type)
    }

    /// Reads what an import supplies as a type and keeps the name that the file writes for a class outside the
    /// selection.
    fn read_imported_type(
        &mut self,
        import_resolution: &NameResolution<'paths>,
        bound_name: FactId,
        rest_text: &str,
    ) -> ResolvedType<'paths> {
        let resolved_type = self.to_resolved_type(import_resolution, rest_text);

        // keep the name that the file writes for a class outside the selection
        if import_resolution.kind == ResolutionKind::Outside
            && let Some(outside_name) = resolved_type.value_type.base_type.to_outside()
        {
            self.bound_names.entry(outside_name).or_insert(bound_name);
        }
        resolved_type
    }

    /// Lists what each wildcard import supplies for a name. An import supplies a type of a selected package, a nested
    /// type, or a listed class of a package outside the selection.
    fn list_wildcard_resolutions(&mut self, own_name: FactId, own_text: &str) -> Vec<NameResolution<'paths>> {
        let (link_index, file_facts) = (self.link_index, self.file_facts);
        let mut wildcard_resolutions = Vec::new();
        for import_place in self.list_wildcard_imports(ImportKind::Name) {
            let Some(jvm_import) = file_facts.imports.get(import_place) else {
                continue;
            };

            // a wildcard of a package supplies the package's types
            let package_text = link_index.name_table.text(jvm_import.name);
            let package_resolution = self.find_in_package(
                (Some(jvm_import.name), package_text),
                (Some(own_name), own_text),
                WantedDeclaration::Types,
            );
            if package_resolution.kind != ResolutionKind::Unknown {
                wildcard_resolutions.push(package_resolution);
                continue;
            }

            // a wildcard of a type supplies its nested types
            if let Some(nested_resolution) = self.find_nested_resolution(import_place, own_name) {
                wildcard_resolutions.push(nested_resolution);
                continue;
            }

            // a wildcard of a package outside the selection supplies only the listed classes
            if let Some(listed_name) = link_index.linked_rules.listed_names.find(jvm_import.name, own_name) {
                let resolution_kind = if link_index.linked_rules.is_platform_name(package_text) {
                    ResolutionKind::Platform
                } else {
                    ResolutionKind::Outside
                };
                wildcard_resolutions.push(NameResolution {
                    kind: resolution_kind,
                    outside_name: listed_name,
                    ..NameResolution::default()
                });
            }
        }
        wildcard_resolutions
    }

    /// Finds a nested type of the type that a wildcard import names.
    fn find_nested_resolution(&mut self, import_place: usize, nested_name: FactId) -> Option<NameResolution<'paths>> {
        let jvm_import = self.file_facts.imports.get(import_place)?;
        let import_text = self.link_index.name_table.text(jvm_import.name);
        let last_name = import_text.rsplit('.').next()?;
        if !starts_with_uppercase(last_name) {
            return None;
        }

        // find the type that the import names and the type that it nests
        let import_resolution = self.resolve_import(import_place).clone();
        let outer_type = self.to_resolved_type(&import_resolution, "").value_type.base_type;
        let project_types = &self.link_index.project_types;
        let nested_type = project_types.find_nested(outer_type.to_project()?, nested_name)?;
        let nested_file = project_types.get(nested_type)?.file_id;
        Some(NameResolution {
            kind: ResolutionKind::Declared,
            name: nested_name,
            declared_names: vec![DeclaredName {
                file_id: nested_file,
                kind: DeclaredKind::Type,
                type_id: nested_type,
            }],
            ..NameResolution::default()
        })
    }

    /// Finds a class of the packages that the file's language imports by default.
    fn find_default_resolution(&self, own_name: FactId) -> Option<NameResolution<'paths>> {
        let linked_rules = &self.link_index.linked_rules;
        let default_packages = if self.file_facts.is_kotlin() {
            &linked_rules.kotlin_default_packages
        } else {
            &linked_rules.java_default_packages
        };

        // take the first default package that lists the name
        let default_name = default_packages
            .iter()
            .find_map(|default_package| linked_rules.listed_names.find(*default_package, own_name))?;
        Some(NameResolution {
            kind: ResolutionKind::Platform,
            outside_name: default_name,
            ..NameResolution::default()
        })
    }

    /// Reads a name's resolution as a type. `rest_text` holds the dotted names that the code writes after the name.
    pub(super) fn to_resolved_type(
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
    fn to_outside_type_name(&self, outside_name: FactId, rest_text: &str) -> FactId {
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

    /// Returns the type that a Kotlin type alias of a file names. The pass that reads the aliases themselves follows
    /// no alias.
    fn find_aliased_type(&self, alias_file: FileId, alias_name: FactId) -> ValueType {
        if !self.should_follow_aliases {
            return ValueType::NONE;
        }
        let aliased_type = self.link_index.aliased_types.get(&(alias_file, alias_name));
        aliased_type.copied().unwrap_or(ValueType::NONE)
    }
}
