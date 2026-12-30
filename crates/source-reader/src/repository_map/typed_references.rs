//! Links each Java, Kotlin, C# and Swift file of a read to the other selected files once every file is read.
//!
//! The link also lists the candidates of the Performance and Security checks, the lines that register a route and the
//! uses of packages outside the selection. All of them need the types of other files.

use std::collections::BTreeSet;
use std::iter;
use std::panic::{self, AssertUnwindSafe};

use crate::csharp_syntax::called_methods::CalledMethods;
use crate::csharp_syntax::package_members::PackageMembers;
use crate::csharp_syntax::package_tables::RepositoryPackages;
use crate::csharp_syntax::package_types::PackageTypes;
use crate::csharp_syntax::package_uses::list_csharp_package_uses;
use crate::csharp_syntax::page_links::PageLinks;
use crate::csharp_syntax::performance_checks::{CSharpFindings, find_lazy_entities, list_csharp_candidates};
use crate::csharp_syntax::project_names::ProjectNames;
use crate::csharp_syntax::rule_files::CSharpRuleFiles;
use crate::csharp_syntax::security_checks::list_csharp_security_candidates;
use crate::file_reading::{FileReading, LinkFacts, LinkGroup};
use crate::import_resolver::dotnet_projects::DotnetProjects;
use crate::import_resolver::swift_modules::SwiftModules;
use crate::import_resolver::workspace_builds::WorkspaceBuilds;
use crate::jvm_syntax::rule_files::JvmRuleFiles;
use crate::jvm_syntax::selected_files::SelectedFiles;
use crate::language::SyntaxLanguage;
use crate::name_table::{NameTable, SharedNames};
use crate::packed_numbers::FactReader;
use crate::packed_readings::{PackedReading, PackedReadings};
use crate::read_result::{PackageEcosystem, SourceCall};
use crate::repository_map::linked_results::{add_candidates, add_edges, add_package_uses, list_linked_readings};
use crate::shared_text::{SharedText, TextPool};
use crate::swift_syntax::settled_names::{
    add_nested_aliases, settle_aliased_extensions, settle_extensions, settle_properties,
};
use crate::swift_syntax::value_lists::SwiftValueRule;
use crate::typed_languages::declarations::{add_aliased_types, add_declarations, list_aliased_types};
use crate::typed_languages::declared_names::FileId;
use crate::typed_languages::file_links::{FileLinks, link_file};
use crate::typed_languages::file_scope::FileScope;
use crate::typed_languages::link_index::LinkIndex;
use crate::typed_languages::linked_rules::LinkedRules;
use crate::typed_languages::package_uses::list_package_uses;
use crate::typed_languages::packed_facts::{FactScope, unpack_facts};
use crate::typed_languages::performance_checks::list_performance_candidates;
use crate::typed_languages::security_checks::list_security_candidates;
use crate::typed_languages::value_typing::FileTyping;

/// Starts the observation of a C# candidate.
const CSHARP_NAME: &str = "C#";

/// Holds what the link needs beside the files' own facts.
pub struct TypedLinkInput<'read> {
    /// Lists every selected path of the read request. A read can hold only some of them.
    pub request_paths: &'read [String],
    /// Holds each name of the files that the link reads.
    pub name_table: NameTable,
    /// Says which files the link reads.
    pub linked_platform: LinkedPlatform<'read>,
    /// Holds the Maven modules and the Gradle projects, or the .NET projects, with what each one depends on.
    pub workspace_builds: &'read WorkspaceBuilds,
    /// Says whether the inspection kind reads the uses of packages.
    pub should_read_packages: bool,
}

/// Holds what the files of one run of the link share.
struct SharedReadState<'run> {
    /// Holds the queries of the read's C# methods and the calls of its loops.
    called_methods: &'run mut CalledMethods,
    /// Holds one text for each path and each operation that many files name.
    text_pool: &'run mut TextPool,
}

