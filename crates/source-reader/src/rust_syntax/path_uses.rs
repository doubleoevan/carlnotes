//! Lists what a resolved Rust path uses: its import, its call, its package use and a crate that nothing declares.

use tree_sitter::Node;

use super::Reader;
use super::file_links::{ItemPath, LinkedName};
use super::names::is_module_like;
use super::path_resolution::{PathPosition, PathResolution, ResolvedPath, split_item_path, to_segments};
use crate::read_result::{PackageCallSite, PackageCallSiteOptions, PackageEcosystem, SourceCall};
use crate::repository_map::file_imports::MAXIMUM_CALLS;

/// Limits the glob imports in scope that one path is listed under.
const MAXIMUM_GLOBS: usize = 32;

/// Limits the modules of other files that the paths of one file go through.
const MAXIMUM_MODULE_USES: usize = 200;

impl<'file> Reader<'file> {
    /// Resolves the path of a node and lists what the path uses. Returns the path's segments and what the path
    /// names, or nothing if the node is no path.
    pub(super) fn resolve_and_note_path(
        &mut self,
        path_node: Node<'_>,
        line: usize,
        path_position: PathPosition,
    ) -> Option<(Vec<&'file str>, ResolvedPath)> {
        let (path_segments, has_leading_colons) = to_segments(path_node, self.source_text)?;

        // resolve the path and list what it uses
        let resolved_path = self.resolve_path(&path_segments, has_leading_colons, path_position);
        self.note_use(&resolved_path, &path_segments, line, path_position);
        Some((path_segments, resolved_path))
    }

    /// Lists what one path uses: its import, its call, its package and a crate that nothing declares.
    pub(super) fn note_use(
        &mut self,
        resolved_path: &ResolvedPath,
        path_segments: &[&str],
        line: usize,
        path_position: PathPosition,
    ) {
        let Some(first_segment) = path_segments.first() else {
            return;
        };
        if self.is_in_skipped_test() {
            return;
        }

        // list the declared crate that the path's first segment matched
        if let Some(code_name) = &resolved_path.dependency_code_name {
            self.file_reading
                .source_file
                .resolved_packages
                .push(code_name.as_str().into());
        }
        self.note_crate(&resolved_path.qualified_path);
        let is_call = matches!(path_position, PathPosition::Call | PathPosition::Attribute);

        // list the file, the call or the package use
        match &resolved_path.resolution {
            PathResolution::Module(module) => {
                if let Some(file_path) = &module.file_path {
                    self.add_reference(file_path);
                }
            }
            // an item's file is an import, and a call to the item is a call
            PathResolution::Item(item_path) => {
                self.add_reference(&item_path.file_path);
                self.add_item_use(item_path, is_call.then_some(line));
            }
            // a call into a declared crate is a package use
            PathResolution::Crate {
                package_name: Some(package_name),
            } if is_call => self.add_call_site(package_name, first_segment, &resolved_path.qualified_path, line),
            PathResolution::Unknown => self.note_unknown(path_segments, line, path_position),
            PathResolution::Unlisted | PathResolution::Crate { .. } => {}
        }
    }

    /// Lists a path that names nothing: an unresolved import, a use under the glob imports or an unknown crate.
    fn note_unknown(&mut self, path_segments: &[&str], line: usize, path_position: PathPosition) {
        match path_position {
            PathPosition::Import => self.file_reading.source_file.unresolved.push(path_segments[0].into()),
            PathPosition::Attribute => {}
            PathPosition::Path | PathPosition::Call => {
                let is_call = path_position == PathPosition::Call;
                self.add_glob_uses(&path_segments.join("::"), is_call.then_some(line));
                // a macro or a glob import can declare the name, so the path is no import that failed to resolve
                if path_segments.len() > 1 && is_module_like(path_segments[0]) {
                    self.file_reading.source_file.has_unknown_package_use = true;
                }
            }
        }
    }

    /// Remembers the crate that a path names.
    fn note_crate(&mut self, qualified_path: &str) {
        let crate_name = qualified_path.split("::").next().unwrap_or_default();
        if !crate_name.is_empty() && !self.named_crates.contains(crate_name) {
            self.named_crates.insert(crate_name.to_owned());
        }
    }

    /// Lists a selected file as an import, unless the file is this one.
    pub(super) fn add_reference(&mut self, file_path: &str) {
        if file_path != self.file_path {
            self.file_reading.source_file.references.push(file_path.into());
        }
    }

