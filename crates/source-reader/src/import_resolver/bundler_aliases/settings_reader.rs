//! Reads the aliases that a bundler's settings file declares, without running the file.
//!
//! An alias counts only if the file writes its target out, as a text, as `path.resolve(__dirname, "src")` or
//! `fileURLToPath(new URL("./src", import.meta.url))`, or as a constant or a function of the same file that gives one
//! of these.

mod alias_target;
use std::cell::Cell;
use std::collections::{HashMap, HashSet};

use tree_sitter::Node;

use crate::import_resolver::bundler_aliases::BundlerAlias;
use crate::language::SyntaxLanguage;
use crate::repository_path::{join_path, to_folder};
use crate::syntax_tree::{
    BUILT_TEXT_RATIO, MAXIMUM_VALUE_BYTES, SyntaxWalk, WalkStep, first_syntax_child, list_syntax_children, parse_file,
    to_string_value, to_syntax_child, to_text, to_tree,
};

/// Limits the aliases of one settings file.
const MAXIMUM_ALIASES: usize = 256;

/// Limits how many constants, functions and nested calls one target goes through.
const MAXIMUM_TARGET_DEPTH: usize = 12;

/// Holds what a part of a target stands for.
#[derive(Clone, Debug)]
enum TargetText {
    /// Holds a path of the repository.
    Path(String),
    /// Holds a text as written.
    Written(String),
}

/// Lists the aliases of one settings file.
pub fn list_aliases(settings_path: &str, settings_text: &str, package_folder: &str) -> Vec<BundlerAlias> {
    let is_typescript = settings_path.ends_with("ts");
    let language = if is_typescript {
        SyntaxLanguage::TypeScript
    } else {
        SyntaxLanguage::JavaScript
    };

    let Ok(syntax_root) = parse_file(settings_text, language) else {
        return Vec::new();
    };

    let mut settings_reader = SettingsReader {
        source_text: settings_text,
        settings_folder: to_folder(settings_path),
        package_folder,
        declarations: HashMap::new(),
        aliases: Vec::new(),
        visited_lists: HashSet::new(),
        remaining_bytes: Cell::new(
            settings_text
                .len()
                .saturating_mul(BUILT_TEXT_RATIO)
                .max(MAXIMUM_VALUE_BYTES),
        ),
    };

    // note every constant and function first, because an alias can use one from further down
    let root_node = to_tree(&syntax_root).root_node();
    for walk_step in SyntaxWalk::new(root_node) {
        if let WalkStep::Enter(node) = walk_step
            && matches!(node.kind(), "variable_declarator" | "function_declaration")
            && let Some(name_node) = node.child_by_field_name("name")
        {
            let name = to_text(name_node, settings_text);

            settings_reader.declarations.entry(name).or_insert(node);
        }
    }

    // read each place that declares aliases
    for walk_step in SyntaxWalk::new(root_node) {
        if let WalkStep::Enter(node) = walk_step {
            if settings_reader.is_exhausted() {
                break;
            }
            // Read only static declarations within the budget.
            settings_reader.read_node(node);
        }
    }
    settings_reader.aliases
}

/// Reads one settings file.
struct SettingsReader<'tree, 'text> {
    /// Holds the file's text.
    source_text: &'text str,
    /// Holds the file's folder.
    settings_folder: &'text str,
    /// Holds the folder of the package that the file belongs to.
    package_folder: &'text str,
    /// Holds the first constant or function of each name.
    declarations: HashMap<&'text str, Node<'tree>>,
    /// Holds the aliases so far.
    aliases: Vec<BundlerAlias>,
    /// Follow each shared alias list once.
    visited_lists: HashSet<usize>,
    /// Bound both target evaluation and text expansion across the whole settings file.
    remaining_bytes: Cell<usize>,
}

