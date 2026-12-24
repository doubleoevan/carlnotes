//! Reads a Rust file's symbols, imports, calls and checks in one walk of its tree.
//! Reads a macro by its name and its tokens and never expands it.

// link the files of a batch and list a manifest
pub mod batch_links;
pub mod file_links;
pub mod manifests;

// read the items of one file's tree, bind its names and list its symbols
mod attributes;
mod bindings;
mod item_bindings;
mod items;
mod names;
mod scoped_names;
mod scopes;
mod symbols;

// read the tree's paths, calls and macros
mod calls;
mod macros;
mod path_resolution;
mod path_uses;

// read the tree's values
mod constant_values;
mod expressions;
mod grammar_fields;
mod value_changes;
mod value_origins;
mod values;

// check the tree's operations
mod operation_rules;
mod operations;
mod query_checks;
pub(crate) mod query_text;

use std::cell::Cell;
use std::collections::{BTreeMap, HashMap, HashSet};

use tree_sitter::Node;

use crate::file_reading::FileReading;
use crate::import_resolver::ImportResolver;
use crate::import_resolver::rust_modules::{RustFile, RustModule};
use crate::syntax_tree::{BUILT_TEXT_RATIO, SyntaxWalk, WalkStep, to_line};
use file_links::{ItemPath, RustLinks};
use items::ItemFacts;
use names::ValueOrigin;
pub use operation_rules::RustChecks;
use scoped_names::ScopedNames;
use scopes::{LoopBody, Scope};

/// Holds what every Rust file of one read is read with.
pub struct RustReadOptions<'reader> {
    /// Resolves modules and crates against the selection.
    pub import_resolver: &'reader ImportResolver,
    /// Holds the checks of the inspection kind.
    pub rust_checks: &'reader RustChecks,
    /// Says whether the inspection kind lists package uses.
    pub should_read_packages: bool,
    /// Says whether the inspection kind takes candidates, imports, calls and package uses from test code.
    pub should_read_test_code: bool,
}

/// Says what the call around a closure does with the closure.
#[derive(Clone, Copy, Debug, Default, Eq, PartialEq)]
enum ClosureKind {
    /// Runs the closure as part of the surrounding code.
    #[default]
    Plain,
    /// Runs the closure once for each item of an iterator or a stream.
    Iterator,
    /// Runs the closure on a thread where blocking is expected.
    Offloaded,
}

/// Holds what the call around a closure says about it.
#[derive(Clone, Debug, Default)]
struct ClosureRole {
    /// Says how the call runs the closure.
    closure_kind: ClosureKind,
    /// Holds where the value that the call passes to the closure comes from.
    argument_origin: Option<ValueOrigin>,
}

