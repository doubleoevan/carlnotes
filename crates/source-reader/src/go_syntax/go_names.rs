//! Lists the names that a Go file uses and that no function of the file declares.
//! The names belong to the file's imports, to the file's package or to the language.
//!
//! One walk in source order is enough, because a name inside a function is visible only after its declaration.

use std::collections::{HashMap, HashSet};

use tree_sitter::Node;

use crate::syntax_tree::{SyntaxWalk, WalkStep, to_line, to_text, unwrap_parentheses};

/// Holds one use of a name.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct GoNameUse<'text> {
    /// Holds the name before the dot if the use has a dot.
    pub qualifier: Option<&'text str>,
    /// Holds the used name.
    pub name: &'text str,
    /// Holds the line that the use starts on.
    pub line: usize,
    /// Says what the use does with the name.
    pub role: GoNameRole,
    /// Identifies the node that the use starts at.
    pub node_id: usize,
}

/// Says what a use does with its name.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum GoNameRole {
    /// Calls the name. A conversion to a type reads the same.
    Call,
    /// Builds a value of the named type.
    Construction,
    /// Reads the name's value.
    Value,
    /// Names a type.
    Type,
}

/// Holds the names that a file uses, in source order.
#[derive(Debug, Default)]
pub struct GoNames<'text> {
    /// Lists the uses.
    pub uses: Vec<GoNameUse<'text>>,
    /// Counts the calls that start on each line.
    pub call_counts: HashMap<usize, usize>,
}

impl<'text> GoNames<'text> {
    /// Reads a file's names.
    pub fn read(root_node: Node<'_>, source_text: &'text str) -> Self {
        let mut name_reader = NameReader::new(source_text);
        for walk_step in SyntaxWalk::new(root_node) {
            match walk_step {
                WalkStep::Enter(node) => name_reader.enter(node),
                WalkStep::Leave(node) => name_reader.leave(node),
            }
        }
        name_reader.names
    }
}

/// Follows the open scopes during the walk.
#[derive(Default)]
struct NameReader<'tree, 'text> {
    /// Holds the file's text.
    source_text: &'text str,
    /// Holds the names found so far.
    names: GoNames<'text>,
    /// Holds the nodes that the walk is inside.
    open_nodes: Vec<Node<'tree>>,
    /// Holds the names that each open scope declares. A package's own level opens no scope.
    scopes: Vec<HashSet<&'text str>>,
    /// Counts the open scopes that declare each name. A use checks one map no matter how deep the use is.
    declaring_scope_counts: HashMap<&'text str, usize>,
    /// Holds the role that a parent gave each node below the parent, by node id.
    roles_by_node_id: HashMap<usize, GoNameRole>,
    /// Holds the ids of the nodes that name a declaration, a field or a name already listed.
    skipped_node_ids: HashSet<usize>,
}

impl<'tree, 'text> NameReader<'tree, 'text> {
    /// Starts at the package's level.
    fn new(source_text: &'text str) -> Self {
        Self {
            source_text,
            ..Self::default()
        }
    }

    /// Goes into a node. Opens its scope, declares the names that are visible from its start and lists a use.
    fn enter(&mut self, node: Node<'tree>) {
        let parent_node = self.open_nodes.last().copied();
        self.open_nodes.push(node);
        if opens_scope(node) {
            // declare a type's or a function's name in the scope around it
            if let Some(name_node) = node.child_by_field_name("name") {
                self.declare(name_node);
            }
            self.scopes.push(HashSet::new());
        }
        match node.kind() {
            // the parameters of a function are visible in its body
            "block" => self.declare_parameters(parent_node),
            // the name of a type switch is declared again in each case
            "type_case" | "default_case" => {
                self.declare_list(parent_node.and_then(|parent_node| parent_node.child_by_field_name("alias")));
            }
            "type_parameter_declaration" => self.declare_field(node, "name"),
            // a parameter's name is not a use. the function's body declares the name
            "parameter_declaration" | "variadic_parameter_declaration" => self.skip_field_names(node, "name"),
            "const_spec" | "var_spec" => self.skip_field_names(node, "name"),
            "short_var_declaration" => self.skip_list_names(node.child_by_field_name("left")),
            "range_clause" | "receive_statement" if declares_names(node) => {
                self.skip_list_names(node.child_by_field_name("left"));
            }
            "type_switch_statement" => self.skip_list_names(node.child_by_field_name("alias")),
            // skip a field's name in a struct literal. the name belongs to the struct
            "keyed_element" => {
                let field_name_node = node
                    .child_by_field_name("key")
                    .and_then(|key_node| key_node.named_child(0));
                self.skipped_node_ids
                    .extend(field_name_node.map(|field_name_node| field_name_node.id()));
            }
            _ => self.list_use(node),
        }
    }