impl<'tree, 'text> SettingsReader<'tree, 'text> {
    /// Stop when either bound is exhausted.
    fn is_exhausted(&self) -> bool {
        self.aliases.len() >= MAXIMUM_ALIASES || self.remaining_bytes.get() == 0
    }

    /// Reads the aliases that one node declares.
    fn read_node(&mut self, node: Node<'tree>) {
        match node.kind() {
            // `alias: { "@": … }`, `alias: [{ find: "@", replacement: … }]` and `alias: aliases`
            "pair" if self.to_key(node) == Some("alias") => {
                if let Some(value_node) = node.child_by_field_name("value") {
                    self.read_alias_list(value_node);
                }
            }
            "shorthand_property_identifier" if to_text(node, self.source_text) == "alias" => {
                self.read_alias_list(node);
            }
            // Nuxt's `srcDir: "client/"` and SvelteKit's `files: { lib: "source/lib" }`
            "pair" if self.to_key(node) == Some("srcDir") => {
                if let Some(value_node) = node.child_by_field_name("value") {
                    self.add_alias("~", value_node);
                    self.add_alias("@", value_node);
                }
            }

            "pair" if self.to_key(node) == Some("lib") && self.is_below_key(node, "files") => {
                if let Some(value_node) = node.child_by_field_name("value") {
                    self.add_alias("$lib", value_node);
                }
            }
            // `config.resolve.alias.set("@", …)`, and a further `.set` behind it
            "call_expression" => {
                let Some(function_node) = node.child_by_field_name("function") else {
                    return;
                };
                let is_setter = function_node
                    .child_by_field_name("property")
                    .is_some_and(|property_node| to_text(property_node, self.source_text) == "set");
                let sets_alias = is_setter && self.is_alias_chain(function_node);

                if let Some(arguments_node) = node.child_by_field_name("arguments").filter(|_| sets_alias)
                    && let Some(name_node) = to_syntax_child(arguments_node, 0)
                    && let Some(target_node) = to_syntax_child(arguments_node, 1)
                    && let Some(name) = to_string_value(name_node, self.source_text)
                {
                    self.add_alias(name, target_node);
                }
            }
            // `config.resolve.alias["@"] = …`
            "assignment_expression" => {
                let Some(target_node) = node.child_by_field_name("right") else {
                    return;
                };
                let left_node = node.child_by_field_name("left");

                let owner_node = left_node.and_then(|left_node| left_node.child_by_field_name("object"));
                if !owner_node.is_some_and(|owner_node| to_text(owner_node, self.source_text).ends_with(".alias")) {
                    return;
                }
                let index_node = left_node.and_then(|left_node| left_node.child_by_field_name("index"));

                let property_node = left_node.and_then(|left_node| left_node.child_by_field_name("property"));
                let name = index_node
                    .and_then(|index_node| to_string_value(index_node, self.source_text))
                    .or_else(|| property_node.map(|property_node| to_text(property_node, self.source_text)));
                if let Some(name) = name {
                    self.add_alias(name, target_node);
                }
            }

            _ => {}
        }
    }

    /// Says whether a pair stands in the object of another key.
    fn is_below_key(&self, pair_node: Node<'tree>, wanted_key: &str) -> bool {
        pair_node
            .parent()
            .and_then(|object_node| object_node.parent())
            .is_some_and(|owner_node| owner_node.kind() == "pair" && self.to_key(owner_node) == Some(wanted_key))
    }

    /// Says whether a chain of calls such as `config.resolve.alias.set(…).set` starts at an alias list.
    fn is_alias_chain(&self, function_node: Node<'tree>) -> bool {
        let mut chain_node = Some(function_node);
        for _ in 0..MAXIMUM_TARGET_DEPTH {
            let Some(node) = chain_node else {
                break;
            };
            // Accept literal property names.
            let property_node = node.child_by_field_name("property");
            if property_node.is_some_and(|property_node| to_text(property_node, self.source_text) == "alias") {
                return true;
            }

            chain_node = node
                .child_by_field_name("object")
                .or_else(|| node.child_by_field_name("function"));
        }
        false
    }

