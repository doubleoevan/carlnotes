//! Read Python symbols, bindings, calls and checks in source order.

mod bindings;
mod dispatch;
mod expressions;
pub mod manifests;
mod operations;
pub mod projects;
mod scope;

use crate::file_reader::FileReading;
use crate::import_resolver::ImportResolver;
use crate::read_result::{PackageCallSite, PackageEcosystem, SourceCall};
use crate::repository_map::file_imports::MAXIMUM_CALLS;
use crate::syntax_tree::{SyntaxWalk, WalkStep, list_syntax_children, to_line, to_text};
use bindings::{imports, literal_exports};
use expressions::qualified_name;
pub use operations::PythonChecks;
use std::collections::{HashMap, HashSet};
use tree_sitter::Node;

/// Keep the origin of a name separate from the name seen by its caller.
#[derive(Clone, Default)]
struct Binding {
    /// Original qualified Python name or receiver.
    qualified: String,
    /// Prefix visible in the current file.
    prefix: String,
    /// Selected module instead of an external distribution.
    target: Option<String>,
    /// Original name of an imported member.
    member: Option<String>,
    /// Whether this value has a proven page or size bound.
    is_bounded: bool,
    /// Relationships already fetched by this query.
    loaded_relationships: Vec<String>,
    /// Track a lazy queryset until a later operation materializes it.
    is_queryset: bool,
    /// Whether this value comes from a literal.
    is_constant: bool,
}

/// Lexical state discarded when the walker leaves the definition.
#[derive(Default)]
struct Scope {
    /// Bind imports and assignments independently per scope.
    names: HashMap<String, Binding>,
    /// Retain module paths instead of copying wildcard exports.
    wildcards: Vec<String>,
    /// Remember the enclosing symbol for verification and package calls.
    name: Option<String>,
    /// Identify methods.
    is_class_scope: bool,
    /// Check blocking calls only in async contexts.
    is_async_scope: bool,
    /// Count active loops within this scope.
    loop_depth: usize,
    /// Distinguish pagination in a while loop from bounded reads for each item.
    item_loop_depth: usize,
}

/// Keep only active names and line counts while traversing the tree.
struct Reader<'file> {
    /// Consult the shared path index.
    resolver: &'file ImportResolver,
    /// Retain the text only for this parse.
    source: &'file str,
    /// Collect facts for the current file.
    reading: &'file mut FileReading,
    /// Decide which checks apply.
    checks: &'file PythonChecks,
    /// Track active declarations.
    scopes: Vec<Scope>,
    /// Bind top-level names outside nested scopes.
    module: Scope,
    /// Track registrations only in potential dispatchers.
    dispatch: Option<dispatch::Registrations<'file>>,
    /// Count each call on a line once.
    call_counts: HashMap<usize, usize>,
    /// Keep explicit public symbols.
    exports: Option<HashSet<String>>,
    /// Avoid retaining package calls in other kinds.
    should_read_packages: bool,
}

/// Read one parsed tree and discard its scope data before the next file.
pub fn read_python(
    root: Node<'_>,
    source: &str,
    reading: &mut FileReading,
    resolver: &ImportResolver,
    checks: &PythonChecks,
    should_read_packages: bool,
) {
    // Keep imports and local shadows separate by scope.
    let mut reader = Reader {
        resolver,
        source,
        reading,
        checks,
        should_read_packages,
        scopes: Vec::new(),
        module: Scope::default(),
        call_counts: HashMap::new(),
        exports: literal_exports(root, source),
        dispatch: (source.contains('{') && source.contains("import")).then(dispatch::Registrations::default),
    };
    // Include a literal export of a selected submodule with no explicit import.
    reader.export_submodules();
    for step in SyntaxWalk::new(root) {
        match step {
            WalkStep::Enter(node) => reader.enter(node),
            WalkStep::Leave(node) => reader.leave(node),
        }
    }
    // Set the final line counts and stable order of edges.
    for site in &mut reader.reading.call_sites.package_call_sites {
        site.calls_on_line = reader.call_counts.get(&site.line).copied().unwrap_or(1);
    }
    // Freeze job ownership before dropping duplicate references.
    let file = &mut reader.reading.source_file;
    if let Some(dispatch) = reader.dispatch {
        file.job_handlers = dispatch.handlers();
    }
    for paths in [&mut file.references, &mut file.unresolved, &mut file.resolved_packages] {
        paths.sort_unstable();
        paths.dedup();
    }
    // Merge syntax signals with independent file signals.
    for lines in [&mut file.routes, &mut file.jobs, &mut file.queries] {
        lines.sort_unstable();
        lines.dedup();
    }
}