/// Says which files one run of the link reads, with what only their platform has. A name of one platform never leads to
/// a file of the other one.
#[derive(Clone, Copy)]
pub enum LinkedPlatform<'read> {
    /// Links the Java and Kotlin files.
    Jvm {
        /// Holds the rule files of the inspection kind.
        rule_files: &'read JvmRuleFiles,
    },
    /// Links the C# files.
    Dotnet {
        /// Holds the rule files of the inspection kind.
        rule_files: &'read CSharpRuleFiles,
        /// Holds the usings and the packages that the project files name.
        dotnet_projects: &'read DotnetProjects,
    },
    /// Links the Swift files.
    Swift {
        /// Says what the members of types outside the repository return.
        value_rule: &'read SwiftValueRule,
        /// Finds the modules of a file and of an import.
        swift_modules: &'read SwiftModules,
    },
}

impl<'read> LinkedPlatform<'read> {
    /// Says which readings hold the facts of the platform's files.
    fn link_group(self) -> LinkGroup {
        match self {
            Self::Jvm { .. } => LinkGroup::Jvm,
            Self::Dotnet { .. } => LinkGroup::CSharp,
            Self::Swift { .. } => LinkGroup::Swift,
        }
    }

    /// Starts the index with the rule lists of the platform.
    fn start_index(
        self,
        request_paths: &'read [String],
        mut name_table: NameTable,
        workspace_builds: &'read WorkspaceBuilds,
        should_read_packages: bool,
    ) -> LinkIndex<'read> {
        match self {
            Self::Jvm { rule_files } => {
                let linked_rules = LinkedRules::new(rule_files, &mut name_table);
                let selected_files = SelectedFiles::new(request_paths.iter().map(String::as_str));
                LinkIndex::new(name_table, linked_rules, selected_files, workspace_builds)
            }
            Self::Dotnet {
                rule_files,
                dotnet_projects,
            } => {
                let linked_rules = LinkedRules::of_csharp(rule_files, &mut name_table);
                let project_usings = dotnet_projects.list_project_usings();
                let mut project_names = ProjectNames::new(&mut name_table, &linked_rules.listed_names, project_usings);

                // the tables of packages are long, so only a kind that reads the uses of packages reads them. the types
                // that a member yields need their packages too, so the types come last
                let mut package_members = PackageMembers::default();
                let package_types = if should_read_packages {
                    let declared_packages = dotnet_projects.list_declared_packages();
                    let repository_packages =
                        RepositoryPackages::new(declared_packages, &dotnet_projects.list_built_packages());

                    // mark the names of both tables for the project names
                    package_members = PackageMembers::read(&mut name_table, &mut project_names, &repository_packages);
                    PackageTypes::read(&mut name_table, &mut project_names, &repository_packages)
                } else {
                    PackageTypes::default()
                };

                // only a Java or Kotlin link looks at the selected files
                let no_selected_files = SelectedFiles::new(iter::empty());
                let mut link_index = LinkIndex::new(name_table, linked_rules, no_selected_files, workspace_builds);

                // add what only a C# link looks at
                link_index.project_names = project_names;
                link_index.package_types = package_types;
                link_index.package_members = package_members;
                link_index
            }
            Self::Swift {
                value_rule,
                swift_modules,
            } => {
                let linked_rules = LinkedRules::of_swift(value_rule, &mut name_table);
                let no_selected_files = SelectedFiles::new(iter::empty());
                let mut link_index = LinkIndex::new(name_table, linked_rules, no_selected_files, workspace_builds);

                // the modules say which files can use a name
                link_index.swift_names.swift_modules = Some(swift_modules);
                link_index
            }
        }
    }
}

