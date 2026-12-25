//! Resolves the type names that one Java or Kotlin file writes, in the compiler's order. The file's own types come
//! first. An explicit import, the file's package, a wildcard import and the language's default packages follow.

use crate::typed_languages::declared_names::{DeclaredKind, DeclaredName};
use crate::typed_languages::fact_builder::starts_with_uppercase;
use crate::typed_languages::facts::{FactId, NO_FACT};
use crate::typed_languages::file_scope::{
    FileScope, ImportKind, NameResolution, ResolutionKind, ResolvedType, WantedDeclaration,
};

impl<'paths> FileScope<'_, 'paths> {
    /// Resolves a written type name in the compiler's order.
    pub(crate) fn find_type(&mut self, written_name: FactId) -> ResolvedType<'paths> {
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
        if let Some(import_index) = self.list_named_imports(first_name, ImportKind::Name).first() {
            let import_resolution = self.resolve_import(*import_index).clone();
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
        for import_index in self.list_wildcard_imports(ImportKind::Name) {
            let Some(import_fact) = file_facts.imports.get(import_index) else {
                continue;
            };

            // a wildcard of a package supplies the package's types
            let package_text = link_index.name_table.text(import_fact.name);
            let package_resolution = self.find_in_package(
                (Some(import_fact.name), package_text),
                (Some(own_name), own_text),
                WantedDeclaration::Types,
            );
            if package_resolution.kind != ResolutionKind::Unknown {
                wildcard_resolutions.push(package_resolution);
                continue;
            }

            // a wildcard of a type supplies its nested types
            if let Some(nested_resolution) = self.find_nested_resolution(import_index, own_name) {
                wildcard_resolutions.push(nested_resolution);
                continue;
            }

            // a wildcard of a package outside the selection supplies only the listed classes
            if let Some(listed_name) = link_index.linked_rules.listed_names.find(import_fact.name, own_name) {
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
    fn find_nested_resolution(&mut self, import_index: usize, nested_name: FactId) -> Option<NameResolution<'paths>> {
        let import_fact = self.file_facts.imports.get(import_index)?;
        let import_text = self.link_index.name_table.text(import_fact.name);
        let last_name = import_text.rsplit('.').next()?;
        if !starts_with_uppercase(last_name) {
            return None;
        }

        // find the type that the import names and the type that it nests
        let import_resolution = self.resolve_import(import_index).clone();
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
}
