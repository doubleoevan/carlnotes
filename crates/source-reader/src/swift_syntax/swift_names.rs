//! Holds what the link of the Swift files needs beside the declared types: the modules of each file with what they
//! import, the extensions that continue a type of another file, and the members that extensions add to types outside
//! the repository.

mod module_imports;

use self::module_imports::add_seen_module;
use std::collections::{HashMap, HashSet};

use crate::import_resolver::swift_modules::SwiftModules;
use crate::name_table::NameTable;
use crate::swift_syntax::function_inputs::SwiftSignatures;
use crate::swift_syntax::outside_extensions::OutsideExtensions;
use crate::typed_languages::declared_names::{DeclaredKind, DeclaredName, DeclaredNames, FileId};
use crate::typed_languages::facts::{FactId, FileFacts, NO_FACT};
use crate::typed_languages::project_types::TypeMember;
use crate::typed_languages::value_types::ValueType;

/// Names the module of the language itself, which no file imports.
const LANGUAGE_MODULE: &str = "Swift";

/// Holds the modules that a file sees names of.
#[derive(Debug, Default)]
struct FileModules {
    /// Lists the modules that the file belongs to.
    own_modules: Box<[FactId]>,
    /// Lists the modules of the repository that the file imports.
    imported_modules: Box<[FactId]>,
    /// Identify the modules this file imports with `@testable`.
    testable_modules: Box<[FactId]>,
}

/// Holds an extension with the name of the type that it extends.
#[derive(Clone, Copy, Debug)]
pub(super) struct OpenExtension {
    /// Marks the file of the extension.
    pub(super) file_id: FileId,
    /// Marks the extension among every type.
    pub(super) type_id: u32,
    /// Holds the name of the extended type as the file writes it.
    pub(super) extended_name: FactId,
    /// Holds the name without the module that the file writes before it.
    pub(super) plain_name: FactId,
    /// Says whether only some values of the type have what the extension adds.
    pub(super) is_constrained: bool,
}

/// Holds a property whose type is the one of a member that its first value reads, as in `let client = API.shared`.
#[derive(Clone, Copy, Debug)]
pub(crate) struct OpenProperty {
    /// Marks the type that holds the property.
    pub(super) owner_id: u32,
    /// Holds the property's name.
    pub(super) name: FactId,
    /// Marks the type that the path starts at.
    pub(super) first_type: ValueType,
    /// Holds the path as written.
    pub(super) path_name: FactId,
    /// Counts the members at the end of the path.
    pub(super) member_count: usize,
}

/// Holds the declarations of a top-level name that a file sees. A file of several targets can see another one in each.
#[derive(Debug, Default)]
pub(super) struct VisibleNames {
    /// Lists every declaration that fits.
    pub(super) declared_names: Vec<DeclaredName>,
    /// Lists the declaration that each module settles, the one of the most modules first. A module with declarations in
    /// several files settles none.
    pub(super) settled_names: Vec<DeclaredName>,
}

impl VisibleNames {
    /// Adds the declarations that fit in one module. Returns the one that the module settles.
    fn add_module(&mut self, fitting_names: impl Iterator<Item = DeclaredName>) -> Option<DeclaredName> {
        // another platform of the module can have an alias in the place of a type, so the alias counts only alone
        let mut declaration = SingleDeclaration::default();
        let mut alias = SingleDeclaration::default();
        for declared_name in fitting_names {
            if declared_name.kind == DeclaredKind::TypeAlias {
                alias.add(declared_name);
            } else {
                declaration.add(declared_name);
            }

            // a file of several modules declares its names in each one
            if !self.declared_names.contains(&declared_name) {
                self.declared_names.push(declared_name);
            }
        }

        // an alias counts only if no type has the name
        let settled_declaration = if declaration.first_name.is_some() {
            declaration
        } else {
            // return no declaration if several files have one
            alias
        };
        settled_declaration
            .first_name
            .filter(|_| !settled_declaration.has_other_file)
    }

    /// Resolve a name across imports only when its declarations belong to one file.
    pub(super) fn of_imported(fitting_names: impl Iterator<Item = DeclaredName>) -> Self {
        let mut visible_names = Self::default();
        let settled_name = visible_names.add_module(fitting_names);
        visible_names.settled_names.extend(settled_name);
        visible_names
    }
}

