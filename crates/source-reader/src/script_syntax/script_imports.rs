//! Binds each imported name of a TypeScript or JavaScript file to the module and the export that the name comes from.

use std::collections::{BTreeSet, HashMap, HashSet};

use tree_sitter::Node;

use crate::script_syntax::script_scopes::{BindingId, ScriptScopes};
use crate::syntax_tree::{SyntaxWalk, WalkStep, first_syntax_child, list_syntax_children, to_string_value, to_text};

/// Holds what one imported name stands for.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ImportedName {
    /// Holds the module specifier as written in the file.
    pub specifier: String,
    /// Says which export the name stands for.
    pub export: ImportedExport,
}

/// Says which export of a module a name stands for.
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum ImportedExport {
    /// Stands for the default export, a namespace of every export or a whole CommonJS module.
    Default,
    /// Stands for one export by its name.
    Named(String),
}

/// Identifies one import. The import's aliases share the identifier.
#[derive(Clone, Copy, Debug, Eq, Hash, PartialEq)]
pub struct ImportId(usize);

/// Names a member that a file assigns to.
#[derive(Clone, Debug, Eq, Hash, PartialEq)]
enum ReplacedMember {
    /// Names the member.
    Named(String),
    /// Marks a member picked at run time. The picked member can be any member.
    Any,
}

/// Holds a file's imports.
#[derive(Debug, Default)]
pub struct ScriptImports {
    /// Holds each import.
    imports: Vec<ImportedName>,
    /// Holds the import that each declared name stands for.
    imports_by_binding: HashMap<BindingId, ImportId>,
    /// Holds the members that the file assigns to, by import.
    replaced_members: HashMap<ImportId, HashSet<ReplacedMember>>,
    /// Holds every module specifier of the file. Type imports and re-exports are included.
    pub specifiers: BTreeSet<String>,
}

/// Holds the aliases and member writes to resolve after every import is known.
#[derive(Default)]
struct UnresolvedNames {
    /// Holds the name that each constant alias copies.
    aliases: HashMap<BindingId, BindingId>,
    /// Holds each member write with the name that the write goes through.
    member_writes: Vec<(BindingId, ReplacedMember)>,
}

impl ScriptImports {
    /// Reads a file's imports.
    pub fn read(root_node: Node<'_>, source_text: &str, script_scopes: &ScriptScopes<'_>) -> Self {
        let mut script_imports = Self::default();
        let mut unresolved_names = UnresolvedNames::default();
        let mut declaration_kind = "";

        // read every import and what later code does to its names
        for walk_step in SyntaxWalk::new(root_node) {
            let WalkStep::Enter(node) = walk_step else {
                continue;
            };
            script_imports
                .specifiers
                .extend(to_module_specifier(node, source_text).map(str::to_owned));

            // bind the names that the node declares
            match node.kind() {
                "import_statement" => script_imports.bind_import_statement(node, source_text, script_scopes),
                // a declarator follows the keyword that says whether the declarator is constant
                "lexical_declaration" | "variable_declaration" => {
                    declaration_kind = node.child(0).map_or("", |keyword_node| keyword_node.kind());
                }
                "variable_declarator" if declaration_kind == "const" => {
                    script_imports.bind_constant(node, source_text, script_scopes, &mut unresolved_names);
                }
                // a write to a member replaces what the package put there
                "assignment_expression" => {
                    unresolved_names
                        .member_writes
                        .extend(to_member_write(node, source_text, script_scopes));
                }
                _ => {}
            }
        }

        // resolve the aliases once every import is known
        script_imports.resolve(unresolved_names);
        script_imports
    }

    /// Returns the import that a declared name stands for.
    pub fn to_import(&self, binding: BindingId) -> Option<(ImportId, &ImportedName)> {
        let import_id = *self.imports_by_binding.get(&binding)?;
        Some((import_id, &self.imports[import_id.0]))
    }

    /// Says whether the file assigns to a member of an import.
    pub fn is_replaced_member(&self, import_id: ImportId, member_name: &str) -> bool {
        self.replaced_members.get(&import_id).is_some_and(|replaced_members| {
            replaced_members.contains(&ReplacedMember::Any)
                || replaced_members.contains(&ReplacedMember::Named(member_name.to_owned()))
        })
    }

    /// Records that a declared name stands for an import.
    fn bind(&mut self, binding: Option<BindingId>, imported_name: ImportedName) {
        let Some(binding) = binding else {
            return;
        };
        self.imports_by_binding.insert(binding, ImportId(self.imports.len()));
        self.imports.push(imported_name);
    }

