//! Resolves each name in a TypeScript or JavaScript file to the declaration that the name refers to.
//!
//! One walk declares every name in its scope. A function can use a name that is declared below the function.
//! The uses resolve after that walk.

mod name_resolution;

use std::collections::{HashMap, HashSet};

use tree_sitter::Node;

use crate::repository_map::script_symbols::list_pattern_names;
use crate::syntax_tree::{SyntaxWalk, WalkStep, to_text};

/// Identifies one scope of a file.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
struct ScopeId(usize);

/// Identifies one declared name of a file.
#[derive(Clone, Copy, Debug, Eq, Hash, PartialEq)]
pub struct BindingId(usize);

/// Says which `var` declarations a scope holds.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
enum ScopeLevel {
    /// Holds every `var` inside the scope, as a function or a module does.
    Function,
    /// Leaves a `var` to the function around the scope, as a block does.
    Block,
}

/// Holds one scope's names.
struct Scope<'text> {
    /// Holds the scope around this scope.
    outer_scope: Option<ScopeId>,
    /// Holds the closest function scope, or else the file's outermost scope, that a `var` in this scope belongs to.
    function_scope: ScopeId,
    /// Holds the names declared in the scope.
    names: HashMap<&'text str, BindingId>,
}

/// Holds one declared name.
struct Binding {
    /// Identifies the node that declares the name.
    declaring_node_id: usize,
    /// Says whether nothing assigns to the name after its declaration.
    is_constant: bool,
}

/// Holds a name used somewhere in the file.
struct NameUse<'tree> {
    /// Holds the name's node.
    node: Node<'tree>,
    /// Holds the scope that the name is used in.
    scope: ScopeId,
    /// Says whether the use reads the name, assigns to it or both.
    access: NameAccess,
}

/// Says what a use does with its name.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
enum NameAccess {
    /// Reads the value.
    Read,
    /// Assigns a value.
    Write,
    /// Reads the value and assigns another value, as `count++` does.
    Update,
}

/// Holds the declaration of each use and the reads of each declaration in a resolved file.
pub struct ScriptScopes<'tree> {
    /// Holds each declared name.
    bindings: Vec<Binding>,
    /// Holds the declaration that each use and each declaring node refers to, by node id.
    bindings_by_node_id: HashMap<usize, BindingId>,
    /// Holds the nodes that read each declared name.
    reads_by_binding: HashMap<BindingId, Vec<Node<'tree>>>,
    /// Holds the names of the module's own scope.
    module_names: HashMap<Box<str>, BindingId>,
}

impl<'tree> ScriptScopes<'tree> {
    /// Resolves every name of a file.
    pub fn read(root_node: Node<'tree>, source_text: &str, is_svelte: bool) -> Self {
        let mut scope_reader = ScopeReader::new(source_text);
        scope_reader.is_svelte = is_svelte;
        for walk_step in SyntaxWalk::new(root_node) {
            match walk_step {
                WalkStep::Enter(node) => scope_reader.enter(node),
                WalkStep::Leave(_) => scope_reader.leave(),
            }
        }
        scope_reader.resolve()
    }

    /// Returns the declaration that a name's node refers to.
    pub fn to_binding(&self, name_node: Node<'_>) -> Option<BindingId> {
        self.bindings_by_node_id.get(&name_node.id()).copied()
    }

    /// Finds a name that the module's own scope declares.
    pub fn find_module_name(&self, name: &str) -> Option<(&str, BindingId)> {
        let (module_name, binding) = self.module_names.get_key_value(name)?;
        Some((module_name, *binding))
    }

    /// Says whether nothing assigns to a name after its declaration.
    pub fn is_constant(&self, binding: BindingId) -> bool {
        self.bindings[binding.0].is_constant
    }

    /// Lists the nodes that read a declared name.
    pub fn list_reads(&self, binding: BindingId) -> &[Node<'tree>] {
        self.reads_by_binding.get(&binding).map_or(&[], Vec::as_slice)
    }
}

/// Follows the open scopes during the walk.
#[derive(Default)]
struct ScopeReader<'tree, 'text> {
    /// Allow Svelte store subscriptions in this file.
    is_svelte: bool,
    /// Holds the file's text.
    source_text: &'text str,
    /// Holds every scope met so far.
    scopes: Vec<Scope<'text>>,
    /// Holds every declared name met so far.
    bindings: Vec<Binding>,
    /// Holds the uses to resolve after the walk.
    name_uses: Vec<NameUse<'tree>>,
    /// Holds the ids of declarations, type names, export names and assignment targets, which read no value.
    skipped_node_ids: HashSet<usize>,
    /// Holds the scope and the kind of each open node.
    open_nodes: Vec<(ScopeId, &'tree str)>,
}

impl<'tree, 'text> ScopeReader<'tree, 'text> {
    /// Starts before the walk with no scope open.
    fn new(source_text: &'text str) -> Self {
        Self {
            source_text,
            ..Self::default()
        }
    }