    /// Goes out of a node. Declares the names that are visible after the node and closes its scope.
    fn leave(&mut self, node: Node<'tree>) {
        self.open_nodes.pop();
        match node.kind() {
            "short_var_declaration" => self.declare_list(node.child_by_field_name("left")),
            "range_clause" | "receive_statement" if declares_names(node) => {
                self.declare_list(node.child_by_field_name("left"));
            }
            "const_spec" | "var_spec" => self.declare_field(node, "name"),
            _ => {}
        }

        // only a node that opens a scope closes a scope
        if !opens_scope(node) {
            return;
        }

        // lower the count of each name that the closed scope declared. another open scope can declare the name too
        for name in self.scopes.pop().unwrap_or_default() {
            if let Some(declaring_scope_count) = self.declaring_scope_counts.get_mut(name) {
                *declaring_scope_count -= 1;
            }

            // a name that no open scope declares is free again
            if self.declaring_scope_counts.get(name) == Some(&0) {
                self.declaring_scope_counts.remove(name);
            }
        }
    }

    /// Declares the parameters of the function that a block is the body of. Any other block has no parameters.
    fn declare_parameters(&mut self, parent_node: Option<Node<'_>>) {
        for field_name in ["receiver", "parameters", "result"] {
            let list_node = parent_node.and_then(|parent_node| parent_node.child_by_field_name(field_name));
            let Some(list_node) = list_node.filter(|list_node| list_node.kind() == "parameter_list") else {
                continue;
            };

            // declare each parameter's names. a result without a name has a type alone
            let mut cursor = list_node.walk();
            for parameter_node in list_node.named_children(&mut cursor) {
                self.declare_field(parameter_node, "name");
            }
        }
    }

    /// Declares every name of a field.
    fn declare_field(&mut self, node: Node<'_>, field_name: &str) {
        let mut cursor = node.walk();
        for name_node in node.children_by_field_name(field_name, &mut cursor) {
            self.declare(name_node);
        }
    }

    /// Declares every name of an expression list.
    fn declare_list(&mut self, list_node: Option<Node<'_>>) {
        let Some(list_node) = list_node else {
            return;
        };

        // declare each name of the list in order
        let mut cursor = list_node.walk();
        for name_node in list_node.named_children(&mut cursor) {
            self.declare(name_node);
        }
    }

    /// Declares one name in the innermost scope. A name of the package itself shadows nothing.
    fn declare(&mut self, name_node: Node<'_>) {
        self.skipped_node_ids.insert(name_node.id());
        let name = to_text(name_node, self.source_text);

        // count the scope once, no matter how often it declares the name
        if let Some(scope) = self.scopes.last_mut()
            && scope.insert(name)
        {
            *self.declaring_scope_counts.entry(name).or_default() += 1;
        }
    }

    /// Keeps every name of a field from reading as a use.
    fn skip_field_names(&mut self, node: Node<'_>, field_name: &str) {
        let mut cursor = node.walk();
        let name_nodes = node.children_by_field_name(field_name, &mut cursor);
        self.skipped_node_ids.extend(name_nodes.map(|name_node| name_node.id()));
    }

    /// Keeps every name of an expression list from reading as a use.
    fn skip_list_names(&mut self, list_node: Option<Node<'_>>) {
        let Some(list_node) = list_node else {
            return;
        };
        let mut cursor = list_node.walk();
        let name_nodes = list_node.named_children(&mut cursor);
        self.skipped_node_ids.extend(name_nodes.map(|name_node| name_node.id()));
    }