    /// Binds the names of an import statement that exist at run time.
    fn bind_import_statement(&mut self, node: Node<'_>, source_text: &str, script_scopes: &ScriptScopes<'_>) {
        let Some(specifier) = to_module_specifier(node, source_text) else {
            return;
        };

        // find the import's clause. an import with no clause, as `import "module"`, brings no name
        let mut cursor = node.walk();
        let Some(clause_node) = node
            .children(&mut cursor)
            .find(|child_node| child_node.kind() == "import_clause")
        else {
            return;
        };

        // `import type` has a clause too
        if has_type_keyword(node) {
            return;
        }

        // bind a default name, a namespace and a list of names
        let mut clause_cursor = clause_node.walk();
        for child_node in clause_node.named_children(&mut clause_cursor) {
            match child_node.kind() {
                "identifier" => self.bind(
                    script_scopes.to_binding(child_node),
                    ImportedName {
                        specifier: specifier.to_owned(),
                        export: ImportedExport::Default,
                    },
                ),
                "namespace_import" => self.bind(
                    first_syntax_child(child_node).and_then(|name_node| script_scopes.to_binding(name_node)),
                    ImportedName {
                        specifier: specifier.to_owned(),
                        export: ImportedExport::Default,
                    },
                ),
                "named_imports" => self.bind_named_imports(child_node, specifier, source_text, script_scopes),
                _ => {}
            }
        }
    }

    /// Binds a list of imported names.
    fn bind_named_imports(
        &mut self,
        list_node: Node<'_>,
        specifier: &str,
        source_text: &str,
        script_scopes: &ScriptScopes<'_>,
    ) {
        let mut cursor = list_node.walk();

        // bind each name of the list. a type in the list brings no name
        for import_specifier_node in list_node.named_children(&mut cursor) {
            let Some(name_node) = import_specifier_node.child_by_field_name("name") else {
                continue;
            };
            if has_type_keyword(import_specifier_node) {
                continue;
            }

            // bind the local name to the exported name. the local name is the alias if the import renames the export
            let export_name =
                to_string_value(name_node, source_text).unwrap_or_else(|| to_text(name_node, source_text));
            let local_node = import_specifier_node.child_by_field_name("alias").unwrap_or(name_node);
            self.bind(
                script_scopes.to_binding(local_node),
                ImportedName {
                    specifier: specifier.to_owned(),
                    export: ImportedExport::Named(export_name.to_owned()),
                },
            );
        }
    }

    /// Binds a constant that copies another name or holds a required module.
    fn bind_constant(
        &mut self,
        declarator_node: Node<'_>,
        source_text: &str,
        script_scopes: &ScriptScopes<'_>,
        unresolved_names: &mut UnresolvedNames,
    ) {
        let name_node = declarator_node.child_by_field_name("name");
        let value_node = declarator_node.child_by_field_name("value");
        let (Some(name_node), Some(value_node)) = (name_node, value_node) else {
            return;
        };

        // record an alias of a name that never changes
        if value_node.kind() == "identifier" && name_node.kind() == "identifier" {
            let source_binding = script_scopes
                .to_binding(value_node)
                .filter(|source_binding| script_scopes.is_constant(*source_binding));
            // keep the alias until every import is known
            if let (Some(alias), Some(source_binding)) = (script_scopes.to_binding(name_node), source_binding) {
                unresolved_names.aliases.insert(alias, source_binding);
            }
            return;
        }

        // bind the name of a whole required module or the names that a pattern takes from the module
        let Some(specifier) = to_required_specifier(value_node, source_text, script_scopes) else {
            return;
        };
        if name_node.kind() == "identifier" {
            self.bind(
                script_scopes.to_binding(name_node),
                ImportedName {
                    specifier: specifier.to_owned(),
                    export: ImportedExport::Default,
                },
            );
        } else if name_node.kind() == "object_pattern" {
            for (export_name, local_node) in list_destructured_names(name_node, source_text) {
                self.bind(
                    script_scopes.to_binding(local_node),
                    ImportedName {
                        specifier: specifier.to_owned(),
                        export: ImportedExport::Named(export_name.to_owned()),
                    },
                );
            }
        }
    }

    /// Gives each alias the import that the alias copies and each member write the import that the write changes.
    fn resolve(&mut self, unresolved_names: UnresolvedNames) {
        let mut source_by_alias: HashMap<BindingId, BindingId> = HashMap::new();
        for alias in unresolved_names.aliases.keys() {
            // follow the aliases to the name at their start or to an alias with a known start. a cycle ends the search
            let mut passed_names = HashSet::new();
            let mut source_binding = *alias;
            while let Some(next_binding) = unresolved_names.aliases.get(&source_binding) {
                if let Some(known_source) = source_by_alias.get(&source_binding) {
                    source_binding = *known_source;
                    break;
                }

                // stop at an alias met twice. the alias closes a cycle
                if !passed_names.insert(source_binding) {
                    break;
                }
                source_binding = *next_binding;
            }

            // every alias that the search passed starts at the same name. no later search follows these aliases again
            for passed_name in passed_names {
                source_by_alias.insert(passed_name, source_binding);
            }
            // bind the alias if the name at its start is an import
            if let Some(import_id) = self.imports_by_binding.get(&source_binding).copied() {
                self.imports_by_binding.insert(*alias, import_id);
            }
        }

        // aliases share an import. a write through either name changes the same member
        for (binding, replaced_member) in unresolved_names.member_writes {
            if let Some(import_id) = self.imports_by_binding.get(&binding) {
                // keep every member that a file replaces
                self.replaced_members
                    .entry(*import_id)
                    .or_default()
                    .insert(replaced_member);
            }
        }
    }
}

