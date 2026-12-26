//! Finds the gems that declare a name: a constant, a path for `require` or a method that code calls with no object.
//!
//! One file lists the public gems with the shortest names that tell them apart: `Rack` for `rack` and `Rack::Cors` for
//! `rack-cors`. The longest listed start of a name decides. A gem and its fork both list the same names.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::sync::LazyLock;

use serde::Deserialize;

use crate::ruby_syntax::relation_names::MODULE_SEPARATOR;
use crate::ruby_syntax::ruby_reader::declared_types::SCOPE_SEPARATOR;

/// Holds the gems and their names. `bun run gem:contents` writes the file.
const CONTENTS_TEXT: &str = include_str!("../../data/gem-contents.json");

/// Stands between two gems that list the same name. No name of a gem holds a space.
const GEM_SEPARATOR: &str = " ";

/// Stands between the folders of a path.
const FOLDER_SEPARATOR: &str = "/";

/// Finds the gems of a name. The first Tech Stack read of a Ruby file opens the list.
pub(super) static GEM_CONTENTS: LazyLock<GemContents> = LazyLock::new(|| {
    let mut gem_contents = GemContents::default();
    for (gem_name, listed_names) in read_listed_names() {
        add_gem(&mut gem_contents.constants, gem_name, listed_names.constants);
        add_gem(&mut gem_contents.required_paths, gem_name, listed_names.require_paths);
        add_gem(&mut gem_contents.methods, gem_name, listed_names.methods);
        add_gem(
            &mut gem_contents.template_methods,
            gem_name,
            listed_names.template_methods,
        );
    }

    // note the outer modules, because the constants of an app are in none of them
    let constant_names = gem_contents.constants.keys();
    gem_contents.outer_modules = constant_names
        .map(|constant_name| to_outer_module(constant_name))
        .collect();
    gem_contents
});

/// Holds the names that the file lists for one gem.
#[derive(Debug, Default, Deserialize)]
#[serde(default, deny_unknown_fields, rename_all = "camelCase")]
struct ListedNames<'text> {
    /// Lists constants, such as `Rack::Cors`.
    #[serde(borrow)]
    constants: Vec<&'text str>,
    /// Lists paths that code requires, such as `rack/cors`.
    #[serde(borrow)]
    require_paths: Vec<&'text str>,
    /// Lists methods that code calls in a class body, a routes file or a configuration, such as `has_paper_trail`.
    #[serde(borrow)]
    methods: Vec<&'text str>,
    /// Lists methods that templates call, such as `turbo_frame_tag`.
    #[serde(borrow)]
    template_methods: Vec<&'text str>,
}

/// Holds the gems of each name. A text with several gems has a space between two of them.
type GemsByName = HashMap<&'static str, String>;

/// Holds the gems of every listed name.
#[derive(Debug, Default)]
pub(super) struct GemContents {
    /// Holds the gems of each constant.
    constants: GemsByName,
    /// Lists the first part of each constant, such as `Rack`.
    outer_modules: HashSet<&'static str>,
    /// Holds the gems of each path.
    required_paths: GemsByName,
    /// Holds the gems of each method that code outside every method calls.
    methods: GemsByName,
    /// Holds the gems of each method that templates call.
    template_methods: GemsByName,
}

impl GemContents {
    /// Says whether a gem declares the outer module of a name. The name is a constant or the modules around the code,
    /// from the outer one to the inner one with a space between two.
    pub(super) fn lists_outer_module(&self, module_text: &str) -> bool {
        self.outer_modules.contains(to_outer_module(module_text))
    }

    /// Finds the gems of a constant and its full name. The modules around the code come first, from the inner one to
    /// the outer one: `Storage` in `module Google::Cloud` is `Google::Cloud::Storage`.
    pub(super) fn find_constant(&self, module_names: &[String], constant_name: &str) -> Option<(String, &str)> {
        // read a name after `::` from the top level
        let top_name = constant_name.trim_start_matches(MODULE_SEPARATOR);
        let inner_modules = module_names.iter().rev().filter(|_| top_name == constant_name);

        // take a name inside a module only if the list names more of it than the module
        for module_name in inner_modules {
            let full_name = format!("{module_name}{MODULE_SEPARATOR}{constant_name}");
            let gem_names = find_longest_start(&self.constants, &full_name, MODULE_SEPARATOR, module_name.len());
            if let Some(gem_names) = gem_names {
                return Some((full_name, gem_names));
            }
        }

        // look at the top level last
        let gem_names = find_longest_start(&self.constants, top_name, MODULE_SEPARATOR, 0)?;
        Some((top_name.to_owned(), gem_names))
    }

    /// Finds the gems of a path that code requires.
    pub(super) fn find_required_path(&self, required_path: &str) -> Option<&str> {
        find_longest_start(&self.required_paths, required_path, FOLDER_SEPARATOR, 0)
    }

    /// Finds the gems of a method that code outside every method calls with no object.
    pub(super) fn find_method(&self, method_name: &str) -> Option<&str> {
        self.methods.get(method_name).map(String::as_str)
    }

    /// Finds the gems of a method that a template calls with no object.
    pub(super) fn find_template_method(&self, method_name: &str) -> Option<&str> {
        let gem_names = self.template_methods.get(method_name).map(String::as_str);
        gem_names.or_else(|| self.find_method(method_name))
    }
}

/// Returns the outer module of a constant or of the modules around the code.
fn to_outer_module(module_text: &str) -> &str {
    let top_name = module_text.trim_start_matches(MODULE_SEPARATOR);
    top_name.split([':', SCOPE_SEPARATOR]).next().unwrap_or(top_name)
}

/// Reads the names of each gem, in the order of the gems. A test checks that the file can be read.
fn read_listed_names() -> BTreeMap<&'static str, ListedNames<'static>> {
    serde_json::from_str(CONTENTS_TEXT).unwrap_or_default()
}

/// Adds a gem to each name that it lists.
fn add_gem(gems_by_name: &mut GemsByName, gem_name: &str, listed_names: Vec<&'static str>) {
    for listed_name in listed_names {
        let gem_names = gems_by_name.entry(listed_name).or_default();

        // separate the gem from the ones before it
        if !gem_names.is_empty() {
            gem_names.push_str(GEM_SEPARATOR);
        }
        gem_names.push_str(gem_name);
    }
}

/// Finds the gems of the longest listed start of a name. A start ends where a part of the name ends, and it is longer
/// than the module that the search looks in.
fn find_longest_start<'table>(
    gems_by_name: &'table GemsByName,
    full_name: &str,
    part_separator: &str,
    module_length: usize,
) -> Option<&'table str> {
    let mut name_start = full_name;
    while name_start.len() > module_length {
        if let Some(gem_names) = gems_by_name.get(name_start) {
            return Some(gem_names);
        }

        // leave out the last part of the name
        (name_start, _) = name_start.rsplit_once(part_separator)?;
    }
    None
}

#[cfg(test)]
mod tests;
