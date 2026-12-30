//! Resolves the names that one Java, Kotlin or C# file writes, in the compiler's order. The file's own types come
//! first. For Java and Kotlin an explicit import, the file's package, a wildcard import and the language's default
//! packages follow. C# has the order of `csharp_syntax/visible_names.rs`.

// what one package declares and what each written type name stands for
mod package_names;
pub mod type_names;

use std::collections::{HashMap, HashSet};

use crate::csharp_syntax::visible_names::VisibleNames;
use crate::typed_languages::declared_names::{DeclaredKind, DeclaredName, FileId};
use crate::typed_languages::facts::{FactId, FileFacts, ImportFact, NO_FACT, to_fact_id};
use crate::typed_languages::link_index::LinkIndex;
use crate::typed_languages::project_types::to_global_id;
use crate::typed_languages::value_types::ValueType;

/// Limits the distinct wildcard imports of one file that a name is looked up in.
const MAXIMUM_WILDCARD_IMPORTS: usize = 64;

/// Says where a full name leads.
#[derive(Clone, Copy, Debug, Default, Eq, PartialEq)]
pub enum ResolutionKind {
    /// Leads nowhere that the read can tell.
    #[default]
    Unknown,
    /// Leads to a declaration of a file of the read.
    Declared,
    /// Leads to a selected file outside the read that is named after the type.
    OutsideRead,
    /// Names a type of a selected package that no selected file declares.
    Missing,
    /// Names a class of the platform.
    Platform,
    /// Names a class or a function of a package outside the selection.
    Outside,
}

/// Holds where a full name leads.
#[derive(Clone, Debug, Default)]
pub struct NameResolution<'paths> {
    /// Says where the name leads.
    pub kind: ResolutionKind,
    /// Holds the declared name, which is the first name after the package.
    pub name: FactId,
    /// Lists the declarations of the name in the read's files, after the build's choice.
    pub declared_names: Vec<DeclaredName>,
    /// Lists the names after the declared name. They name nested types and at most one member.
    pub rest_names: Vec<FactId>,
    /// Lists the selected files outside the read that are named after the type, after the build's choice.
    pub outside_paths: Vec<&'paths str>,
    /// Holds the full name of a class or a function outside the selection.
    pub outside_name: FactId,
}

/// Says which top-level declarations a lookup wants.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(crate) enum WantedDeclaration {
    /// Wants a class, a type alias or the class of a Kotlin file's top level.
    Types,
    /// Wants a Kotlin top-level function or property, with or without a receiver type.
    Callables,
    /// Wants a Kotlin extension function or property.
    Extensions,
    /// Wants any declaration.
    Any,
}

impl WantedDeclaration {
    /// Says whether a declaration is wanted.
    pub(crate) fn takes(self, declared_kind: DeclaredKind) -> bool {
        let is_type = matches!(
            declared_kind,
            DeclaredKind::Type | DeclaredKind::TypeAlias | DeclaredKind::Facade
        );
        match self {
            Self::Types => is_type,
            Self::Callables => !is_type,
            Self::Extensions => declared_kind == DeclaredKind::Extension,
            Self::Any => true,
        }
    }
}

/// Says what an import brings in.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(crate) enum ImportKind {
    /// Brings in a type or a Kotlin top-level declaration.
    Name,
    /// Brings in a static member of a Java type.
    StaticMember,
}

/// Holds the type that a written name stands for and the files that declare the name.
#[derive(Clone, Debug)]
pub struct ResolvedType<'paths> {
    /// Holds the type, or no type for a name that the read cannot settle.
    pub value_type: ValueType,
    /// Lists the files of the read that declare the name, up to the limit of one name. More than one file leaves the
    /// name unsettled.
    pub file_ids: Vec<FileId>,
    /// Lists the selected files outside the read that can declare the name.
    pub outside_paths: Vec<&'paths str>,
    /// Marks the file of the alias that the name went through: a Kotlin type alias, or an alias that another C# file
    /// holds for its whole project.
    pub alias_file: FileId,
    /// Marks the other C# file whose `global using` supplied the name.
    pub using_file: FileId,
}