/// Returns the module specifier that an import, an export or a loading call names.
fn to_module_specifier<'text>(node: Node<'_>, source_text: &'text str) -> Option<&'text str> {
    let specifier_node = match node.kind() {
        "import_statement" | "export_statement" | "import_require_clause" => node
            .child_by_field_name("source")
            .or_else(|| find_require_clause(node)?.child_by_field_name("source"))?,
        "call_expression" => {
            let function_node = node.child_by_field_name("function")?;
            let is_loader = function_node.kind() == "import" || to_text(function_node, source_text) == "require";
            if !is_loader {
                return None;
            }
            first_syntax_child(node.child_by_field_name("arguments")?)?
        }
        _ => return None,
    };
    to_fixed_text(specifier_node, source_text)
}

/// Finds the clause of `import name = require("module")`.
pub fn find_require_clause(node: Node<'_>) -> Option<Node<'_>> {
    let mut cursor = node.walk();
    node.named_children(&mut cursor)
        .find(|child_node| child_node.kind() == "import_require_clause")
}

/// Returns the text of a string or of a template that holds no value.
pub fn to_fixed_text<'text>(node: Node<'_>, source_text: &'text str) -> Option<&'text str> {
    if node.kind() != "template_string" {
        return to_string_value(node, source_text);
    }

    // return nothing for a template with a value inside. the template has no fixed text
    let mut cursor = node.walk();
    if node
        .named_children(&mut cursor)
        .any(|child_node| child_node.kind() == "template_substitution")
    {
        return None;
    }

    // leave out the backticks
    let quoted_text = to_text(node, source_text);
    quoted_text.get(1..quoted_text.len().checked_sub(1)?)
}

/// Returns the module that a direct `require("module")` loads, unless the file declares its own `require`.
fn to_required_specifier<'text>(
    value_node: Node<'_>,
    source_text: &'text str,
    script_scopes: &ScriptScopes<'_>,
) -> Option<&'text str> {
    if value_node.kind() != "call_expression" {
        return None;
    }

    // accept only the loader `require`. a `require` that the file declares is another function
    let function_node = value_node.child_by_field_name("function")?;
    let is_require = function_node.kind() == "identifier" && to_text(function_node, source_text) == "require";
    if !is_require || script_scopes.to_binding(function_node).is_some() {
        return None;
    }

    // read the specifier of a call with one plain string and no other argument
    let argument_nodes = list_syntax_children(value_node.child_by_field_name("arguments")?);
    match argument_nodes.as_slice() {
        [argument_node] => to_string_value(*argument_node, source_text),
        _ => None,
    }
}

/// Lists each export that a pattern takes from a module, with the node that names the export locally.
fn list_destructured_names<'tree, 'text>(
    pattern_node: Node<'tree>,
    source_text: &'text str,
) -> Vec<(&'text str, Node<'tree>)> {
    let mut cursor = pattern_node.walk();
    pattern_node
        .named_children(&mut cursor)
        .filter_map(|property_node| match property_node.kind() {
            "shorthand_property_identifier_pattern" => Some((to_text(property_node, source_text), property_node)),
            "pair_pattern" => {
                let key_node = property_node.child_by_field_name("key")?;
                let local_node = property_node.child_by_field_name("value")?;
                (key_node.kind() == "property_identifier" && local_node.kind() == "identifier")
                    .then(|| (to_text(key_node, source_text), local_node))
            }
            _ => None,
        })
        .collect()
}

/// Returns the member of a declared name that an assignment replaces.
fn to_member_write(
    assignment_node: Node<'_>,
    source_text: &str,
    script_scopes: &ScriptScopes<'_>,
) -> Option<(BindingId, ReplacedMember)> {
    let member_node = assignment_node.child_by_field_name("left")?;
    if !matches!(member_node.kind(), "member_expression" | "subscript_expression") {
        return None;
    }

    // only a write through a plain name can change an import
    let object_node = member_node
        .child_by_field_name("object")
        .filter(|object_node| object_node.kind() == "identifier")?;

    // name the replaced member. a computed member can be any member
    let replaced_member = member_node
        .child_by_field_name("property")
        .filter(|property_node| property_node.kind() == "property_identifier")
        .map_or(ReplacedMember::Any, |property_node| {
            ReplacedMember::Named(to_text(property_node, source_text).to_owned())
        });
    Some((script_scopes.to_binding(object_node)?, replaced_member))
}

/// Says whether an import statement or one of its names is for types alone.
pub fn has_type_keyword(node: Node<'_>) -> bool {
    let mut cursor = node.walk();
    node.children(&mut cursor)
        .any(|child_node| !child_node.is_named() && matches!(child_node.kind(), "type" | "typeof"))
}