/// Holds the state of one file's walk. The state is dropped before the next file is read.
struct Reader<'file> {
    /// Resolves modules and crates against the selection.
    import_resolver: &'file ImportResolver,
    /// Holds the file's text.
    source_text: &'file str,
    /// Collects what the file says.
    file_reading: &'file mut FileReading,
    /// Holds the checks of the inspection kind.
    rust_checks: &'file RustChecks,
    /// Says whether the inspection kind lists package uses.
    should_read_packages: bool,
    /// Says whether the inspection kind takes candidates, imports, calls and package uses from test code.
    should_read_test_code: bool,
    /// Holds the file's path.
    file_path: String,
    /// Holds where the file's paths start.
    rust_file: RustFile<'file>,
    /// Holds each open module, function, `impl` block, trait, closure and async block.
    open_scopes: Vec<Scope>,
    /// Keeps the names that the open scopes and blocks bind.
    scoped_names: ScopedNames<'file>,
    /// Holds the file's own module and each open inline module.
    open_modules: Vec<RustModule>,
    /// Holds the type or the trait of each open `impl` and trait. An open function holds none.
    open_container_names: Vec<Option<String>>,
    /// Holds what the doc comments and the attributes before an item say, by the item's node.
    item_facts_by_node_id: HashMap<usize, ItemFacts>,
    /// Holds the node of each attribute that was read with its item, until the walk reaches the attribute.
    item_attributes: HashSet<usize>,
    /// Counts the open items that are test code. The count stays zero for a kind that reads test code.
    skipped_test_depth: usize,
    /// Holds the body of each open loop.
    loop_bodies: Vec<LoopBody<'file>>,
    /// Holds what the call around a closure says about it, by the closure's node.
    closure_roles_by_node_id: HashMap<usize, ClosureRole>,
    /// Holds where the value of each struct field comes from. A name that two types disagree on holds nothing.
    origins_by_field_name: HashMap<String, Option<ValueOrigin>>,
    /// Names the crates that the file's paths start with.
    named_crates: HashSet<String>,
    /// Holds each call that is already listed under a glob import.
    glob_calls: HashSet<ItemPath>,
    /// Holds the modules of other files that the file's paths go through, with the index of each call among the paths.
    module_uses: BTreeMap<ItemPath, Vec<usize>>,
    /// Holds each candidate's check, subject and line. One line gives a check one candidate.
    candidate_keys: HashSet<(String, String, usize)>,
    /// Counts the calls on each line.
    call_counts: HashMap<usize, usize>,
    /// Counts the bytes of text that the file's names may still give to its checks.
    remaining_text_bytes: Cell<usize>,
    /// Counts the bytes of the paths that the file's names may still give to the other files.
    remaining_path_bytes: usize,
    /// Holds the node whose children the walk skips.
    skipped_node_id: Option<usize>,
    /// Holds where the path that was read last starts. The shorter paths inside it start at the same byte.
    last_path_start_byte: Option<usize>,
    /// Holds what links the file to the other files of its batch.
    rust_links: RustLinks,
}

/// Reads one parsed Rust file into its map entry, its candidates and its package uses.
pub fn read_rust(
    root_node: Node<'_>,
    source_text: &str,
    file_reading: &mut FileReading,
    options: &RustReadOptions<'_>,
) {
    let file_path = file_reading.source_file.path.clone();
    let rust_file = options.import_resolver.rust_file(&file_path);
    let mut reader = Reader {
        // keep what the read gives every file
        import_resolver: options.import_resolver,
        source_text,
        file_reading,
        rust_checks: options.rust_checks,
        should_read_packages: options.should_read_packages,
        should_read_test_code: options.should_read_test_code,
        // start in the file's own module with no open item
        open_modules: vec![rust_file.module.clone()],
        file_path,
        rust_file,
        open_scopes: Vec::new(),
        scoped_names: ScopedNames::default(),
        open_container_names: Vec::new(),
        item_facts_by_node_id: HashMap::new(),
        item_attributes: HashSet::new(),
        skipped_test_depth: 0,
        loop_bodies: Vec::new(),
        closure_roles_by_node_id: HashMap::new(),
        // start with nothing read
        origins_by_field_name: HashMap::new(),
        named_crates: HashSet::new(),
        glob_calls: HashSet::new(),
        module_uses: BTreeMap::new(),
        candidate_keys: HashSet::new(),
        call_counts: HashMap::new(),
        remaining_text_bytes: Cell::new(source_text.len() * BUILT_TEXT_RATIO),
        remaining_path_bytes: source_text.len() * BUILT_TEXT_RATIO,
        skipped_node_id: None,
        last_path_start_byte: None,
        rust_links: RustLinks::default(),
    };

    // open the file's own scope and bind the names that its items declare
    reader.open_scope(Scope {
        is_module: true,
        ..Scope::default()
    });
    reader.read_items(root_node, true);

    // read every node in source order
    for walk_step in SyntaxWalk::new(root_node) {
        reader.take_step(walk_step);
    }
    reader.finish_walk();
}