    /// Lists the use that a node makes, if any.
    fn list_use(&mut self, node: Node<'_>) {
        match node.kind() {
            // count the call and give the called name its role. the walk reaches the called name later
            "call_expression" => {
                *self.names.call_counts.entry(to_line(node)).or_default() += 1;
                if let Some(function_node) = node.child_by_field_name("function") {
                    let called_node = to_called_node(function_node);
                    self.roles_by_node_id.insert(called_node.id(), GoNameRole::Call);
                }
            }
            // the grammar reads a call with one type argument as a conversion
            "type_conversion_expression" => self.give_type_role(node, GoNameRole::Call),
            "composite_literal" => self.give_type_role(node, GoNameRole::Construction),
            // a name behind a dot belongs to the name before the dot
            "selector_expression" => {
                let operand_node = node.child_by_field_name("operand").map(unwrap_parentheses);
                let qualifier_node = operand_node.filter(|operand_node| operand_node.kind() == "identifier");
                self.add_qualified_use(node, qualifier_node, node.child_by_field_name("field"));
            }
            // a type of another package
            "qualified_type" => {
                let qualifier_node = node.child_by_field_name("package");
                self.add_qualified_use(node, qualifier_node, node.child_by_field_name("name"));
            }
            // any other name is the package's own or the language's
            "identifier" => self.add_use(node, None, node, GoNameRole::Value),
            "type_identifier" => self.add_use(node, None, node, GoNameRole::Type),
            _ => {}
        }
    }

    /// Gives the name of a conversion's or a literal's type its role.
    fn give_type_role(&mut self, node: Node<'_>, role: GoNameRole) {
        let type_node = node.child_by_field_name("type");
        let named_type = match type_node {
            Some(generic_node) if generic_node.kind() == "generic_type" => generic_node.child_by_field_name("type"),
            _ => type_node,
        };
        self.roles_by_node_id
            .extend(named_type.map(|named_type| (named_type.id(), role)));
    }

    /// Lists a use of a name behind a dot.
    fn add_qualified_use(&mut self, node: Node<'_>, qualifier_node: Option<Node<'_>>, name_node: Option<Node<'_>>) {
        let default_role = if node.kind() == "qualified_type" {
            GoNameRole::Type
        } else {
            GoNameRole::Value
        };

        // skip both names, which the walk reaches again, and list the one use they make together
        self.skipped_node_ids
            .extend(qualifier_node.map(|qualifier_node| qualifier_node.id()));
        self.skipped_node_ids.extend(name_node.map(|name_node| name_node.id()));
        if let (Some(qualifier_node), Some(name_node)) = (qualifier_node, name_node) {
            self.add_use(node, Some(qualifier_node), name_node, default_role);
        }
    }

    /// Lists a use unless an open scope declares the name that the use starts with.
    fn add_use(
        &mut self,
        node: Node<'_>,
        qualifier_node: Option<Node<'_>>,
        name_node: Node<'_>,
        default_role: GoNameRole,
    ) {
        let first_node = qualifier_node.unwrap_or(name_node);
        let first_name = to_text(first_node, self.source_text);
        let is_skipped = qualifier_node.is_none() && self.skipped_node_ids.contains(&node.id());
        if is_skipped || first_name == "_" || self.declaring_scope_counts.contains_key(first_name) {
            return;
        }
        self.names.uses.push(GoNameUse {
            qualifier: qualifier_node.map(|_| first_name),
            name: to_text(name_node, self.source_text),
            line: to_line(first_node),
            role: self.roles_by_node_id.get(&node.id()).copied().unwrap_or(default_role),
            node_id: first_node.id(),
        });
    }
}

/// Says whether names declared inside a node are visible only there.
fn opens_scope(node: Node<'_>) -> bool {
    matches!(
        node.kind(),
        "function_declaration"
            | "method_declaration"
            | "func_literal"
            | "type_spec"
            | "type_alias"
            | "block"
            | "if_statement"
            | "for_statement"
            | "expression_switch_statement"
            | "type_switch_statement"
            | "select_statement"
            | "expression_case"
            | "type_case"
            | "default_case"
            | "communication_case"
    )
}

/// Says whether a range or a receive declares its names with `:=` instead of assigning to the names.
fn declares_names(node: Node<'_>) -> bool {
    let mut cursor = node.walk();
    node.children(&mut cursor).any(|child_node| child_node.kind() == ":=")
}