    /// Lists the call to an item of a selected file, if the path is called, and the modules before the item.
    fn add_item_use(&mut self, item_path: &ItemPath, call_line: Option<usize>) {
        let (module_names, item_name) = split_item_path(&item_path.path_in_file);
        let call_index = call_line.and_then(|line| self.add_call(&item_path.file_path, item_name, line));
        if !module_names.is_empty() {
            self.add_module_use(ItemPath::new(&item_path.file_path, module_names), call_index);
        }
    }

    /// Lists a call to an item of another selected file and returns its index, up to the limit of one file.
    fn add_call(&mut self, file_path: &str, item_name: &str, line: usize) -> Option<usize> {
        let source_calls = &mut self.file_reading.source_file.calls;
        if file_path == self.file_path || source_calls.len() >= MAXIMUM_CALLS {
            return None;
        }
        source_calls.push(SourceCall {
            name: item_name.into(),
            path: file_path.into(),
            line,
        });
        Some(source_calls.len() - 1)
    }

    /// Lists a path under each glob import in scope. A call is listed once for each path and glob.
    fn add_glob_uses(&mut self, written_path: &str, call_line: Option<usize>) {
        // a name alone is a use only as a call. past the limit of calls it is none
        let call_line = call_line.filter(|_| self.file_reading.source_file.calls.len() < MAXIMUM_CALLS);
        if call_line.is_none() && !written_path.contains("::") {
            return;
        }

        // collect the glob imports that the name can come from, the newest first
        let newest_modules = self.visible_glob_modules().iter().rev().take(MAXIMUM_GLOBS);
        let glob_modules: Vec<ItemPath> = newest_modules.cloned().collect();

        // the path goes on from the module of each glob
        for glob_module in glob_modules {
            let item_path = glob_module.to_inner_path(written_path);
            let call_line = call_line.filter(|_| self.glob_calls.insert(item_path.clone()));
            self.add_item_use(&item_path, call_line);
        }
    }

    /// Remembers that a path goes through modules of a selected file, with the call that the path gives.
    /// The modules can lead to another file, which the batch finds once every file is read.
    fn add_module_use(&mut self, module_path: ItemPath, call_index: Option<usize>) {
        if self.module_uses.len() < MAXIMUM_MODULE_USES || self.module_uses.contains_key(&module_path) {
            self.module_uses.entry(module_path).or_default().extend(call_index);
        }
    }

    /// Remembers that a name of one of the file's modules leads to another file or to another name of the file. A path
    /// of any file can go on from it. A name past the limit of the file's paths leads nowhere.
    pub(super) fn link_name(&mut self, linked_name: &str, item_path: ItemPath) {
        // an item of this file under its own name leads nowhere else
        let is_own_item =
            *item_path.file_path == *self.file_path && split_item_path(&item_path.path_in_file).1 == linked_name;
        if !self.exports_names() || self.is_in_skipped_test() || is_own_item {
            return;
        }

        // one `use` can give thousands of names the same long path
        let Some(remaining_bytes) = self.remaining_path_bytes.checked_sub(item_path.path_in_file.len()) else {
            return;
        };
        self.remaining_path_bytes = remaining_bytes;
        self.rust_links.linked_names.push(LinkedName {
            name: linked_name.into(),
            item_path,
        });
    }

    /// Remembers a glob import of a module of another file. A path of any file can go on from the names that it takes.
    pub(super) fn link_glob(&mut self, glob_module: &ItemPath) {
        if self.is_in_skipped_test() {
            return;
        }
        if self.exports_names() {
            self.rust_links.glob_modules.push(glob_module.clone());
        }

        // a glob uses every name of its module, so the module's own file is an import too
        if !glob_module.path_in_file.is_empty() {
            self.add_module_use(glob_module.clone(), None);
        }
    }

    /// Lists one use of a declared crate with the name that the code writes and the path inside the crate.
    pub(super) fn add_call_site(&mut self, package_name: &str, symbol_name: &str, qualified_path: &str, line: usize) {
        let Some((_, api)) = qualified_path.split_once("::") else {
            return;
        };
        if !self.should_read_packages {
            return;
        }
        let call_site = PackageCallSite::new(&PackageCallSiteOptions {
            ecosystem: PackageEcosystem::Cargo,
            package_name,
            file_path: &self.file_path,
            symbol_name,
            line,
            api,
        });
        self.file_reading.call_sites.package_call_sites.push(call_site);
    }
}
