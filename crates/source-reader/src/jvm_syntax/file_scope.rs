//! Resolves the names that one Java or Kotlin file writes, in the compiler's order. The file's own types come first. An
//! explicit import, the file's package, a wildcard import and the language's default packages follow.

// the scope's lookups of a callable name, a full name and a type name
pub mod callable_names;
pub mod full_names;
pub mod type_names;

use std::collections::{HashMap, HashSet};

use crate::jvm_syntax::declared_names::{DeclaredKind, DeclaredName, FileId};
use crate::jvm_syntax::facts::{FactId, JvmFileFacts, JvmImport, NO_FACT};
use crate::jvm_syntax::link_index::LinkIndex;
use crate::jvm_syntax::project_types::to_global_id;
use crate::jvm_syntax::value_types::ValueType;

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
enum WantedDeclaration {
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
    fn takes(self, declared_kind: DeclaredKind) -> bool {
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
enum ImportKind {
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
    /// Marks the file of the Kotlin type alias that the name went through.
    pub alias_file: FileId,
}

impl ResolvedType<'_> {
    /// Holds a name that leads nowhere.
    fn none() -> Self {
        Self {
            value_type: ValueType::NONE,
            file_ids: Vec::new(),
            outside_paths: Vec::new(),
            alias_file: NO_FACT,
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
    pub file_facts: &'link JvmFileFacts,
    /// Says whether a name can resolve through a Kotlin type alias. The pass that reads the aliases themselves
    /// resolves no alias, so that the order of the files never changes a type.
    should_follow_aliases: bool,
    /// Finds a type of the file by its own name.
    local_types: HashMap<FactId, u32>,
    /// Lists the name that each import binds in the file with the import's place, in the order of the names.
    named_imports: Vec<(FactId, usize)>,
    /// Lists the places of the distinct wildcard imports in file order, up to the limit of one file.
    wildcard_imports: Vec<usize>,
    /// Keeps where each import leads.
    import_resolutions: Vec<Option<NameResolution<'paths>>>,
    /// Keeps what each written type name stands for.
    resolved_types: HashMap<FactId, ResolvedType<'paths>>,
    /// Keeps the type of each written type, with its first type argument.
    written_types: Vec<Option<ValueType>>,
    /// Keeps the Kotlin top-level declarations that each name stands for, apart for the extensions alone.
    resolved_callables: HashMap<(FactId, bool), ResolvedCallable>,
    /// Holds the name that the file writes for each class outside the selection.
    bound_names: HashMap<FactId, FactId>,
}

impl<'link, 'paths> FileScope<'link, 'paths> {
    /// Reads the names that the file itself declares and imports.
    pub fn new(link_index: &'link LinkIndex<'paths>, file_id: FileId, file_facts: &'link JvmFileFacts) -> Self {
        // find each type of the file by its own name
        let first_type_id = link_index
            .linked_file(file_id)
            .map_or(NO_FACT, |linked_file| linked_file.first_type_id);
        let mut local_types = HashMap::new();
        for (type_place, jvm_type) in file_facts.types.iter().enumerate() {
            let type_id = first_type_id.saturating_add(u32::try_from(type_place).unwrap_or(NO_FACT));
            if jvm_type.name != NO_FACT {
                // ponytail: a nested type's name resolves anywhere in its file. scope it to its container if two
                // types of one file ever nest types of the same name
                local_types.entry(jvm_type.name).or_insert(type_id);
            }
        }

        // list each import that binds a name
        let mut named_imports: Vec<(FactId, usize)> = (file_facts.imports.iter().enumerate())
            .filter(|(_, jvm_import)| !jvm_import.is_wildcard)
            .map(|(import_place, jvm_import)| (to_import_name(link_index, jvm_import), import_place))
            .collect();
        named_imports.sort_unstable();
        Self {
            link_index,
            file_id,
            file_facts,
            should_follow_aliases: true,
            local_types,
            import_resolutions: vec![None; file_facts.imports.len()],
            named_imports,
            wildcard_imports: list_wildcard_imports(&file_facts.imports),
            resolved_types: HashMap::new(),
            written_types: vec![None; file_facts.written_types.len()],
            resolved_callables: HashMap::new(),
            bound_names: HashMap::new(),
        }
    }

    /// Stops the scope from resolving a name through a type alias.
    pub fn without_aliases(mut self) -> Self {
        self.should_follow_aliases = false;
        self
    }

    /// Returns the file's path.
    pub fn path(&self) -> &'paths str {
        self.link_index.path(self.file_id)
    }

    /// Returns the type among every type that the file's facts name by its place in the file.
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

    /// Lists the places of the imports of one kind that bind a name, in file order.
    fn list_named_imports(&self, bound_name: FactId, import_kind: ImportKind) -> Vec<usize> {
        let first_place = self
            .named_imports
            .partition_point(|(import_name, _)| *import_name < bound_name);

        let later_imports = self.named_imports.get(first_place..).unwrap_or_default();

        // read the run of imports with the name and keep one kind of import
        later_imports
            .iter()
            .take_while(|(import_name, _)| *import_name == bound_name)
            .map(|(_, import_place)| *import_place)
            .filter(|import_place| self.import_kind(*import_place) == import_kind)
            .collect()
    }

    /// Lists the places of the wildcard imports of one kind, in file order.
    fn list_wildcard_imports(&self, import_kind: ImportKind) -> Vec<usize> {
        let mut wildcard_imports = self.wildcard_imports.clone();
        wildcard_imports.retain(|import_place| self.import_kind(*import_place) == import_kind);
        wildcard_imports
    }

    /// Returns what the import at a place brings in.
    fn import_kind(&self, import_place: usize) -> ImportKind {
        match self.file_facts.imports.get(import_place) {
            Some(jvm_import) if jvm_import.is_static => ImportKind::StaticMember,
            _ => ImportKind::Name,
        }
    }
}

/// Lists the places of the distinct wildcard imports in file order, up to the limit of one file.
fn list_wildcard_imports(jvm_imports: &[JvmImport]) -> Vec<usize> {
    let mut listed_imports = HashSet::new();
    let wildcard_imports = jvm_imports
        .iter()
        .enumerate()
        .filter(|(_, jvm_import)| jvm_import.is_wildcard);

    // pass over an import that repeats an earlier one
    wildcard_imports
        .filter(|(_, jvm_import)| listed_imports.insert((jvm_import.name, jvm_import.is_static)))
        .map(|(import_place, _)| import_place)
        .take(MAXIMUM_WILDCARD_IMPORTS)
        .collect()
}

/// Returns the name that an import binds in its file, which is its alias or the last name of what it imports.
fn to_import_name(link_index: &LinkIndex<'_>, jvm_import: &JvmImport) -> FactId {
    if jvm_import.alias != NO_FACT {
        return jvm_import.alias;
    }

    // take the last name of what the import brings in
    let import_text = link_index.name_table.text(jvm_import.name);
    let last_name = import_text.rsplit('.').next().unwrap_or(import_text);
    link_index.name_table.find(last_name).unwrap_or(NO_FACT)
}