/// Adds the references, the calls, the candidates and the package uses of each file of a platform. The readings are in
/// path order. Returns the indexes of the readings whose link failed, in rising order.
pub fn add_typed_references(link_input: TypedLinkInput<'_>, packed_readings: &mut PackedReadings) -> Vec<usize> {
    let TypedLinkInput {
        request_paths,
        name_table,
        linked_platform,
        workspace_builds,
        should_read_packages,
    } = link_input;
    let PackedReadings {
        reading_list: readings,
        shared_texts,
    } = packed_readings;
    let linked_readings = list_linked_readings(request_paths, readings, linked_platform.link_group());
    if linked_readings.is_empty() {
        return Vec::new();
    }

    // unpack only the declarations of a reading's facts for the index
    let read_declarations = |reading_index: usize| {
        let link_facts = readings
            .get(reading_index)
            .and_then(|packed_reading| packed_reading.link_facts.as_ref());
        let packed_facts = link_facts.map(|link_facts| &*link_facts.packed_facts);
        unpack_facts(packed_facts.unwrap_or_default(), FactScope::Declarations)
    };

    // index the files of the read. the id of a file follows the path order
    let mut link_index = linked_platform.start_index(request_paths, name_table, workspace_builds, should_read_packages);
    for (reading_index, file_path) in &linked_readings {
        link_index.add_file(file_path, *reading_index, &read_declarations(*reading_index));
    }

    // join each Swift extension with its type. an alias can stand inside a type, so its place comes first
    let is_swift = matches!(linked_platform, LinkedPlatform::Swift { .. });
    let alias_files: Vec<(FileId, usize)> = (0..)
        .zip(&linked_readings)
        .map(|(file_id, (reading_index, _))| (file_id, *reading_index))
        // leave out the files that declare no alias
        .filter(|(file_id, _)| {
            let linked_file = link_index.linked_file(*file_id);
            linked_file.is_some_and(|linked_file| linked_file.has_type_aliases)
        })
        .collect();
    if is_swift {
        settle_extensions(&mut link_index);

        // an alias inside a type needs the types of every file
        for (file_id, reading_index) in &alias_files {
            let file_facts = read_declarations(*reading_index);
            add_nested_aliases(&mut link_index, *file_id, &file_facts);
        }
    }

    // settle what each alias names before a declaration uses an alias
    for (file_id, reading_index) in &alias_files {
        let file_facts = read_declarations(*reading_index);
        add_aliased_types(&mut link_index, *file_id, &file_facts);
    }

    // a Swift alias can stand for one of another module, and an extension can continue the type behind an alias
    if is_swift {
        let mut aliased_types = Vec::new();
        for (file_id, reading_index) in &alias_files {
            let file_facts = read_declarations(*reading_index);
            aliased_types.extend(list_aliased_types(&mut FileScope::new(
                &link_index,
                *file_id,
                &file_facts,
            )));
        }
        link_index.aliased_types.extend(aliased_types.iter().copied());
        settle_aliased_extensions(&mut link_index, &aliased_types);
    }

    // add the declarations of each file once every alias is settled
    link_index.project_types.reserve_members();
    for (file_id, (reading_index, _)) in (0..).zip(&linked_readings) {
        add_declarations(&mut link_index, file_id, &read_declarations(*reading_index));
    }

    // a Swift property can have the type of a member that another file declares
    if is_swift {
        settle_properties(&mut link_index);
    }

    // find the entities whose relations load late, once every declaration is known
    if let Some(performance_lists) = &link_index.linked_rules.csharp_performance_lists {
        let lazy_entities = find_lazy_entities(&link_index, performance_lists);
        if let Some(performance_lists) = &mut link_index.linked_rules.csharp_performance_lists {
            performance_lists.loop_query.lazy_entities = lazy_entities;
        }
    }

    // link one file at a time. the entries of many files name one path or one operation
    let mut text_pool = TextPool::default();
    if matches!(linked_platform, LinkedPlatform::Dotnet { .. }) {
        add_page_references(&link_index, readings, shared_texts, &mut text_pool);
    }
    let mut called_methods = CalledMethods::default();
    let mut failed_indexes = Vec::new();
    for (file_id, (reading_index, _)) in (0..).zip(&linked_readings) {
        // pass over a file of another part of a split read, which has no links of its own
        let Some(packed_reading) = readings
            .get_mut(*reading_index)
            .filter(|packed_reading| !packed_reading.has_declared_names_only())
        else {
            continue;
        };

        // take the file's facts out of its reading, so they are gone before the next file's facts are read
        let Some(link_facts) = packed_reading.link_facts.take() else {
            continue;
        };

        // unpack all of the file's facts and link the file
        let caught_link = panic::catch_unwind(AssertUnwindSafe(|| {
            let file_facts = unpack_facts(&link_facts.packed_facts, FactScope::Everything);
            let file_typing = FileTyping::new(FileScope::new(&link_index, file_id, &file_facts));
            let mut shared_read_state = SharedReadState {
                called_methods: &mut called_methods,
                text_pool: &mut text_pool,
            };
            packed_reading.change_reading(shared_texts, |file_reading| {
                link_reading(file_typing, should_read_packages, file_reading, &mut shared_read_state);
            });
        }));

        // count a panic as a failure of that file alone
        if caught_link.is_err() {
            failed_indexes.push(*reading_index);
        }
    }

    // add the findings that need the queries and the loops of every file
    if let Some(performance_lists) = &link_index.linked_rules.csharp_performance_lists {
        let check_name = &performance_lists.loop_query.check_name;
        for (file_id, csharp_findings) in called_methods.list_findings(&link_index, check_name) {
            // add the findings to the reading of their file
            let linked_reading = linked_readings.get(file_id as usize);
            let packed_reading = linked_reading.and_then(|(reading_index, _)| readings.get_mut(*reading_index));

            // open the reading once for all of its findings
            if let Some(packed_reading) = packed_reading {
                packed_reading.change_reading(shared_texts, |file_reading| {
                    add_csharp_findings(file_reading, &csharp_findings, &mut text_pool);
                });
            }
        }
    }

    failed_indexes
}