/// Holds the first declaration of a name in a module.
#[derive(Clone, Copy, Default)]
struct SingleDeclaration {
    /// Holds the first declaration.
    first_name: Option<DeclaredName>,
    /// Says whether another file declares the name too.
    has_other_file: bool,
}

impl SingleDeclaration {
    /// Adds a declaration. The branches of an `#if` can declare a name several times in one file.
    fn add(&mut self, declared_name: DeclaredName) {
        let first_name = self.first_name.get_or_insert(declared_name);
        self.has_other_file |= first_name.file_id != declared_name.file_id;
    }
}

/// Holds what the Swift files of a read declare together.
#[derive(Debug, Default)]
pub struct SwiftNames<'paths> {
    /// Finds the modules of a file. The link of another language has none.
    /// Bound uncertain calls to names with declarations in this selection.
    pub(crate) declared_members: HashSet<FactId>,
    /// Supply target membership and module import resolution.
    pub swift_modules: Option<&'paths SwiftModules>,
    /// Lists the modules of each file by the file's id.
    file_modules: Vec<FileModules>,
    /// Lists the modules that the files of each module import. A file can use a member that another file of its module
    /// imports.
    module_imports: HashMap<FactId, Vec<FactId>>,
    /// Holds the modules that each module reaches through the imports of the modules that it imports.
    reached_modules: HashMap<FactId, HashSet<FactId>>,
    /// Lists the modules that each module hands on to the files that import it.
    exported_modules: HashMap<FactId, Vec<FactId>>,
    /// Finds the top-level types of the files that have an extension. Only the file itself can name a private one.
    own_types: HashMap<(FileId, FactId), u32>,
    /// Lists the extensions that no pass has joined with their types yet.
    pub(super) open_extensions: Vec<OpenExtension>,
    /// Holds the extensions of types outside the repository.
    pub(super) outside_extensions: OutsideExtensions,
    /// Finds the declaration of a type alias inside a type by that type and the alias's own name.
    pub(super) nested_aliases: HashMap<(u32, FactId), (FileId, FactId)>,
    /// Lists the properties whose types wait for the types of other members.
    pub(crate) open_properties: Vec<OpenProperty>,
    /// Holds the parameters of every function.
    pub(crate) signatures: SwiftSignatures,
}

