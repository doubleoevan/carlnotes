//! Lists where a name of one C# file can come from, in the order in which the compiler looks: the namespaces around the
//! code from the inner to the outer, then the aliases and the usings of the file together with those of its project.

use std::cell::OnceCell;
use std::collections::{HashMap, HashSet};

use crate::csharp_syntax::project_names::{LISTED_NAMESPACE, NAMESPACE_NAME, UsingAlias, UsingList, VisibleUsing};
use crate::name_table::NameTable;
use crate::typed_languages::declared_names::{DeclaredKind, DeclaredName, FileId, PackageNames};
use crate::typed_languages::facts::{FactId, FileFacts, NO_FACT};
use crate::typed_languages::link_index::LinkIndex;

/// Limits the namespaces that one file is searched in side by side. Few files declare more than one.
const MAXIMUM_FILE_NAMESPACES: usize = 16;

/// Limits the namespaces around the code of a file that a search steps through, those side by side included. No public
/// file has more than twelve.
const MAXIMUM_ENCLOSING_NAMESPACES: usize = 32;

/// Limits the declarations of one name that a search compares.
pub(crate) const MAXIMUM_DECLARATIONS: usize = 256;

/// Holds a namespace whose types a file can name by their own names.
#[derive(Clone, Copy, Debug)]
pub(crate) struct VisibleNamespace<'link> {
    /// Names the namespace. The one outside every namespace has no name.
    pub(crate) name: FactId,
    /// Holds what the files of the read declare in it.
    pub(crate) package_names: Option<&'link PackageNames>,
    /// Says whether a rule lists a type, an extension method or an attribute of it, or a NuGet package ships one.
    pub(crate) is_listed: bool,
    /// Marks the other file whose using makes it count.
    pub(crate) using_file: FileId,
}

/// Holds one step of the search. Two namespaces of one step that both supply a name leave it unresolved.
#[derive(Debug, Default)]
pub(crate) struct NameScope<'link> {
    /// Says whether the namespaces are around the code. Only such a one can start a dotted name.
    pub(crate) is_enclosing: bool,
    /// Lists the given names, which come before the namespaces of the step.
    pub(crate) aliases: Vec<UsingAlias>,
    /// Lists the namespaces.
    pub(crate) namespaces: Vec<VisibleNamespace<'link>>,
    /// Lists the types whose static members and nested types count.
    pub(crate) static_types: Vec<VisibleUsing>,
    /// Lists the type of the repository that each of them names, once a search asks for it.
    pub(crate) outer_types: OnceCell<Vec<Option<u32>>>,
}

/// Holds the steps of the search for the names of one file, and the projects whose files it can see.
#[derive(Debug, Default)]
pub struct VisibleNames<'link> {
    /// Lists the steps in their order.
    pub(crate) name_scopes: Vec<NameScope<'link>>,
    /// Marks the project of the file.
    own_project: u32,
    /// Holds the projects that the file's project references.
    seen_projects: Option<&'link HashSet<u32>>,
    /// Holds the first and the last file of all these projects, or nothing for a file with no project.
    seen_files: Option<(FileId, FileId)>,
    /// Finds a local function by its name. The value is its index among the functions of the file.
    pub(crate) local_functions: HashMap<FactId, usize>,
}

impl<'link> VisibleNames<'link> {
    /// Lists the steps of the search for the names of one file.
    pub fn new(link_index: &'link LinkIndex<'_>, file_id: FileId, file_facts: &FileFacts) -> Self {
        let own_project = link_index.file_site(file_id).workspace_id;
        let (mut inner_usings, mut outer_usings) = list_file_usings(file_id, file_facts);
        if let Some(project_usings) = link_index.project_names.list_usings(own_project) {
            outer_usings.add_using_list(project_usings);
        }

        // the usings inside a namespace come right after that namespace. such a using can leave out the names of the
        // namespaces around it
        let mut name_scopes = list_enclosing_scopes(link_index, file_facts);
        for inner_using in &mut inner_usings.namespaces {
            inner_using.name = find_used_namespace(link_index, &name_scopes, inner_using.name);
        }

        // leave out a step that supplies nothing
        let inner_scope = to_using_scope(link_index, inner_usings);
        let has_inner_names = !inner_scope.aliases.is_empty() || !inner_scope.namespaces.is_empty();
        if has_inner_names || !inner_scope.static_types.is_empty() {
            let inner_scope_index = usize::from(name_scopes.len() > 1);
            name_scopes.insert(inner_scope_index, inner_scope);
        }
        name_scopes.push(to_using_scope(link_index, outer_usings));

        // find the run of files that holds every project the file sees
        let seen_projects = link_index.workspace_builds.list_seen_workspaces(own_project);
        let every_project = std::iter::once(own_project).chain(seen_projects.into_iter().flatten().copied());
        let seen_files = every_project
            .filter_map(|project_index| link_index.list_workspace_files(project_index))
            .reduce(|(first_file, last_file), (other_first_file, other_last_file)| {
                (first_file.min(other_first_file), last_file.max(other_last_file))
            });
        Self {
            name_scopes,
            own_project,
            seen_projects,
            seen_files,
            local_functions: list_local_functions(file_facts),
        }
    }

