//! Resolves the names that one file uses with no receiver. Such a name leads to a Kotlin top-level function or
//! property, or to the type behind a Java static import.

use crate::typed_languages::declared_names::DeclaredName;
use crate::typed_languages::facts::{FactId, NO_FACT};
use crate::typed_languages::file_scope::{FileScope, ImportKind, ResolutionKind, ResolvedCallable, WantedDeclaration};
use crate::typed_languages::project_types::TypeMember;
use crate::typed_languages::value_types::{TypeRef, ValueType};

impl FileScope<'_, '_> {
    /// Finds the Kotlin top-level functions and properties that a name stands for. Looks through an explicit import,
    /// then in the file's package, then through a wildcard import, then in the default packages.
    pub fn resolve_callable(&mut self, own_name: FactId) -> &ResolvedCallable {
        self.resolve_wanted_callable(own_name, WantedDeclaration::Callables)
    }

    /// Lists the Kotlin extensions that a name stands for, from the first of the same steps that has an extension
    /// of the name.
    pub fn resolve_extension(&mut self, own_name: FactId) -> &[DeclaredName] {
        &self
            .resolve_wanted_callable(own_name, WantedDeclaration::Extensions)
            .declared_names
    }

    /// Finds the wanted Kotlin top-level declarations of a name once.
    fn resolve_wanted_callable(
        &mut self,
        own_name: FactId,
        wanted_declaration: WantedDeclaration,
    ) -> &ResolvedCallable {
        // resolve the name once
        let callable_key = (own_name, wanted_declaration == WantedDeclaration::Extensions);
        if !self.resolved_callables.contains_key(&callable_key) {
            let resolved_callable = self.find_callable(own_name, wanted_declaration);
            self.resolved_callables.insert(callable_key, resolved_callable);
        }

        // return the kept declarations
        static NO_CALLABLE: ResolvedCallable = ResolvedCallable {
            declared_names: Vec::new(),
            outside_name: NO_FACT,
        };
        self.resolved_callables.get(&callable_key).unwrap_or(&NO_CALLABLE)
    }

    /// Resolves a Kotlin top-level function or property and stops at the first step that knows the name.
    fn find_callable(&mut self, own_name: FactId, wanted_declaration: WantedDeclaration) -> ResolvedCallable {
        let link_index = self.link_index;
        if own_name == NO_FACT || !self.file_facts.is_kotlin() {
            return ResolvedCallable {
                declared_names: Vec::new(),
                outside_name: NO_FACT,
            };
        }

        // 1. every explicit import that binds the name
        let mut resolved_callable = self.find_imported_callable(own_name, wanted_declaration);
        if !resolved_callable.declared_names.is_empty() || resolved_callable.outside_name != NO_FACT {
            return resolved_callable;
        }

        // 2. the file's own package
        let own_text = link_index.name_table.text(own_name);
        let package_name = self.file_facts.package_name;
        let package_resolution = self.find_in_package(
            (Some(package_name), link_index.name_table.text(package_name)),
            (Some(own_name), own_text),
            wanted_declaration,
        );
        if package_resolution.kind == ResolutionKind::Declared {
            resolved_callable.declared_names = package_resolution.declared_names;
            return resolved_callable;
        }

        // 3. the wildcard imports
        for import_index in self.list_wildcard_imports(ImportKind::Name) {
            let Some(import_fact) = self.file_facts.imports.get(import_index) else {
                continue;
            };

            // a wildcard of a selected package supplies the package's declarations
            let wildcard_resolution = self.find_in_package(
                (Some(import_fact.name), link_index.name_table.text(import_fact.name)),
                (Some(own_name), own_text),
                wanted_declaration,
            );
            resolved_callable
                .declared_names
                .extend(wildcard_resolution.declared_names);

            // a wildcard of a package outside the selection supplies only a listed function
            if let Some(listed_name) = link_index.linked_rules.listed_names.find(import_fact.name, own_name) {
                resolved_callable.outside_name = listed_name;
            }
        }
        if !resolved_callable.declared_names.is_empty() || resolved_callable.outside_name != NO_FACT {
            return resolved_callable;
        }

        // 4. the packages that Kotlin imports by default
        let default_packages = &link_index.linked_rules.kotlin_default_packages;
        resolved_callable.outside_name = default_packages
            .iter()
            .find_map(|default_package| link_index.linked_rules.listed_names.find(*default_package, own_name))
            .unwrap_or(NO_FACT);
        resolved_callable
    }

    /// Lists the wanted Kotlin declarations that the explicit imports of a name bring in, or names the function
    /// outside the selection that they import. The overloads of one name can come from several files.
    fn find_imported_callable(&mut self, own_name: FactId, wanted_declaration: WantedDeclaration) -> ResolvedCallable {
        let is_wanted = |declared_name: &&DeclaredName| wanted_declaration.takes(declared_name.kind);
        let mut resolved_callable = ResolvedCallable {
            declared_names: Vec::new(),
            outside_name: NO_FACT,
        };
        for import_index in self.list_named_imports(own_name, ImportKind::Name) {
            // keep the name of a function that the import brings in from outside the selection
            let import_resolution = self.resolve_import(import_index);
            if matches!(
                import_resolution.kind,
                ResolutionKind::Outside | ResolutionKind::Platform
            ) {
                resolved_callable.outside_name = import_resolution.outside_name;
            }

            // take the wanted declarations of an import that ends at the declared name
            if import_resolution.kind == ResolutionKind::Declared && import_resolution.rest_names.is_empty() {
                resolved_callable
                    .declared_names
                    .extend(import_resolution.declared_names.iter().filter(is_wanted));
            }
        }
        resolved_callable
    }

    /// Finds the type whose static member a Java file imports under a name. An import of the one member comes before
    /// a wildcard.
    pub fn resolve_static_owner(&mut self, member_name: FactId) -> ValueType {
        let named_imports = self.list_named_imports(member_name, ImportKind::StaticMember);
        let named_import = named_imports
            .first()
            .and_then(|import_index| self.file_facts.imports.get(*import_index));
        if let Some(import_fact) = named_import {
            // read the type that the import names before the member
            let import_text = self.link_index.name_table.text(import_fact.name);
            let owner_text = import_text.rsplit_once('.').map_or("", |(owner_text, _)| owner_text);
            let owner_resolution = self.resolve_full_name(owner_text);
            let owner_type = self.to_resolved_type(&owner_resolution, "").value_type;
            return ValueType::type_name(owner_type.base_type);
        }

        // a wildcard brings in every static member of its type. take the first type that declares the member
        let wildcard_imports = self.list_wildcard_imports(ImportKind::StaticMember);
        let wildcard_owner = wildcard_imports.into_iter().find_map(|import_index| {
            let import_resolution = self.resolve_import(import_index).clone();
            let owner_type = self.to_resolved_type(&import_resolution, "").value_type.base_type;
            self.declares_method(owner_type, member_name).then_some(owner_type)
        });
        wildcard_owner.map_or(ValueType::NONE, ValueType::type_name)
    }

    /// Says whether a type of the read declares a method of a name.
    fn declares_method(&self, owner_type: TypeRef, method_name: FactId) -> bool {
        let Some(owner_type_id) = owner_type.to_project() else {
            return false;
        };
        let named_members = self.link_index.project_types.list_members(owner_type_id, method_name);
        named_members.iter().any(TypeMember::is_method)
    }
}
