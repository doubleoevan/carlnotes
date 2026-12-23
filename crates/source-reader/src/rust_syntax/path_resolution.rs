//! Resolves a Rust path to the module, the item or the crate that it names.

use tree_sitter::Node;

use super::file_links::ItemPath;
use super::names::{Binding, BindingKind, is_module_like, is_standard_name};
use super::scoped_names::NameUse;
use super::{Reader, grammar_fields};
use crate::import_resolver::cargo_packages::{CrateResolution, CrateRoot, to_code_name};
use crate::import_resolver::rust_modules::{RustModule, to_root_module};
use crate::syntax_tree::to_text;

/// Limits the segments of one path. A longer path is not read.
const MAXIMUM_SEGMENTS: usize = 32;

/// Says what a path names.
#[derive(Clone, Debug, Eq, PartialEq)]
pub(super) enum PathResolution {
    /// Names a value, a standard name or an item of the file itself. Nothing is listed.
    Unlisted,
    /// Names a module.
    Module(RustModule),
    /// Names an item of a selected file.
    Item(ItemPath),
    /// Names a path into a crate outside the selection.
    Crate {
        /// Names the declared crate as its registry names it. A shipped crate, an undeclared crate and a crate that
        /// the declarations leave open have none.
        package_name: Option<String>,
    },
    /// Names nothing that the selection accounts for.
    Unknown,
}

/// Holds what one path resolved to.
#[derive(Clone, Debug)]
pub(super) struct ResolvedPath {
    /// Says what the path names.
    pub resolution: PathResolution,
    /// Holds the path that the checks read. A path into the selection has none.
    pub qualified_path: String,
    /// Holds the code name of the dependency declaration that the path's first segment matched.
    pub dependency_code_name: Option<String>,
}

/// Says where a path is written.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(super) enum PathPosition {
    /// Marks a `use` or an `extern crate`. A path that names nothing known is listed as unresolved.
    Import,
    /// Marks a path in an expression or a type.
    Path,
    /// Marks the path of a call or of a macro.
    Call,
    /// Marks a path of an attribute.
    Attribute,
}

impl ResolvedPath {
    /// Returns a path that names nothing to list.
    pub(super) fn unlisted() -> Self {
        Self {
            resolution: PathResolution::Unlisted,
            qualified_path: String::new(),
            dependency_code_name: None,
        }
    }

    /// Returns a path that names an item of a selected file.
    fn item(file_path: &str, path_in_file: &str) -> Self {
        Self {
            resolution: PathResolution::Item(ItemPath::new(file_path, path_in_file)),
            ..Self::unlisted()
        }
    }
}

/// Says how a path uses its first segment. A `use` and a longer path start at a module, a type or an import.
fn to_name_use(path_position: PathPosition, later_segments: &[&str]) -> NameUse {
    match path_position {
        PathPosition::Attribute if later_segments.is_empty() => NameUse::Macro,
        PathPosition::Path | PathPosition::Call if later_segments.is_empty() => NameUse::Value,
        _ => NameUse::PathStart,
    }
}

/// Splits a path node into its segments and says whether the path starts with `::`.
pub(super) fn to_segments<'text>(node: Node<'_>, source_text: &'text str) -> Option<(Vec<&'text str>, bool)> {
    let mut path_segments = Vec::new();
    let mut current_node = node;
    let mut has_leading_colons = false;

    // read the last segment first. each scoped node holds the path before its own name
    while path_segments.len() < MAXIMUM_SEGMENTS {
        match current_node.kind() {
            "identifier" | "type_identifier" | "crate" | "self" | "super" => {
                path_segments.push(to_text(current_node, source_text));
                path_segments.reverse();
                return Some((path_segments, has_leading_colons));
            }
            "scoped_identifier" | "scoped_type_identifier" => {
                path_segments.push(to_text(
                    current_node.child_by_field_id(*grammar_fields::NAME)?,
                    source_text,
                ));
                let Some(path_node) = current_node.child_by_field_id(*grammar_fields::PATH) else {
                    has_leading_colons = true;
                    path_segments.reverse();
                    return Some((path_segments, has_leading_colons));
                };
                current_node = path_node;
            }
            // skip the type arguments of `Vec::<Row>::new` and of `query_as::<_, Row>`
            "generic_type" | "generic_type_with_turbofish" => {
                current_node = current_node.child_by_field_name("type")?
            }
            "generic_function" => current_node = current_node.child_by_field_name("function")?,
            _ => return None,
        }
    }
    None
}