    /// Lists the declarations of a name that the file's project sees. Those of the project itself hide the others. A
    /// file with no project sees every declaration.
    pub(crate) fn list_visible_declarations(
        &self,
        link_index: &LinkIndex<'_>,
        every_declared: &[DeclaredName],
        wanted_kind: DeclaredKind,
    ) -> Vec<DeclaredName> {
        let Some((first_file, last_file)) = self.seen_files else {
            return list_every_declaration(every_declared, wanted_kind);
        };

        // the declarations are in the order of their files, so those of far projects are never read
        let first_index = every_declared.partition_point(|declared_name| declared_name.file_id < first_file);
        let later_declared = every_declared.get(first_index..).unwrap_or_default();
        let to_project = |declared_name: &DeclaredName| link_index.file_site(declared_name.file_id).workspace_id;
        let sees_project = |project_index: u32| {
            let seen_projects = self.seen_projects;
            project_index == self.own_project
                || seen_projects.is_some_and(|project_indexes| project_indexes.contains(&project_index))
        };

        // stop at the last file that the project sees
        let mut seen_declared: Vec<DeclaredName> = later_declared
            .iter()
            .take_while(|declared_name| declared_name.file_id <= last_file)
            .take(MAXIMUM_DECLARATIONS)
            .filter(|declared_name| declared_name.kind == wanted_kind && sees_project(to_project(declared_name)))
            .copied()
            .collect();

        // a type of the project hides one of the same full name in a project that it references
        let is_in_own_project = |declared_name: &DeclaredName| to_project(declared_name) == self.own_project;
        if seen_declared.iter().any(is_in_own_project) {
            seen_declared.retain(is_in_own_project);
        }
        seen_declared
    }
}

/// Lists the declarations of a name in every file. The limit counts those of another kind too.
pub(crate) fn list_every_declaration(every_declared: &[DeclaredName], wanted_kind: DeclaredKind) -> Vec<DeclaredName> {
    every_declared
        .iter()
        .take(MAXIMUM_DECLARATIONS)
        .filter(|declared_name| declared_name.kind == wanted_kind)
        .copied()
        .collect()
}

/// Lists the usings and the aliases that a file holds inside a namespace, then its other ones.
fn list_file_usings(file_id: FileId, file_facts: &FileFacts) -> (UsingList, UsingList) {
    let (mut inner_usings, mut outer_usings) = (UsingList::default(), UsingList::default());
    for import_fact in &file_facts.imports {
        let using_list = if import_fact.is_inside_namespace {
            &mut inner_usings
        } else {
            &mut outer_usings
        };

        // no other file adds the using
        let visible_using = VisibleUsing {
            name: import_fact.name,
            using_file: NO_FACT,
        };
        using_list.add_using(visible_using, import_fact.is_static);
    }

    // an alias belongs to the same place as the usings around it
    for type_alias in &file_facts.type_aliases {
        let using_list = if type_alias.is_inside_namespace {
            &mut inner_usings
        } else {
            &mut outer_usings
        };
        using_list.add_alias(UsingAlias {
            name: type_alias.name,
            aliased_name: file_facts.to_written_name(type_alias.written_type),
            alias_file: file_id,
        });
    }
    (inner_usings, outer_usings)
}