impl ResolvedType<'_> {
    /// Holds a name that leads nowhere.
    pub(crate) fn none() -> Self {
        Self {
            value_type: ValueType::NONE,
            file_ids: Vec::new(),
            outside_paths: Vec::new(),
            alias_file: NO_FACT,
            using_file: NO_FACT,
        }
    }
}

/// Holds the Kotlin top-level functions and properties that a name can stand for.
#[derive(Clone, Debug, Default)]
pub struct ResolvedCallable {
    /// Lists the declarations in the read's files.
    pub declared_names: Vec<DeclaredName>,
    /// Holds the full name of a function outside the selection.
    pub outside_name: FactId,
}

/// Resolves the names of one file.
#[derive(Debug)]
pub struct FileScope<'link, 'paths> {
    /// Holds every file of the read.
    pub link_index: &'link LinkIndex<'paths>,
    /// Marks the file.
    pub file_id: FileId,
    /// Holds the file's facts.
    pub file_facts: &'link FileFacts,
    /// Says whether a name can resolve through an alias. The pass that reads the aliases themselves resolves no alias,
    /// so that the order of the files never changes a type.
    pub(crate) should_follow_aliases: bool,
    /// Says whether a C# name can resolve to a type that a base type nests. The passes before the link do not know
    /// every base type yet.
    pub(crate) should_follow_supertypes: bool,
    /// Finds a type of the file by its own name.
    pub(crate) local_types: HashMap<FactId, u32>,
    /// Lists the name that each import binds in the file with the import's index, in the order of the names.
    named_imports: Vec<(FactId, usize)>,
    /// Lists the indexes of the distinct wildcard imports in file order, up to the limit of one file.
    wildcard_imports: Vec<usize>,
    /// Keeps where each import leads.
    pub(crate) import_resolutions: Vec<Option<NameResolution<'paths>>>,
    /// Keeps what each written type name stands for.
    resolved_types: HashMap<FactId, ResolvedType<'paths>>,
    /// Keeps the type of each written type, with its first type argument.
    written_types: Vec<Option<ValueType>>,
    /// Keeps the Kotlin top-level declarations that each name stands for, apart for the extensions alone.
    pub(crate) resolved_callables: HashMap<(FactId, bool), ResolvedCallable>,
    /// Holds the name that the file writes for each class outside the selection.
    pub(crate) bound_names: HashMap<FactId, FactId>,
    /// Lists where a name of a C# file can come from.
    pub(crate) visible_names: VisibleNames<'link>,
    /// Keeps the types whose nested types a C# file can name by their own names.
    pub(crate) types_in_scope: Option<Vec<u32>>,
}

impl<'link, 'paths> FileScope<'link, 'paths> {
    /// Reads the names that the file itself declares and imports.
    pub fn new(link_index: &'link LinkIndex<'paths>, file_id: FileId, file_facts: &'link FileFacts) -> Self {
        // find each type of the file by its own name
        let first_type_id = link_index
            .linked_file(file_id)
            .map_or(NO_FACT, |linked_file| linked_file.first_type_id);
        let mut local_types = HashMap::new();
        for (type_index, type_fact) in file_facts.types.iter().enumerate() {
            let type_id = to_global_id(first_type_id, to_fact_id(type_index));
            // the name of a Swift extension leads to the type that it extends, wherever that type stands
            let is_extension = type_fact.is_partial && file_facts.is_swift();
            if type_fact.name != NO_FACT && !is_extension {
                // ponytail: a nested type's name resolves anywhere in its file. scope it to its container if two
                // types of one file ever nest types of the same name
                local_types.entry(type_fact.name).or_insert(type_id);
            }
        }

        // list each import that binds a name
        let mut named_imports: Vec<(FactId, usize)> = (file_facts.imports.iter().enumerate())
            .filter(|(_, import_fact)| !import_fact.is_wildcard)
            .map(|(import_index, import_fact)| (to_import_name(link_index, import_fact), import_index))
            .collect();
        named_imports.sort_unstable();

        // a C# file finds a name through its namespaces and usings
        let visible_names = if file_facts.is_csharp() {
            VisibleNames::new(link_index, file_id, file_facts)
        } else {
            VisibleNames::default()
        };
        Self {
            link_index,
            file_id,
            file_facts,
            should_follow_aliases: true,
            should_follow_supertypes: true,
            local_types,
            import_resolutions: vec![None; file_facts.imports.len()],
            named_imports,
            wildcard_imports: list_wildcard_imports(&file_facts.imports),
            resolved_types: HashMap::new(),
            written_types: vec![None; file_facts.written_types.len()],
            resolved_callables: HashMap::new(),
            bound_names: HashMap::new(),
            visible_names,
            types_in_scope: None,
        }
    }