    /// Reads the object or the list that holds the aliases.
    fn read_alias_list(&mut self, value_node: Node<'tree>) {
        let list_node = self.follow_constant(value_node);
        if !self.visited_lists.insert(list_node.id()) {
            return;
        }
        for entry_node in list_syntax_children(list_node) {
            // Stop before expanding another alias.
            if self.is_exhausted() {
                break;
            }
            match (list_node.kind(), entry_node.kind()) {
                ("object", "pair") => {
                    let target_node = entry_node.child_by_field_name("value");

                    if let (Some(name), Some(target_node)) = (self.to_key(entry_node), target_node) {
                        self.add_alias(name, target_node);
                    }
                }

                ("array", "object") => {
                    let to_value = |wanted_key: &str| {
                        list_syntax_children(entry_node)
                            .into_iter()
                            .find(|pair_node| self.to_key(*pair_node) == Some(wanted_key))
                            .and_then(|pair_node| pair_node.child_by_field_name("value"))
                    };
                    let name = to_value("find").and_then(|name_node| to_string_value(name_node, self.source_text));

                    if let (Some(name), Some(target_node)) = (name, to_value("replacement")) {
                        self.add_alias(name, target_node);
                    }
                }
                _ => {}
            }
        }
    }

    /// Adds an alias whose target is written out.
    fn add_alias(&mut self, written_name: &str, target_node: Node<'tree>) {
        if written_name.len() > MAXIMUM_VALUE_BYTES {
            return;
        }
        let Some(target_text) = self.to_target(target_node, &HashMap::new(), 0) else {
            return;
        };
        // SvelteKit writes a folder's alias with a star on both sides
        let name = written_name.trim_end_matches('*');
        let target_path = match target_text {
            TargetText::Path(path) => Some(path),
            // a text that starts with a slash starts at the package's folder, and any other one at the file's folder
            TargetText::Written(text) if text.starts_with('/') => join_path(self.package_folder, &text),
            TargetText::Written(text) => join_path(self.settings_folder, text.trim_end_matches('*')),
        };

        if let Some(target_path) = target_path
            && !name.is_empty()
        {
            self.aliases.push(BundlerAlias {
                name: name.trim_end_matches('$').to_owned(),
                target_path,
                is_exact: name.len() > 1 && name.ends_with('$'),
            });
        }
    }

    /// Returns the value of a constant for its name, and any other node as it is.
    fn follow_constant(&self, node: Node<'tree>) -> Node<'tree> {
        let mut value_node = node;
        for _ in 0..MAXIMUM_TARGET_DEPTH {
            let is_name = matches!(value_node.kind(), "identifier" | "shorthand_property_identifier");
            let is_wrapped = matches!(value_node.kind(), "as_expression" | "satisfies_expression");

            // go to the constant's value, or to the value in front of `as` and `satisfies`
            let next_node = if is_name {
                let declaration_node = self.declarations.get(to_text(value_node, self.source_text));
                declaration_node.and_then(|declaration_node| declaration_node.child_by_field_name("value"))
            } else if is_wrapped {
                first_syntax_child(value_node)
            } else {
                None
            };

            // any other node is the value
            let Some(next_node) = next_node else {
                return value_node;
            };
            value_node = next_node;
        }
        value_node
    }

    /// Returns the key of a pair, if the file writes it out.
    fn to_key(&self, pair_node: Node<'tree>) -> Option<&'text str> {
        let key_node = pair_node.child_by_field_name("key")?;

        match key_node.kind() {
            "property_identifier" => Some(to_text(key_node, self.source_text)),
            "computed_property_name" => to_string_value(first_syntax_child(key_node)?, self.source_text),
            _ => to_string_value(key_node, self.source_text),
        }
    }
}