/// Lists a step for each namespace around the code, from the inner to the outer. The last step holds the types outside
/// every namespace. The namespaces of a file with several of them stand side by side.
fn list_enclosing_scopes<'link>(link_index: &'link LinkIndex<'_>, file_facts: &FileFacts) -> Vec<NameScope<'link>> {
    let mut file_namespaces: Vec<FactId> = Vec::new();
    let type_namespaces = file_facts.types.iter().map(|type_fact| type_fact.package_name);

    // keep each namespace once
    for namespace_name in std::iter::once(file_facts.package_name).chain(type_namespaces) {
        let is_new_namespace = namespace_name != NO_FACT && !file_namespaces.contains(&namespace_name);
        if is_new_namespace && file_namespaces.len() < MAXIMUM_FILE_NAMESPACES {
            file_namespaces.push(namespace_name);
        }
    }

    // step outward until no namespace is left
    let to_scope = |namespace_names: &[FactId]| NameScope {
        is_enclosing: true,
        namespaces: namespace_names
            .iter()
            .map(|namespace_name| to_visible_namespace(link_index, *namespace_name, NO_FACT))
            .collect(),
        ..NameScope::default()
    };
    let mut name_scopes = Vec::new();
    let mut namespace_count = 0;
    while !file_namespaces.is_empty() && namespace_count < MAXIMUM_ENCLOSING_NAMESPACES {
        namespace_count += file_namespaces.len();
        name_scopes.push(to_scope(&file_namespaces));

        // go on with the namespaces around these
        let enclosed_namespaces = file_namespaces.into_iter();
        let mut outer_namespaces: Vec<FactId> = enclosed_namespaces
            .filter_map(|namespace_name| find_outer_namespace(&link_index.name_table, namespace_name))
            .collect();
        outer_namespaces.sort_unstable();
        outer_namespaces.dedup();
        file_namespaces = outer_namespaces;
    }

    // end with the types outside every namespace
    name_scopes.push(to_scope(&[NO_FACT]));
    name_scopes
}

/// Finds the namespace that a using inside a namespace names, such as `Acme.Shop.Billing` for `using Billing` inside
/// `Acme.Shop.Orders`. The nearest one counts.
fn find_used_namespace(link_index: &LinkIndex<'_>, enclosing_scopes: &[NameScope<'_>], written_name: FactId) -> FactId {
    let name_table = &link_index.name_table;
    let written_text = name_table.text(written_name);
    let enclosing_namespaces = enclosing_scopes.iter().flat_map(|name_scope| &name_scope.namespaces);

    // write the name after each namespace around it
    let mut full_names = enclosing_namespaces
        .filter(|visible_namespace| visible_namespace.name != NO_FACT)
        .filter_map(|visible_namespace| {
            let namespace_text = name_table.text(visible_namespace.name);
            name_table.find(&format!("{namespace_text}.{written_text}"))
        });

    // keep the written name if it starts at no namespace around it
    full_names
        .find(|full_name| link_index.project_names.has_mark(*full_name, NAMESPACE_NAME))
        .unwrap_or(written_name)
}

/// Finds the namespace around a namespace.
fn find_outer_namespace(name_table: &NameTable, namespace_name: FactId) -> Option<FactId> {
    let (outer_namespace_text, _) = name_table.text(namespace_name).rsplit_once('.')?;
    name_table.find(outer_namespace_text)
}

/// Makes a step of a list of usings. A namespace that holds no known type is left out.
fn to_using_scope<'link>(link_index: &'link LinkIndex<'_>, using_list: UsingList) -> NameScope<'link> {
    let every_namespace = using_list
        .namespaces
        .iter()
        .map(|visible_using| to_visible_namespace(link_index, visible_using.name, visible_using.using_file));
    NameScope {
        is_enclosing: false,
        namespaces: every_namespace
            .filter(|visible_namespace| visible_namespace.is_listed || visible_namespace.package_names.is_some())
            .collect(),
        aliases: using_list.aliases,
        static_types: using_list.static_types,
        outer_types: OnceCell::new(),
    }
}

/// Finds what a namespace holds.
pub(crate) fn to_visible_namespace<'link>(
    link_index: &'link LinkIndex<'_>,
    namespace_name: FactId,
    using_file: FileId,
) -> VisibleNamespace<'link> {
    VisibleNamespace {
        name: namespace_name,
        package_names: link_index.declared_names.find_package(namespace_name),
        is_listed: link_index.project_names.has_mark(namespace_name, LISTED_NAMESPACE),
        using_file,
    }
}

/// Finds each local function of a file by its name. The first of a name counts.
fn list_local_functions(file_facts: &FileFacts) -> HashMap<FactId, usize> {
    let mut local_functions = HashMap::new();
    let file_functions = file_facts.functions.iter().enumerate();
    for (function_index, function_fact) in file_functions.filter(|(_, function_fact)| function_fact.is_local) {
        local_functions.entry(function_fact.name).or_insert(function_index);
    }
    local_functions
}