    /// Stops the scope from resolving a name through an alias or a base type.
    pub fn without_aliases(mut self) -> Self {
        self.should_follow_aliases = false;
        self.should_follow_supertypes = false;
        self
    }

    /// Stops the scope from resolving a name through a base type.
    pub fn without_supertypes(mut self) -> Self {
        self.should_follow_supertypes = false;
        self
    }

    /// Returns the file's path.
    pub fn path(&self) -> &'paths str {
        self.link_index.path(self.file_id)
    }

    /// Returns the index of a type among every type of the read. The file's facts name the type by its index in the
    /// file.
    pub fn to_type_id(&self, local_type_id: FactId) -> u32 {
        let first_type_id = self
            .link_index
            .linked_file(self.file_id)
            .map_or(NO_FACT, |linked_file| linked_file.first_type_id);
        to_global_id(first_type_id, local_type_id)
    }

    /// Returns the type that holds the file's top-level functions and properties.
    pub fn facade_type(&self) -> u32 {
        self.link_index
            .linked_file(self.file_id)
            .map_or(NO_FACT, |linked_file| linked_file.facade_type)
    }

    /// Returns the name that the file writes for a class outside the selection.
    pub fn bound_name(&self, outside_name: FactId) -> FactId {
        self.bound_names.get(&outside_name).copied().unwrap_or(NO_FACT)
    }

    /// Lists the indexes of the imports of one kind that bind a name, in file order.
    pub(crate) fn list_named_imports(&self, bound_name: FactId, import_kind: ImportKind) -> Vec<usize> {
        let first_index = self
            .named_imports
            .partition_point(|(import_name, _)| *import_name < bound_name);

        let later_imports = self.named_imports.get(first_index..).unwrap_or_default();

        // read the run of imports with the name and keep one kind of import
        later_imports
            .iter()
            .take_while(|(import_name, _)| *import_name == bound_name)
            .map(|(_, import_index)| *import_index)
            .filter(|import_index| self.import_kind(*import_index) == import_kind)
            .collect()
    }

    /// Lists the indexes of the wildcard imports of one kind, in file order.
    pub(crate) fn list_wildcard_imports(&self, import_kind: ImportKind) -> Vec<usize> {
        let mut wildcard_imports = self.wildcard_imports.clone();
        wildcard_imports.retain(|import_index| self.import_kind(*import_index) == import_kind);
        wildcard_imports
    }

    /// Returns what the import at an index brings in.
    fn import_kind(&self, import_index: usize) -> ImportKind {
        match self.file_facts.imports.get(import_index) {
            Some(import_fact) if import_fact.is_static => ImportKind::StaticMember,
            _ => ImportKind::Name,
        }
    }
}

/// Lists the indexes of the distinct wildcard imports in file order, up to the limit of one file.
fn list_wildcard_imports(import_facts: &[ImportFact]) -> Vec<usize> {
    let mut listed_imports = HashSet::new();
    let wildcard_imports = import_facts
        .iter()
        .enumerate()
        .filter(|(_, import_fact)| import_fact.is_wildcard);

    // pass over an import that repeats an earlier one
    wildcard_imports
        .filter(|(_, import_fact)| listed_imports.insert((import_fact.name, import_fact.is_static)))
        .map(|(import_index, _)| import_index)
        .take(MAXIMUM_WILDCARD_IMPORTS)
        .collect()
}

/// Returns the name that an import binds in its file, which is its alias or the last name of what it imports.
fn to_import_name(link_index: &LinkIndex<'_>, import_fact: &ImportFact) -> FactId {
    if import_fact.alias != NO_FACT {
        return import_fact.alias;
    }

    // take the last name of what the import brings in
    let import_text = link_index.name_table.text(import_fact.name);
    let last_name = import_text.rsplit('.').next().unwrap_or(import_text);
    link_index.name_table.find(last_name).unwrap_or(NO_FACT)
}