/// Writes the C# files that each page names into the page's map entry. A page has no calls.
fn add_page_references(
    link_index: &LinkIndex<'_>,
    readings: &mut [PackedReading],
    shared_texts: &SharedNames,
    text_pool: &mut TextPool,
) {
    // take the names that each page keeps for its link
    let is_page = |link_facts: &mut LinkFacts| link_facts.link_group == LinkGroup::CSharpPage;
    let mut page_readings = readings
        .iter_mut()
        .filter_map(|packed_reading| Some((packed_reading.link_facts.take_if(is_page)?, packed_reading)))
        .peekable();

    // skip the sort for a read with no page
    if page_readings.peek().is_none() {
        return;
    }

    // the declared types are sorted once for all pages
    let page_links = PageLinks::new(link_index);

    // add the files of the types that each page names
    for (link_facts, page_reading) in page_readings {
        let type_names = FactReader::new(&link_facts.packed_facts).read_ids();

        // write their paths into the map entry of the page
        page_reading.change_reading(shared_texts, |file_reading| {
            let source_file = &mut file_reading.source_file;
            let referenced_paths = page_links.list_referenced_files(&source_file.path, &type_names);
            add_edges(source_file, &referenced_paths, &BTreeSet::new(), &[], text_pool);
        });
    }
}