    /// Goes into a node. Opens the node's scope and records the names that the node declares and uses.
    fn enter(&mut self, node: Node<'tree>) {
        let node_kind = node.kind();
        let (outer_scope, parent_kind) = self.open_nodes.last().copied().unzip();
        let parent_kind = parent_kind.unwrap_or_default();

        // find the level of the scope that the node opens. a root that is no program opens a function scope
        let scope_level =
            to_scope_level(node_kind, parent_kind).or(outer_scope.is_none().then_some(ScopeLevel::Function));

        // declare the node's own name in the scope around the node. open the scope of what the node holds
        let scope = match scope_level {
            Some(scope_level) => {
                if let Some(outer_scope) = outer_scope {
                    self.declare_own_name(node, outer_scope);
                }
                // open the scope. a function expression's own name is visible inside the expression alone
                let inner_scope = self.open_scope(outer_scope, scope_level);
                if matches!(node_kind, "function_expression" | "generator_function" | "class") {
                    self.declare_name_field(node, inner_scope);
                }
                inner_scope
            }
            // keep every other node in the scope around the node
            None => {
                let current_scope = outer_scope.unwrap_or(ScopeId(0));
                self.declare_own_name(node, current_scope);
                current_scope
            }
        };

        // declare what the node holds. note what the node changes
        self.open_nodes.push((scope, node_kind));
        self.declare_variables(node, parent_kind, scope);
        self.record_writes(node, scope);

        // record a name that nothing above skipped as a read
        let is_name = matches!(
            node_kind,
            "identifier" | "shorthand_property_identifier" | "type_identifier"
        );
        if is_name && !self.skipped_node_ids.contains(&node.id()) {
            self.name_uses.push(NameUse {
                node,
                scope,
                access: NameAccess::Read,
            });
        }
    }

    /// Goes out of a node.
    fn leave(&mut self) {
        self.open_nodes.pop();
    }

    /// Opens a scope inside another.
    fn open_scope(&mut self, outer_scope: Option<ScopeId>, scope_level: ScopeLevel) -> ScopeId {
        let scope = ScopeId(self.scopes.len());
        let function_scope = match (scope_level, outer_scope) {
            (ScopeLevel::Block, Some(outer_scope)) => self.scopes[outer_scope.0].function_scope,
            _ => scope,
        };
        self.scopes.push(Scope {
            outer_scope,
            function_scope,
            names: HashMap::new(),
        });
        scope
    }

    /// Declares the name that a function, class, enum or namespace statement gives itself, and no other name.
    fn declare_own_name(&mut self, node: Node<'tree>, scope: ScopeId) {
        match node.kind() {
            "function_declaration"
            | "generator_function_declaration"
            | "function_signature"
            | "class_declaration"
            | "abstract_class_declaration"
            | "enum_declaration"
            | "internal_module" => self.declare_name_field(node, scope),
            _ => self.skip_names(node),
        }
    }

    /// Declares the node in the `name` field.
    fn declare_name_field(&mut self, node: Node<'tree>, scope: ScopeId) {
        if let Some(name_node) = node.child_by_field_name("name") {
            self.declare(name_node, scope);
        }
    }

    /// Skips type names and an export's new names and names from another file, which read no value.
    fn skip_names(&mut self, node: Node<'tree>) {
        let mut cursor = node.walk();
        let name_nodes: Vec<Node<'tree>> = match node.kind() {
            "interface_declaration"
            | "type_alias_declaration"
            | "type_parameter"
            | "mapped_type_clause"
            | "nested_type_identifier" => node.child_by_field_name("name").into_iter().collect(),
            "export_specifier" => node.child_by_field_name("alias").into_iter().collect(),
            "namespace_export" => node.named_children(&mut cursor).collect(),
            // a list with a source exports another file's names
            "export_statement" if node.child_by_field_name("source").is_some() => node
                .named_children(&mut cursor)
                .filter(|child_node| child_node.kind() == "export_clause")
                .flat_map(|clause_node| {
                    let mut specifier_cursor = clause_node.walk();
                    clause_node.named_children(&mut specifier_cursor).collect::<Vec<_>>()
                })
                .filter_map(|specifier_node| specifier_node.child_by_field_name("name"))
                .collect(),
            _ => return,
        };
        self.skipped_node_ids.extend(name_nodes.iter().map(Node::id));
    }