impl SwiftNames<'_> {
    /// Adds a file. Returns the names of its modules. The files arrive in the order of their ids.
    pub fn add_file(
        &mut self,
        name_table: &mut NameTable,
        (path, file_id, first_type_id): (&str, FileId, u32),
        file_facts: &FileFacts,
    ) -> Vec<FactId> {
        // Index names once so an unresolved library call never widens the whole target.
        self.declared_members
            .extend(file_facts.functions.iter().map(|function| function.name));
        self.declared_members
            .extend(file_facts.fields.iter().map(|field| field.name));
        // name the modules of the file
        let mut own_modules = Vec::new();
        if let Some(swift_modules) = self.swift_modules {
            let module_ids = swift_modules.list_file_modules(path).into_iter();
            own_modules.extend(module_ids.map(|module_id| name_table.intern(swift_modules.full_name(module_id))));
        }

        // name the modules of the repository that the file imports
        let mut imported_modules = Vec::new();
        let mut testable_modules = Vec::new();
        for import_fact in &file_facts.imports {
            // an import can name one declaration of the module
            let import_text = name_table.text(import_fact.name);
            let module_name = import_text.split('.').next().unwrap_or(import_text).to_owned();
            let named_modules = self
                .swift_modules
                .map(|swift_modules| swift_modules.find_imported(path, &module_name));

            // write down each module of the name
            for module_id in named_modules.unwrap_or_default() {
                let full_name = self
                    .swift_modules
                    .map_or("", |swift_modules| swift_modules.full_name(module_id));
                let imported_module = name_table.intern(full_name);
                add_seen_module(&mut imported_modules, imported_module);
                // Keep internal declarations private to the module named by this import.
                if import_fact.is_inside_namespace {
                    add_seen_module(&mut testable_modules, imported_module);
                }

                // the files that import the file's modules see an exported one too
                for own_module in own_modules.iter().filter(|_| import_fact.is_global) {
                    add_seen_module(self.exported_modules.entry(*own_module).or_default(), imported_module);
                }
            }
        }

        // add the imports of the file to the ones of its modules
        for own_module in &own_modules {
            let module_imports = self.module_imports.entry(*own_module).or_default();
            for imported_module in &imported_modules {
                add_seen_module(module_imports, *imported_module);
            }
        }

        // keep the extensions until every file is known, with the file's own types that they can name
        let has_extension = file_facts.types.iter().any(|type_fact| type_fact.is_partial);
        for (type_id, type_fact) in (first_type_id..).zip(&file_facts.types).filter(|_| has_extension) {
            if type_fact.is_partial {
                let plain_text = without_module(name_table, file_facts, type_fact.name).to_owned();
                self.open_extensions.push(OpenExtension {
                    file_id,
                    type_id,
                    extended_name: type_fact.name,
                    plain_name: name_table.intern(&plain_text),
                    is_constrained: type_fact.is_constrained,
                });
            } else if type_fact.container == NO_FACT {
                self.own_types.entry((file_id, type_fact.name)).or_insert(type_id);
            }
        }

        // keep the modules for the lookups of the file
        self.file_modules.push(FileModules {
            own_modules: own_modules.clone().into_boxed_slice(),
            imported_modules: imported_modules.into_boxed_slice(),
            testable_modules: testable_modules.into_boxed_slice(),
        });
        own_modules
    }

    /// Finds a type at the top level of a file that has an extension.
    pub(super) fn find_own_type(&self, file_id: FileId, type_name: FactId) -> Option<u32> {
        self.own_types.get(&(file_id, type_name)).copied()
    }

    /// Lists the modules that a file belongs to.
    fn list_own_modules(&self, file_id: FileId) -> &[FactId] {
        let file_modules = self.file_modules.get(file_id as usize);
        file_modules.map_or(&[], |file_modules| &file_modules.own_modules)
    }

    /// Lists the modules that a file imports. Once every file is known, the list has the ones that those hand on too.
    fn list_imported_modules(&self, file_id: FileId) -> &[FactId] {
        let file_modules = self.file_modules.get(file_id as usize);
        file_modules.map_or(&[], |file_modules| &file_modules.imported_modules)
    }

    /// Finds the declarations of a top-level name that a file sees and that fit. Those of the file's own modules hide
    /// the ones of an imported module.
    pub(super) fn find_visible_names(
        &self,
        declared_names: &DeclaredNames,
        file_id: FileId,
        own_name: FactId,
        mut fits: impl FnMut(&DeclaredName) -> bool,
    ) -> VisibleNames {
        // each target of the file builds with the declaration of its own module
        let mut visible_names = VisibleNames::default();
        let mut module_counts: Vec<(DeclaredName, usize)> = Vec::new();
        for module_name in self.list_own_modules(file_id) {
            let named_declarations = declared_names.find(*module_name, own_name).iter();
            let fitting_names = named_declarations.filter(|declared_name| fits(declared_name)).copied();
            let Some(settled_name) = visible_names.add_module(fitting_names) else {
                continue;
            };

            // count the modules of each declaration
            let mut listed_counts = module_counts.iter_mut();
            match listed_counts.find(|(listed_name, _)| *listed_name == settled_name) {
                Some((_, module_count)) => *module_count += 1,
                None => module_counts.push((settled_name, 1)),
            }
        }

        // the modules of the file come first, then the imported ones
        if visible_names.declared_names.is_empty() {
            let imported_modules = self.list_imported_modules(file_id).iter();
            let named_declarations =
                imported_modules.flat_map(|module_name| declared_names.find(*module_name, own_name));
            return VisibleNames::of_imported(named_declarations.filter(|declared_name| fits(declared_name)).copied());
        }

        // put the declaration of the most modules first
        module_counts.sort_by_key(|(_, module_count)| std::cmp::Reverse(*module_count));
        visible_names.settled_names = module_counts
            .into_iter()
            .map(|(settled_name, _)| settled_name)
            .collect();
        visible_names
    }

    /// Lists the modules that a name before a dot stands for, such as `Shop` in `Shop.Order`.
    pub(super) fn find_named_modules(&self, name_table: &NameTable, path: &str, module_text: &str) -> Vec<FactId> {
        let Some(swift_modules) = self.swift_modules else {
            return Vec::new();
        };

        // take the modules of that name that the project has
        let named_modules = swift_modules.find_imported(path, module_text).into_iter();
        named_modules
            .filter_map(|module_id| name_table.find(swift_modules.full_name(module_id)))
            .collect()
    }

    /// Adds what a type declares: the names of its members and the types above it.
    pub(crate) fn add_declarations(&mut self, type_id: u32, type_members: &[TypeMember], supertypes: &[ValueType]) {
        let outside_extensions = &mut self.outside_extensions;
        outside_extensions.add_member_names(type_id, type_members, &self.signatures);
        outside_extensions.add_supertypes(type_id, supertypes);
    }

    /// Lists the extensions of a type outside the repository that a file sees.
    pub(super) fn list_type_extensions(
        &self,
        file_id: FileId,
        type_name: FactId,
    ) -> impl Iterator<Item = OpenExtension> {
        let type_extensions = self.outside_extensions.list_type_extensions(type_name).iter().copied();
        type_extensions.filter(move |extension| {
            // Skip extensions resolved to a repository declaration or rebound through a type alias.
            self.outside_extensions
                .find_extension(extension.type_id)
                .iter()
                .any(|current| current.extended_name == type_name)
                && self.sees_extension(file_id, *extension)
        })
    }

    /// Says whether two files have a module that both belong to.
    pub(super) fn shares_module(&self, file_id: FileId, other_file: FileId) -> bool {
        let other_modules = self.list_own_modules(other_file);
        let mut own_modules = self.list_own_modules(file_id).iter();
        own_modules.any(|own_module| other_modules.contains(own_module))
    }

    /// Says whether a file can use a function that another file declares for its own module alone.
    pub(super) fn sees_internal_function(&self, file_id: FileId, declaring_file: FileId) -> bool {
        self.shares_module(file_id, declaring_file)
            || self.file_modules.get(file_id as usize).is_some_and(|file| {
                self.list_own_modules(declaring_file)
                    .iter()
                    .any(|module| file.testable_modules.contains(module))
            })
    }

    /// Says whether a file reaches an extension through the imports of other modules.
    pub(super) fn reaches_extension(&self, file_id: FileId, outside_extension: OpenExtension) -> bool {
        let is_reached = |module_name: &FactId| {
            let mut own_modules = self.list_own_modules(file_id).iter();
            own_modules.any(|own_module| {
                let reached_modules = self.reached_modules.get(own_module);
                // Check visibility through every module that owns this file.
                reached_modules.is_some_and(|reached_modules| reached_modules.contains(module_name))
            })
        };
        self.list_own_modules(outside_extension.file_id).iter().any(is_reached)
    }

    /// Says whether a file sees the members of an extension. A file uses the members of every module that some file of
    /// its own modules imports.
    pub(super) fn sees_extension(&self, file_id: FileId, outside_extension: OpenExtension) -> bool {
        if outside_extension.file_id == file_id {
            return true;
        }
        let (own_modules, imported_modules) = (self.list_own_modules(file_id), self.list_imported_modules(file_id));

        // ask what the file imports itself and what the other files of its modules import
        let is_seen = |module_name: &FactId| {
            own_modules.contains(module_name)
                || imported_modules.contains(module_name)
                || own_modules.iter().any(|own_module| {
                    let module_imports = self.module_imports.get(own_module);
                    module_imports.is_some_and(|module_imports| module_imports.contains(module_name))
                })
        };

        // the extension counts if one of its modules is among them
        self.list_own_modules(outside_extension.file_id).iter().any(is_seen)
    }
}

/// Returns the name of a type without the module that a file writes before it, as in `Logging.Logger`.
pub(super) fn without_module<'names>(
    name_table: &'names NameTable,
    file_facts: &FileFacts,
    type_name: FactId,
) -> &'names str {
    let type_text = name_table.text(type_name);
    let Some((module_text, plain_text)) = type_text.split_once('.') else {
        return type_text;
    };

    // take off the name of a module that the file imports
    let is_module = module_text == LANGUAGE_MODULE
        || file_facts.imports.iter().any(|import_fact| {
            let import_text = name_table.text(import_fact.name);
            import_text.split('.').next() == Some(module_text)
        });

    // keep the name of a type that stands in front
    if is_module {
        plain_text
    } else {
        type_text
    }
}

/// Says whether a declaration names a type.
pub(super) fn is_type_name(declared_name: &DeclaredName) -> bool {
    matches!(declared_name.kind, DeclaredKind::Type | DeclaredKind::TypeAlias)
}