impl Reader<'_> {
    /// Link only real submodules listed on a package entry.
    fn export_submodules(&mut self) {
        let file = &mut self.reading.source_file;
        if !file.path.ends_with("__init__.py") {
            return;
        }
        // Restrict the walk to explicit export names.
        for name in self.exports.iter().flatten() {
            if let Some(path) = self.resolver.resolve_python(&file.path, &format!(".{name}")) {
                file.references.push(path.as_str().into());
            }
        }
    }

    /// Handle a node once without recursive descent.
    fn enter(&mut self, node: Node<'_>) {
        match node.kind() {
            "import_statement" | "import_from_statement" => {
                if let Some(items) = imports(node, self.source) {
                    for import in items {
                        self.bind_import(import);
                    }
                } else if let Some(module) = node.child_by_field_name("module_name") {
                    // Mark a prefix that exceeded the import bound as unresolved.
                    self.reading
                        .source_file
                        .unresolved
                        .push(to_text(module, self.source).into());
                }
            }
            "class_definition" | "function_definition" => self.enter_definition(node),
            "lambda"
            | "list_comprehension"
            | "set_comprehension"
            | "dictionary_comprehension"
            | "generator_expression" => {
                // Bind iteration names before visiting the leading expression.
                self.scopes.push(Scope {
                    is_async_scope: self.scope().is_async_scope,
                    loop_depth: if node.kind() == "lambda" {
                        0
                    } else {
                        self.scope().loop_depth + 1
                    },
                    item_loop_depth: if node.kind() == "lambda" {
                        0
                    } else {
                        self.scope().item_loop_depth + 1
                    },
                    ..Scope::default()
                });
                for child in list_syntax_children(node) {
                    if child.kind() == "for_in_clause" {
                        self.bind_iteration(child);
                    }
                }
            }
            "parameters" | "lambda_parameters" => {
                for parameter in list_syntax_children(node) {
                    self.shadow(Some(parameter));
                }
            }
            "for_statement" | "for_in_clause" => {
                // Evaluate the outermost iterable once at its enclosing loop depth.
                if first_comprehension_clause(node) && self.scope().item_loop_depth > 0 {
                    self.scope_mut().loop_depth -= 1;
                    self.scope_mut().item_loop_depth -= 1;
                }
                // Check a lazy iterable before binding its target.
                if let Some(iterable) = node.child_by_field_name("right") {
                    self.consume_query(iterable);
                }
            }
            "block" => {
                // Count only work inside the loop body.
                if let Some(parent) = loop_body(node) {
                    self.scope_mut().loop_depth += 1;
                    if parent.kind() == "for_statement" {
                        self.scope_mut().item_loop_depth += 1;
                        self.bind_iteration(parent);
                    }
                }
            }
            // Count real uses of a callback before excluding it.
            "identifier" => {
                if let Some(dispatch) = &mut self.dispatch {
                    dispatch.note_use(to_text(node, self.source));
                }
            }
            "pair" if self.dispatch.is_some() => self.register_handler(node),
            "call" => {
                if let Some(dispatch) = &mut self.dispatch {
                    dispatch.note_call(node, self.source);
                }
                self.call(node);
            }
            // Collect signal declarations and their supporting evidence.
            "decorator" => self.decorator(node),
            // Report a lazy relationship in its enclosing loop.
            "attribute"
                if node.end_byte() - node.start_byte() < 300
                    && qualified_name(node, self.source).is_some_and(|name| name.contains(".awaitable_attrs.")) =>
            {
                // Check the attribute itself even without parentheses.
                self.operation(node, "awaitable_attrs", None);
            }
            _ => {}
        }
    }

    /// Record deferred evaluation at the point where a lazy query is consumed.
    fn consume_query(&mut self, node: Node<'_>) {
        if node.kind() != "identifier" {
            return;
        }
        // Recover the binding when evaluation occurs later.
        let name = to_text(node, self.source);
        if self
            .binding(name)
            .is_some_and(|value| value.is_queryset && !value.is_bounded)
        {
            self.operation(node, "all", None);
        }
    }

    /// Commit assignments after their right-hand sides and pop lexical scopes.
    fn leave(&mut self, node: Node<'_>) {
        match node.kind() {
            "function_definition"
            | "class_definition"
            | "lambda"
            | "list_comprehension"
            | "set_comprehension"
            | "dictionary_comprehension"
            | "generator_expression" => {
                self.scopes.pop();
            }
            "block" => {
                if let Some(parent) = loop_body(node) {
                    self.scope_mut().loop_depth -= 1;
                    self.scope_mut().item_loop_depth -= usize::from(parent.kind() == "for_statement");
                }
            }
            // Restore the per-item depth for subsequent clauses.
            "for_in_clause" if first_comprehension_clause(node) => {
                self.scope_mut().loop_depth += 1;
                self.scope_mut().item_loop_depth += 1;
            }
            "assignment" | "named_expression" => self.assign(node),
            "as_pattern" => self.shadow(node.child_by_field_name("alias")),
            _ => {}
        }
    }

    /// Add route signals and recognize bare job decorators.
    fn decorator(&mut self, node: Node<'_>) {
        let Some(child) = node.named_child(0) else {
            return;
        };
        // Accept dotted decorators with or without parentheses.
        let name = child.child_by_field_name("function").unwrap_or(child);
        let Some(ref callee) = qualified_name(name, self.source) else {
            return;
        };
        if matches!(
            callee.rsplit('.').next(),
            Some("get" | "post" | "put" | "patch" | "delete" | "route" | "api_route" | "websocket" | "action")
        ) {
            self.reading.source_file.routes.push(to_line(node));
        }
        if child.kind() != "call" {
            self.operation(child, callee, self.resolve(callee));
        }
    }

    /// Emit one call per syntactic invocation and reuse its binding for the checks.
    fn call(&mut self, node: Node<'_>) {
        let Some(function) = node.child_by_field_name("function") else {
            return;
        };
        if function.end_byte() - function.start_byte() > 1024 {
            return;
        }
        // Recognize built-ins that force a lazy query to run.
        let Some(ref path) = qualified_name(function, self.source) else {
            return;
        };
        let callee = path.as_str();
        // Resolve only built-ins that materialize their first argument.
        if matches!(callee, "list" | "tuple" | "sorted" | "sum" | "set" | "len")
            && let Some(value) = node
                .child_by_field_name("arguments")
                .and_then(|args| args.named_child(0))
        {
            self.consume_query(value);
        }
        // Resolve the original API behind aliases and instances.
        let binding = self.resolve(callee);
        let line = to_line(function);
        *self.call_counts.entry(line).or_default() += 1;
        self.operation(node, callee, binding.clone());
        // Keep the direct call when a later method belongs to an unknown return type.
        if let Some((receiver, _)) = to_text(function, self.source).split_once('(')
            && !receiver
                .rsplit('.')
                .next()
                .is_some_and(|name| name.starts_with(char::is_uppercase))
        {
            return;
        }
        // Record only calls with a proven import binding.
        let Some(binding) = binding else {
            return;
        };
        // Keep the initializer as target, with the original name for the existing graph walk.
        if let Some(path) = binding.target {
            if let Some(member) = binding.member
                && self.reading.source_file.calls.len() < MAXIMUM_CALLS
            {
                let name = self.resolver.original_python_member_name(&path, &member);
                self.reading.source_file.calls.push(SourceCall {
                    path: path.as_str().into(),
                    name: name.as_str().into(),
                    line,
                });
            }
            return;
        }
        if !self.should_read_packages {
            return;
        }
        // Preserve the original import spelling for distribution ownership checks.
        let Some((package, api)) = binding.qualified.split_once('.') else {
            return;
        };
        let symbol = callee.split('.').next().unwrap_or(callee);
        self.reading.call_sites.package_call_sites.push(PackageCallSite {
            ecosystem: PackageEcosystem::Pypi,
            package_name: package.into(),
            api: api.into(),
            file_path: self.reading.source_file.path.as_str().into(),
            line,
            symbol_name: symbol.into(),
            simple_fetch: false,
            subpath: None,
            additional_lines: Vec::new(),
            calls_on_line: 1,
        });
    }
}

/// Distinguish a loop body from the iterable and the optional else block.
fn loop_body(node: Node<'_>) -> Option<Node<'_>> {
    node.parent().filter(|parent| {
        matches!(parent.kind(), "for_statement" | "while_statement") && parent.child_by_field_name("body") == Some(node)
    })
}

/// Keep nested iterables inside the enclosing comprehension.
fn first_comprehension_clause(node: Node<'_>) -> bool {
    node.kind() == "for_in_clause"
        && node
            .prev_named_sibling()
            .is_none_or(|previous| !matches!(previous.kind(), "if_clause" | "for_in_clause"))
}