    /// Declares the variables, parameters and imports that one node introduces.
    fn declare_variables(&mut self, node: Node<'tree>, parent_kind: &str, scope: ScopeId) {
        match node.kind() {
            // declare a variable. a `var` belongs to the function around it
            "variable_declarator" => {
                let declaring_scope = if parent_kind == "variable_declaration" {
                    self.to_function_scope(scope)
                } else {
                    scope
                };
                self.declare_pattern(node.child_by_field_name("name"), declaring_scope);
            }
            // declare a loop's name only after a keyword
            "for_in_statement" => {
                let declaration_kind = node
                    .child_by_field_name("kind")
                    .map(|kind_node| to_text(kind_node, self.source_text));
                // pick the scope. a `var` belongs to the function around the loop
                let declaring_scope = if declaration_kind == Some("var") {
                    self.to_function_scope(scope)
                } else {
                    scope
                };

                // declare the name after a keyword. a loop without a keyword only assigns the name
                if declaration_kind.is_some() {
                    self.declare_pattern(node.child_by_field_name("left"), declaring_scope);
                }
            }
            // declare a parameter here. a tuple type or a lone signature keeps its parameters inside
            "required_parameter" | "optional_parameter" => {
                self.declare_pattern(
                    node.child_by_field_name("pattern")
                        .or_else(|| node.child_by_field_name("name")),
                    scope,
                );
            }
            // declare a JavaScript parameter. JavaScript has no node around a parameter
            "formal_parameters" => {
                let mut cursor = node.walk();
                for parameter_node in node.named_children(&mut cursor) {
                    if !matches!(parameter_node.kind(), "required_parameter" | "optional_parameter") {
                        self.declare_pattern(Some(parameter_node), scope);
                    }
                }
            }
            "arrow_function" | "catch_clause" => self.declare_pattern(node.child_by_field_name("parameter"), scope),
            // declare the name of an import. every import is a name of the module
            "import_clause" | "namespace_import" | "import_require_clause" | "import_alias" => {
                let mut cursor = node.walk();
                let name_node = node
                    .named_children(&mut cursor)
                    .find(|child_node| child_node.kind() == "identifier");
                self.declare_pattern(name_node, scope);
            }
            // declare the local name of an import. the name that the other file exports is no use of a local name
            "import_specifier" => {
                let imported_name = node.child_by_field_name("name");
                let local_name = node.child_by_field_name("alias").or(imported_name);
                // look up neither name
                self.skipped_node_ids
                    .extend(imported_name.map(|name_node| name_node.id()));
                self.declare_pattern(local_name, scope);
            }
            _ => {}
        }
    }

    /// Declares each name of a pattern.
    fn declare_pattern(&mut self, pattern_node: Option<Node<'tree>>, scope: ScopeId) {
        for name_node in pattern_node.into_iter().flat_map(list_pattern_names) {
            self.declare(name_node, scope);
        }
    }

    /// Declares one name or marks the name reassigned if the scope already has that name.
    fn declare(&mut self, name_node: Node<'tree>, scope: ScopeId) {
        self.skipped_node_ids.insert(name_node.id());
        let name = to_text(name_node, self.source_text);

        // mark the name as changeable at a second declaration
        if let Some(earlier_binding) = self.scopes[scope.0].names.get(name) {
            self.bindings[earlier_binding.0].is_constant = false;
            return;
        }
        self.scopes[scope.0].names.insert(name, BindingId(self.bindings.len()));
        self.bindings.push(Binding {
            declaring_node_id: name_node.id(),
            is_constant: true,
        });
    }

    /// Records the names that an assignment or an update changes.
    fn record_writes(&mut self, node: Node<'tree>, scope: ScopeId) {
        let (assigned_node, name_access) = match node.kind() {
            "assignment_expression" | "augmented_assignment_expression" => {
                (node.child_by_field_name("left"), NameAccess::Write)
            }
            "for_in_statement" if node.child_by_field_name("kind").is_none() => {
                (node.child_by_field_name("left"), NameAccess::Write)
            }
            "update_expression" => (node.child_by_field_name("argument"), NameAccess::Update),
            _ => return,
        };
        for name_node in assigned_node.into_iter().flat_map(list_pattern_names) {
            self.skipped_node_ids.insert(name_node.id());
            self.name_uses.push(NameUse {
                node: name_node,
                scope,
                access: name_access,
            });
        }
    }

    /// Returns the closest scope that a `var` belongs to.
    fn to_function_scope(&self, scope: ScopeId) -> ScopeId {
        self.scopes[scope.0].function_scope
    }
}

/// Returns the level of the scope that a node opens, or nothing if the node opens none.
fn to_scope_level(kind: &str, parent_kind: &str) -> Option<ScopeLevel> {
    match kind {
        _ if is_function_kind(kind) => Some(ScopeLevel::Function),
        "program"
        | "class_static_block"
        | "function_signature"
        | "method_signature"
        | "abstract_method_signature"
        | "function_type"
        | "constructor_type"
        | "construct_signature"
        | "call_signature"
        | "tuple_type" => Some(ScopeLevel::Function),
        // a function's body and a catch clause's body share the scope of their parameters
        "statement_block" => match parent_kind {
            _ if is_function_kind(parent_kind) => None,
            "catch_clause" => None,
            "internal_module" | "module" => Some(ScopeLevel::Function),
            _ => Some(ScopeLevel::Block),
        },
        "for_statement" | "for_in_statement" | "while_statement" | "do_statement" | "switch_statement"
        | "catch_clause" | "class" => Some(ScopeLevel::Block),
        _ => None,
    }
}

/// Says whether a node kind is a function that can have a body of statements.
pub(crate) fn is_function_kind(kind: &str) -> bool {
    matches!(
        kind,
        "function_declaration"
            | "generator_function_declaration"
            | "function_expression"
            | "generator_function"
            | "arrow_function"
            | "method_definition"
    )
}