impl Reader<'_> {
    /// Goes into or out of a node, unless the node is below a node that the walk skips.
    fn take_step(&mut self, walk_step: WalkStep<'_>) {
        // every node that the walk reads has children. most nodes are names and punctuation without any
        let (WalkStep::Enter(node) | WalkStep::Leave(node)) = walk_step;
        if node.child_count() == 0 {
            return;
        }

        // go into or out of the node
        match (walk_step, self.skipped_node_id) {
            (WalkStep::Enter(node), None) => self.enter(node),
            (WalkStep::Leave(node), None) => self.leave(node),
            // end the skip once the walk leaves the skipped node
            (WalkStep::Leave(node), Some(skipped_node_id)) if node.id() == skipped_node_id => {
                self.skipped_node_id = None
            }
            (WalkStep::Enter(_) | WalkStep::Leave(_), Some(_)) => {}
        }
    }

    /// Reads a node before its children.
    fn enter(&mut self, node: Node<'_>) {
        match node.kind() {
            // open an item
            "mod_item" => self.enter_module(node),
            "function_item" => self.enter_function(node),
            "impl_item" | "trait_item" => self.enter_container(node),
            item_kind if is_plain_item(item_kind) => self.enter_plain_item(node),
            // open a scope, a loop or other code whose names end with it
            "closure_expression" => self.enter_closure(node),
            "async_block" => self.enter_async_block(),
            "block" => self.enter_block(node),
            "for_expression" | "while_expression" | "loop_expression" => self.enter_loop(node),
            "if_expression" => self.scoped_names.open_block(),
            "else_clause" => self.enter_else(),
            "match_arm" => self.enter_match_arm(node),
            // read a use of a name
            "call_expression" => self.read_call(node),
            "scoped_identifier" | "scoped_type_identifier" => self.read_path(node),
            "macro_invocation" => self.read_macro(node),
            "macro_definition" => self.read_macro_definition(node),
            // remember what a named value becomes
            "assignment_expression" | "compound_assignment_expr" => self.note_assignment(node),
            // read an attribute that comes before no item, such as the attribute of a field
            "attribute_item" | "inner_attribute_item" => {
                if !self.item_attributes.remove(&node.id()) {
                    self.read_attribute(node, to_line(node));
                }
                self.skipped_node_id = Some(node.id());
            }
            // skip what the container's items already gave
            "use_declaration" | "extern_crate_declaration" => {
                self.item_facts_by_node_id.remove(&node.id());
                self.skipped_node_id = Some(node.id());
            }
            _ => {}
        }
    }

    /// Reads a node after its children.
    fn leave(&mut self, node: Node<'_>) {
        match node.kind() {
            // close an item
            "mod_item" => self.leave_module(node),
            "function_item" => self.leave_function(node),
            "impl_item" | "trait_item" => self.leave_container(node),
            item_kind if is_plain_item(item_kind) => self.leave_item(node),
            // close a scope, a loop or other code whose names end with it
            "closure_expression" | "async_block" => self.close_scope(),
            "block" => self.leave_block(node),
            "for_expression" | "while_expression" | "loop_expression" | "if_expression" | "match_arm" => {
                self.scoped_names.close_block();
            }
            // bind a name once its value is read
            "let_declaration" => self.bind_let(node),
            "let_condition" => self.bind_pattern_of(node),
            _ => {}
        }
    }

    /// Says whether the walk is inside test code that the inspection kind does not read.
    fn is_in_skipped_test(&self) -> bool {
        self.skipped_test_depth > 0
    }

    /// Says whether the walk leaves out an item that is test code. A kind that reads test code leaves none out.
    fn is_skipped_test(&self, is_test: bool) -> bool {
        is_test && !self.should_read_test_code
    }

    /// Sorts what the walk listed and keeps what the other files of the batch complete.
    fn finish_walk(mut self) {
        // put the file's lists in order, then keep what links the file to the other files of its batch
        self.file_reading.finish_walk(&self.call_counts);
        self.rust_links.finish_walk(std::mem::take(&mut self.module_uses));
        self.file_reading.rust_links = Some(std::mem::take(&mut self.rust_links))
            .filter(|rust_links| !rust_links.is_empty())
            .map(Box::new);
    }
}

/// Says whether a kind of node is an item that declares one name and opens no scope of its own.
fn is_plain_item(item_kind: &str) -> bool {
    matches!(
        item_kind,
        "function_signature_item"
            | "struct_item"
            | "union_item"
            | "enum_item"
            | "type_item"
            | "const_item"
            | "static_item"
    )
}