/// Links the edges of one file first, then the candidates and the package uses that read what the edges resolved.
fn link_reading(
    mut file_typing: FileTyping<'_, '_>,
    should_read_packages: bool,
    file_reading: &mut FileReading,
    shared_read_state: &mut SharedReadState<'_>,
) {
    // link the file's edges
    let link_index = file_typing.link_index();
    let file_links = link_file(&mut file_typing);

    // list the candidates of the Performance checks and of the Security checks that the inspection kind runs
    let mut found_candidates = Vec::new();
    if let Some(performance_lists) = &link_index.linked_rules.performance_lists {
        found_candidates = list_performance_candidates(&mut file_typing, performance_lists);
    }

    // C# has checks of its own
    if let Some(performance_lists) = &link_index.linked_rules.csharp_performance_lists {
        let csharp_findings =
            list_csharp_candidates(&mut file_typing, performance_lists, shared_read_state.called_methods);
        add_csharp_findings(file_reading, &csharp_findings, shared_read_state.text_pool);
    }
    if let Some(security_lists) = &link_index.linked_rules.csharp_security_lists {
        found_candidates = list_csharp_security_candidates(&mut file_typing, security_lists);
    }

    // the checks of Java and Kotlin are an empty list for C#
    found_candidates.extend(list_security_candidates(
        &mut file_typing,
        &link_index.linked_rules.security_checks,
    ));

    // list the uses of packages if the inspection kind reads them
    let file_language = file_typing.file_facts().language;
    let package_uses = match file_language {
        _ if !should_read_packages => Vec::new(),
        SyntaxLanguage::CSharp => list_csharp_package_uses(&mut file_typing),
        _ => list_package_uses(&mut file_typing),
    };

    // name the file's language for the observations of the candidates
    let (language_name, package_ecosystem) = match file_language {
        SyntaxLanguage::CSharp => (CSHARP_NAME, PackageEcosystem::NuGet),
        SyntaxLanguage::Kotlin => ("Kotlin", PackageEcosystem::Maven),
        SyntaxLanguage::Swift => ("Swift", PackageEcosystem::Swift),
        _ => ("Java", PackageEcosystem::Maven),
    };

    // write what the link found into the file's reading
    add_links(file_reading, link_index, &file_links, shared_read_state.text_pool);
    add_candidates(
        file_reading,
        language_name,
        &found_candidates,
        shared_read_state.text_pool,
    );
    add_package_uses(
        file_reading,
        package_ecosystem,
        &link_index.name_table,
        shared_read_state.text_pool,
        &package_uses,
    );
}

/// Writes the lines that run a query and the candidates of the C# Performance checks into a file's reading.
fn add_csharp_findings(file_reading: &mut FileReading, csharp_findings: &CSharpFindings<'_>, text_pool: &mut TextPool) {
    let query_lines = csharp_findings
        .query_lines
        .iter()
        .map(|query_line| *query_line as usize);
    file_reading.source_file.queries.extend(query_lines);
    add_candidates(file_reading, CSHARP_NAME, &csharp_findings.found_candidates, text_pool);
}

/// Writes a file's edges into its map entry.
fn add_links(
    file_reading: &mut FileReading,
    link_index: &LinkIndex<'_>,
    file_links: &FileLinks<'_>,
    text_pool: &mut TextPool,
) {
    // write the references, the unresolved imports and the route lines
    let source_file = &mut file_reading.source_file;
    add_edges(
        source_file,
        &file_links.referenced_paths,
        &file_links.unresolved_names,
        &file_links.route_lines,
        text_pool,
    );

    // allocate the calls once. a list that grows keeps room for calls that never come
    let mut source_calls = Vec::with_capacity(file_links.linked_calls.len());
    source_calls.extend(file_links.linked_calls.iter().filter_map(|linked_call| {
        Some(SourceCall {
            name: link_index.name_table.shared_text(linked_call.name)?,
            path: text_pool.to_shared_text(link_index.path(linked_call.file_id)),
            line: linked_call.line as usize,
        })
    }));
    source_file.calls = source_calls;

    // name each package once, in the order of the names
    let mut resolved_packages: Vec<SharedText> = file_links
        .resolved_packages
        .iter()
        .filter_map(|package_name| link_index.name_table.shared_text(*package_name))
        .collect();

    // list each package once
    resolved_packages.sort_unstable();
    resolved_packages.dedup();
    source_file.resolved_packages = resolved_packages;
}