impl Reader<'_> {
    /// Says what a path names. The first segment decides and later segments follow the module files.
    pub(super) fn resolve_path(
        &self,
        path_segments: &[&str],
        has_leading_colons: bool,
        path_position: PathPosition,
    ) -> ResolvedPath {
        let Some((first_segment, later_segments)) = path_segments.split_first() else {
            return ResolvedPath::unlisted();
        };
        match *first_segment {
            "crate" => return self.walk_modules(self.rust_file.crate_root.clone(), later_segments),
            "self" => return self.walk_modules(self.open_modules.last().cloned(), later_segments),
            "super" => return self.resolve_super(later_segments),
            _ => {}
        }

        // a path with leading colons and a 2015 `use` start outside the scope
        let is_root_use = path_position == PathPosition::Import && self.rust_file.is_2015_edition();
        if has_leading_colons || is_root_use {
            return self.resolve_from_root(first_segment, later_segments, path_segments);
        }

        // a bound name wins over a crate of the same name
        if let Some(name_binding) = self.lookup_use(first_segment, to_name_use(path_position, later_segments)) {
            return self.resolve_binding(name_binding, later_segments);
        }
        if let Some(resolved_path) = self.resolve_crate(first_segment, later_segments, path_segments) {
            return resolved_path;
        }

        // `pub(crate) use name;` can export a function or a macro of the file
        let is_one_name_import = path_position == PathPosition::Import && later_segments.is_empty();
        let mut local_uses = [NameUse::Value, NameUse::Macro].into_iter();
        if is_one_name_import && local_uses.any(|name_use| self.lookup_use(first_segment, name_use).is_some()) {
            return ResolvedPath::unlisted();
        }

        // a glob import can bring in any other name
        self.resolve_undeclared(first_segment, path_segments)
    }

    /// Says what `extern crate name` names: the file's own crate, a declared crate or nothing known.
    pub(super) fn resolve_extern_crate(&self, crate_name: &str) -> ResolvedPath {
        // `extern crate self as name` gives the crate root another name
        if crate_name == "self" {
            return self.walk_modules(self.rust_file.crate_root.clone(), &[]);
        }
        self.resolve_crate(crate_name, &[], &[crate_name])
            .unwrap_or_else(|| to_undeclared_path(crate_name, &[crate_name]))
    }

    /// Returns a path that no declaration gives. The one crate glob in scope gives the checks its path.
    fn resolve_undeclared(&self, first_segment: &str, path_segments: &[&str]) -> ResolvedPath {
        let mut resolved_path = to_undeclared_path(first_segment, path_segments);

        // two globs give no way to tell which crate declares the name
        if let (PathResolution::Unknown, [crate_glob]) = (&resolved_path.resolution, self.visible_glob_crates()) {
            resolved_path.qualified_path = format!("{crate_glob}::{}", resolved_path.qualified_path);
        }
        resolved_path
    }

    /// Follows `super` once for each leading `super` segment and then the module files.
    fn resolve_super(&self, later_segments: &[&str]) -> ResolvedPath {
        let mut module_depth = self.open_modules.len().saturating_sub(1);
        let Some(mut current_module) = self.open_modules.last().cloned() else {
            return ResolvedPath::unlisted();
        };
        let mut remaining_segments = later_segments;

        // go up one module. an inline module's parent is in the file
        loop {
            if module_depth > 0 {
                module_depth -= 1;
                current_module = self.open_modules[module_depth].clone();
            } else {
                // the parent of the file's own module is another file
                let Some(parent_module) = self
                    .import_resolver
                    .rust_parent_module(&self.rust_file, &current_module)
                else {
                    return ResolvedPath::unlisted();
                };
                current_module = parent_module;
            }

            // follow another `super`, or the module files from here
            match remaining_segments.split_first() {
                Some((&"super", segments_after_super)) => remaining_segments = segments_after_super,
                _ => return self.walk_modules(Some(current_module), remaining_segments),
            }
        }
    }

    /// Resolves a first segment that starts outside the scope: at the crate root in 2015, at a crate after 2015.
    fn resolve_from_root(&self, first_segment: &str, later_segments: &[&str], path_segments: &[&str]) -> ResolvedPath {
        let is_2015_edition = self.rust_file.is_2015_edition();
        let crate_root = self.rust_file.crate_root.as_ref().filter(|_| is_2015_edition);

        // a module file of the crate root wins over a dependency of the same name
        let root_module =
            crate_root.and_then(|crate_root| self.import_resolver.rust_child_module(crate_root, first_segment));
        if root_module.is_some() {
            return self.walk_modules(root_module, later_segments);
        }

        // in the crate root file a name of the file's own scope is a name of the crate root
        let is_root_file =
            crate_root.is_some_and(|crate_root| crate_root.file_path.as_deref() == Some(self.file_path.as_str()));
        if let Some(name_binding) = self.lookup_file_name(first_segment).filter(|_| is_root_file) {
            return self.resolve_binding(name_binding, later_segments);
        }

        // name a crate, or in 2015 an item of the crate root file
        if let Some(resolved_path) = self.resolve_crate(first_segment, later_segments, path_segments) {
            return resolved_path;
        }
        let root_file = crate_root.and_then(|crate_root| crate_root.file_path.clone());
        match root_file.filter(|_| !is_standard_name(first_segment)) {
            Some(file_path) => ResolvedPath::item(&file_path, &path_segments.join("::")),
            None => to_undeclared_path(first_segment, path_segments),
        }
    }

    /// Continues a path from what its first segment is bound to.
    pub(super) fn resolve_binding(&self, name_binding: &Binding, later_segments: &[&str]) -> ResolvedPath {
        match &name_binding.binding_kind {
            BindingKind::Variable | BindingKind::LocalValue | BindingKind::LocalMacro | BindingKind::LocalItem => {
                ResolvedPath::unlisted()
            }
            BindingKind::Module(module) => self.walk_modules(Some(module.clone()), later_segments),
            BindingKind::Item(item_path) => {
                let path_in_file = join_segments(&item_path.path_in_file, later_segments);
                ResolvedPath::item(&item_path.file_path, &path_in_file)
            }
            BindingKind::Crate => ResolvedPath {
                resolution: PathResolution::Crate {
                    package_name: name_binding.package_name.clone(),
                },
                qualified_path: join_segments(&name_binding.qualified_path, later_segments),
                dependency_code_name: None,
            },
        }
    }

    /// Resolves a crate name: the package's own library, then a declared dependency.
    fn resolve_crate(
        &self,
        first_segment: &str,
        later_segments: &[&str],
        path_segments: &[&str],
    ) -> Option<ResolvedPath> {
        let cargo_package = self.rust_file.package?;

        // the package's own library name names its library root. inside the library, where a macro writes the name
        // for its callers, a declared crate of the same name wins
        let is_other_crate =
            self.rust_file.is_library_file && cargo_package.crates_by_code_name.contains_key(first_segment);
        let own_library_root = cargo_package
            .library_root
            .as_ref()
            .filter(|_| cargo_package.library_name == first_segment && !is_other_crate);

        // walk the rest of the path from the library root
        if let Some(library_root) = own_library_root {
            let root_module = to_root_module(CrateRoot::File(library_root));
            return Some(self.walk_modules(Some(root_module), later_segments));
        }

        // a path dependency in the selection is its library. any other dependency is a crate outside it
        let dependency_code_name = Some(first_segment.to_owned());
        let resolved_path = match cargo_package.crates_by_code_name.get(first_segment)? {
            CrateResolution::Library(library_root) => ResolvedPath {
                dependency_code_name,
                ..self.walk_modules(Some(to_root_module(CrateRoot::File(library_root))), later_segments)
            },
            CrateResolution::Package(package_name) => ResolvedPath {
                resolution: PathResolution::Crate {
                    package_name: Some(package_name.to_owned()),
                },
                qualified_path: join_segments(&to_code_name(package_name), later_segments),
                dependency_code_name,
            },
            // a path into a crate that the declarations leave open joins no crate
            CrateResolution::Unresolved => ResolvedPath {
                resolution: PathResolution::Crate { package_name: None },
                qualified_path: path_segments.join("::"),
                dependency_code_name,
            },
        };
        Some(resolved_path)
    }

    /// Follows the segments by the module file convention to the deepest module file of the selection.
    fn walk_modules(&self, current_module: Option<RustModule>, later_segments: &[&str]) -> ResolvedPath {
        let Some(mut current_module) = current_module else {
            return ResolvedPath::unlisted();
        };

        // go one module file down for each segment
        for (segment_index, segment) in later_segments.iter().enumerate() {
            match self.import_resolver.rust_child_module(&current_module, segment) {
                Some(child_module) => current_module = child_module,
                // the segments after the last module file name the item that the path imports
                None => {
                    let path_in_file = later_segments[segment_index..].join("::");
                    let to_item = |file_path: String| ResolvedPath::item(&file_path, &path_in_file);
                    return current_module.file_path.map_or_else(ResolvedPath::unlisted, to_item);
                }
            }
        }

        // every segment names a module of the selection
        ResolvedPath {
            resolution: PathResolution::Module(current_module),
            ..ResolvedPath::unlisted()
        }
    }
}