/// Returns the name that a call goes through, inside any parentheses and type arguments.
fn to_called_node(function_node: Node<'_>) -> Node<'_> {
    let called_node = unwrap_parentheses(function_node);
    if called_node.kind() != "index_expression" {
        return called_node;
    }

    // one type argument reads as an index
    called_node
        .child_by_field_name("operand")
        .map_or(called_node, unwrap_parentheses)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::language::SyntaxLanguage;
    use crate::syntax_tree::{PARSE_TIME_LIMIT, parse_source, to_tree};

    /// Writes each use that starts with one name inside a function's body.
    fn to_uses(body_text: &str, first_name: &str) -> Vec<String> {
        let source_text =
            format!("package main\nfunc run(ctx Context, names ...string) (err error) {{\n{body_text}\n}}\n");
        let syntax_root = parse_source(&source_text, SyntaxLanguage::Go, PARSE_TIME_LIMIT).unwrap();

        // count lines from the body's first line
        GoNames::read(to_tree(&syntax_root).root_node(), &source_text)
            .uses
            .into_iter()
            .filter(|name_use| name_use.qualifier.unwrap_or(name_use.name) == first_name)
            .map(|name_use| format!("{:?} {}:{}", name_use.role, name_use.name, name_use.line - 2))
            .collect()
    }

    #[test]
    fn lists_what_each_use_does() {
        assert_eq!(to_uses("router := chi.NewRouter()", "chi"), ["Call NewRouter:1"]);
        assert_eq!(to_uses("(chi.Walk)(router)", "chi"), ["Call Walk:1"]);
        assert_eq!(to_uses("lo.Map[string, int](names, size)", "lo"), ["Call Map:1"]);
        assert_eq!(to_uses("lo.Map[string](names)", "lo"), ["Call Map:1"]);
        assert_eq!(to_uses("client := &http.Client{}", "http"), ["Construction Client:1"]);
        assert_eq!(to_uses("set := lo.Set[string]{}", "lo"), ["Construction Set:1"]);
        assert_eq!(
            to_uses("router.Use(middleware.Logger)", "middleware"),
            ["Value Logger:1"]
        );
        assert_eq!(to_uses("var router chi.Router", "chi"), ["Type Router:1"]);
        assert_eq!(
            to_uses("http.DefaultClient.Do(request)", "http"),
            ["Value DefaultClient:1"]
        );
        assert_eq!(to_uses("go func() {\n\tchi.Walk()\n}()", "chi"), ["Call Walk:2"]);
        assert_eq!(to_uses("listOrders(ctx)", "listOrders"), ["Call listOrders:1"]);
        assert_eq!(
            to_uses("order := Order{Name: names}", "Order"),
            ["Construction Order:1"]
        );
    }

    #[test]
    fn skips_a_shadowed_name() {
        assert_eq!(to_uses("ctx.Done(); names.Len(); err.Error()", "ctx"), [""; 0]);
        // a name is declared after its own value
        assert_eq!(
            to_uses("chi := chi.NewRouter()\nchi.Use(log)", "chi"),
            ["Call NewRouter:1"]
        );
        assert_eq!(
            to_uses("var chi = chi.NewRouter()\nchi.Use(log)", "chi"),
            ["Call NewRouter:1"]
        );
        // and is gone after its scope
        assert_eq!(
            to_uses("if chi := open(); chi.Ready() {\n\tchi.Use(log)\n}\nchi.Walk()", "chi"),
            ["Call Walk:4"]
        );
        assert_eq!(
            to_uses("for _, chi := range list {\n\tchi.Use(log)\n}\nchi.Walk()", "chi"),
            ["Call Walk:4"]
        );
        assert_eq!(
            to_uses("func(chi Router) {\n\tchi.Use(log)\n}(chi.NewRouter())", "chi"),
            ["Call NewRouter:3"]
        );
    }

    #[test]
    fn skips_a_name_a_case_declares() {
        assert_eq!(
            to_uses(
                "switch chi := chi.Open().(type) {\ncase Router:\n\tchi.Use(log)\n}",
                "chi"
            ),
            ["Call Open:1"]
        );
        assert_eq!(
            to_uses(
                "select {\ncase chi := <-routers:\n\tchi.Use(log)\ncase <-chi.Done():\n}",
                "chi"
            ),
            ["Call Done:4"]
        );
    }

    #[test]
    fn skips_a_declared_or_a_field_name() {
        assert_eq!(to_uses("order := Order{Name: names}", "Name"), [""; 0]);
        assert_eq!(to_uses("total := 1\ntotal = 2", "total"), [""; 0]);
        assert_eq!(to_uses("_ = total", "_"), [""; 0]);
        assert_eq!(to_uses("type Row struct{ Name string }\nvar row Row", "Row"), [""; 0]);
    }

    #[test]
    fn counts_the_calls_of_a_line() {
        let source_text = "package main\nfunc run() {\n\topen(read(1))\n\tclose()\n}\n";
        let syntax_root = parse_source(source_text, SyntaxLanguage::Go, PARSE_TIME_LIMIT).unwrap();
        let names = GoNames::read(to_tree(&syntax_root).root_node(), source_text);
        assert_eq!(
            (names.call_counts.get(&3), names.call_counts.get(&4)),
            (Some(&2), Some(&1))
        );
    }
}
