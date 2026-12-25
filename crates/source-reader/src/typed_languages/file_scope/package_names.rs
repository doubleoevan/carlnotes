//! Lists the declarations of a name in one package and lets the build choose among several files.

use crate::import_resolver::workspace_builds::FileSite;
use crate::typed_languages::declared_names::{DeclaredName, FileId};
use crate::typed_languages::facts::{FactId, NO_FACT};
use crate::typed_languages::file_scope::{FileScope, NameResolution, ResolutionKind, WantedDeclaration};

/// Limits the declarations of one full name that a lookup compares.
const MAXIMUM_DECLARATIONS: usize = 256;

impl<'paths> FileScope<'_, 'paths> {
    /// Lists the declarations of a name at the top level of a package, with the selected files outside the read that
    /// are named after it. The build chooses among several files.
    pub(crate) fn find_in_package(
        &self,
        (package_name, package_text): (Option<FactId>, &str),
        (own_name, own_text): (Option<FactId>, &str),
        wanted_declaration: WantedDeclaration,
    ) -> NameResolution<'paths> {
        // find the name's declarations in the read's files and the files outside the read that are named after it
        let link_index = self.link_index;
        let every_declared: &[DeclaredName] = match (package_name, own_name) {
            (Some(package_name), Some(own_name)) => link_index.declared_names.find(package_name, own_name),
            _ => &[],
        };
        let mut outside_paths = self.list_outside_paths(package_text, own_text, wanted_declaration);

        // take the declarations of the file's own workspace first. the build chooses them before any other file
        let mut declared_names = if outside_paths.is_empty() {
            self.list_own_declared(every_declared, wanted_declaration)
        } else {
            Vec::new()
        };

        // let the build choose among every file that declares the name otherwise
        if declared_names.is_empty() {
            declared_names.extend(
                every_declared
                    .iter()
                    .filter(|declared_name| wanted_declaration.takes(declared_name.kind))
                    .take(MAXIMUM_DECLARATIONS),
            );
            self.keep_chosen(&mut declared_names, &mut outside_paths);
        }

        // say what the lookup found
        let resolution_kind = if !declared_names.is_empty() {
            ResolutionKind::Declared
        } else if outside_paths.is_empty() {
            ResolutionKind::Unknown
        } else {
            ResolutionKind::OutsideRead
        };
        NameResolution {
            kind: resolution_kind,
            name: own_name.unwrap_or(NO_FACT),
            declared_names,
            rest_names: Vec::new(),
            outside_paths,
            outside_name: NO_FACT,
        }
    }

    /// Lists the wanted declarations of a name in the file's own workspace that the build chooses before any other
    /// file. Those of the file's own source set win over those outside the test source sets. Lists nothing if the
    /// workspace has none. The declarations are in the order of their files.
    fn list_own_declared(
        &self,
        every_declared: &[DeclaredName],
        wanted_declaration: WantedDeclaration,
    ) -> Vec<DeclaredName> {
        let link_index = self.link_index;
        let own_site = link_index.file_site(self.file_id);
        let Some((first_file, last_file)) = link_index.list_workspace_files(own_site.workspace_id) else {
            return Vec::new();
        };

        // skip the declarations before the workspace's first file
        let first_index = every_declared.partition_point(|declared_name| declared_name.file_id < first_file);
        let later_declared = every_declared.get(first_index..).unwrap_or_default();

        // read the workspace's declarations up to its last file
        let own_declared = later_declared
            .iter()
            .take_while(|declared_name| declared_name.file_id <= last_file)
            .take(MAXIMUM_DECLARATIONS)
            .filter(|declared_name| wanted_declaration.takes(declared_name.kind))
            .filter(|declared_name| link_index.file_site(declared_name.file_id).workspace_id == own_site.workspace_id);

        // prefer the declarations of the file's own source set
        let own_set_declared: Vec<DeclaredName> = own_declared
            .clone()
            .filter(|declared_name| link_index.file_site(declared_name.file_id).source_set == own_site.source_set)
            .copied()
            .collect();
        if !own_set_declared.is_empty() {
            return own_set_declared;
        }

        // take the declarations outside the test source sets otherwise
        own_declared
            .filter(|declared_name| !link_index.file_site(declared_name.file_id).is_test)
            .copied()
            .collect()
    }

    /// Keeps the declarations and the files outside the read that the build chooses among the files that declare a
    /// name. The declarations are in the order of their files.
    fn keep_chosen(&self, declared_names: &mut Vec<DeclaredName>, outside_paths: &mut Vec<&'paths str>) {
        // list the files that declare the name
        let link_index = self.link_index;
        let mut candidate_files: Vec<FileId> = declared_names
            .iter()
            .map(|declared_name| declared_name.file_id)
            .collect();
        candidate_files.dedup();

        // list the site of each of these files, then of each file outside the read
        let mut candidate_sites: Vec<FileSite> = candidate_files
            .iter()
            .map(|file_id| link_index.file_site(*file_id))
            .collect();
        candidate_sites.extend(outside_paths.iter().map(|path| link_index.site_of_path(path)));
        if candidate_sites.is_empty() {
            return;
        }

        // keep what the build chose. the chosen indexes rise and so do the files
        let chosen_indexes = link_index
            .workspace_builds
            .choose_indexes(link_index.file_site(self.file_id), &candidate_sites);
        let chosen_files: Vec<FileId> = chosen_indexes
            .iter()
            .filter_map(|candidate_index| candidate_files.get(*candidate_index).copied())
            .collect();
        declared_names.retain(|declared_name| chosen_files.binary_search(&declared_name.file_id).is_ok());

        // keep the chosen files outside the read. their indexes follow the indexes of the read's files
        let mut outside_file_count = candidate_files.len();
        outside_paths.retain(|_| {
            outside_file_count += 1;
            chosen_indexes.binary_search(&(outside_file_count - 1)).is_ok()
        });
    }
}