/// Splits the path after a file into its modules and its item. The item is the first type, or the last name.
/// A lower case name before another name is a module that the file declares inline or exports again.
pub(super) fn split_item_path(path_in_file: &str) -> (&str, &str) {
    let mut item_start = 0;
    for path_name in path_in_file.split("::") {
        let name_end = item_start + path_name.len();
        if !is_module_like(path_name) || name_end == path_in_file.len() {
            return (path_in_file[..item_start].trim_end_matches("::"), path_name);
        }

        // skip the two colons after a module's name
        item_start = name_end + 2;
    }
    ("", path_in_file)
}

/// Appends segments to a path.
fn join_segments(path_start: &str, later_segments: &[&str]) -> String {
    let mut joined_path = path_start.to_owned();
    for later_segment in later_segments {
        joined_path.push_str("::");
        joined_path.push_str(later_segment);
    }
    joined_path
}

/// Returns a path whose first segment no declaration gives: a shipped crate, a standard name or nothing known.
fn to_undeclared_path(first_segment: &str, path_segments: &[&str]) -> ResolvedPath {
    if !is_standard_name(first_segment) {
        return ResolvedPath {
            resolution: PathResolution::Unknown,
            qualified_path: path_segments.join("::"),
            dependency_code_name: None,
        };
    }

    // the checks read the paths of the shipped crates, such as `std::fs::read`
    let is_shipped_crate = matches!(first_segment, "std" | "core" | "alloc");
    ResolvedPath {
        qualified_path: if is_shipped_crate {
            path_segments.join("::")
        } else {
            String::new()
        },
        ..ResolvedPath::unlisted()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn splits_the_path_after_a_file_at_its_item() {
        assert_eq!(split_item_path("orders::archive::run"), ("orders::archive", "run"));
        assert_eq!(split_item_path("orders::Order::new"), ("orders", "Order"));
        assert_eq!(split_item_path("orders::LIMIT"), ("orders", "LIMIT"));

        // a path with no module is its item
        assert_eq!(split_item_path("Order::new"), ("", "Order"));
        assert_eq!(split_item_path("run"), ("", "run"));
        assert_eq!(split_item_path(""), ("", ""));
    }
}
