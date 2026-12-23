//! Binds the names that `use` declarations, parameters, patterns and `let` statements bring into scope.

use tree_sitter::Node;

use super::Reader;
use super::file_links::ItemPath;
use super::names::{Binding, BindingKind, ValueOrigin, is_module_like};
use super::path_resolution::{PathPosition, PathResolution, ResolvedPath, to_segments};
use crate::syntax_tree::{list_syntax_children, to_line, to_text};

/// Limits the nodes of one pattern. A longer pattern binds only some of its names.
const MAXIMUM_PATTERN_NODES: usize = 512;

/// Holds one name or one glob that a `use` declaration brings in.
struct UseImport<'text> {
    /// Lists the path's segments.
    path_segments: Vec<&'text str>,
    /// Marks a path that starts with `::`.
    has_leading_colons: bool,
    /// Holds the name after `as`.
    alias: Option<&'text str>,
    /// Marks `path::*`.
    is_glob: bool,
    /// Holds the declaration's line.
    line: usize,
    /// Marks a `pub use`, which exports the name again.
    is_public: bool,
    /// Marks test code that the inspection kind does not read.
    is_skipped_test: bool,
}

impl<'file> Reader<'file> {
    /// Binds the `use` declarations of one container. A `use` that starts with a name of a later `use` waits.
    pub(super) fn bind_uses(&mut self, use_nodes: &[(Node<'_>, bool)]) {
        let source_text = self.source_text;
        let mut waiting_imports = Vec::new();

        // bind each name whose path already names something
        for (use_node, is_skipped_test) in use_nodes {
            for use_import in list_use_imports(*use_node, source_text, *is_skipped_test) {
                if !self.bind_use(&use_import, false) {
                    waiting_imports.push(use_import);
                }
            }
        }

        // bind the names that waited for another `use` of the container
        for use_import in &waiting_imports {
            self.bind_use(use_import, true);
        }
    }

    /// Binds one name or one glob. Returns false if the path names nothing yet and can still wait.
    fn bind_use(&mut self, use_import: &UseImport<'file>, is_last_try: bool) -> bool {
        let resolved_path = self.resolve_path(
            &use_import.path_segments,
            use_import.has_leading_colons,
            PathPosition::Import,
        );
        if resolved_path.resolution == PathResolution::Unknown && !is_last_try {
            return false;
        }

        // list the import, unless test code that the inspection kind does not read declares it
        self.skipped_test_depth += usize::from(use_import.is_skipped_test);
        self.note_use(
            &resolved_path,
            &use_import.path_segments,
            use_import.line,
            PathPosition::Import,
        );

        // bind the names that the import brings in
        if use_import.is_glob {
            self.bind_glob(&resolved_path);
        } else {
            self.bind_use_name(use_import, &resolved_path);
        }
        self.skipped_test_depth -= usize::from(use_import.is_skipped_test);
        true
    }

    /// Binds the name of a `use` to what its path names. `_` binds none.
    fn bind_use_name(&mut self, use_import: &UseImport<'file>, resolved_path: &ResolvedPath) {
        // take the new name after `as`, or the path's last name
        let last_segment = use_import.path_segments.last().copied();
        let Some(bound_name) = use_import
            .alias
            .or(last_segment)
            .filter(|imported_name| *imported_name != "_")
        else {
            return;
        };

        // a path of another file can go on from an exported name and, through a glob import, from any module
        let item_path = to_item_path(resolved_path).filter(|_| use_import.is_public || is_module_like(bound_name));
        if let Some(item_path) = item_path {
            self.link_name(bound_name, item_path);
        }

        // bind the name in this file
        let import_binding = Self::to_use_binding(resolved_path);
        self.scoped_names.bind_name(bound_name, import_binding);
    }

    /// Brings in every name of a glob's module: a module of another file, this file's parent module or a crate.
    fn bind_glob(&mut self, resolved_path: &ResolvedPath) {
        if let PathResolution::Crate { .. } = &resolved_path.resolution {
            self.scoped_names.add_glob_crate(resolved_path.qualified_path.clone());
        }
        let Some(glob_module) = to_item_path(resolved_path) else {
            return;
        };

        // `use super::*` in an inline module brings in the names of the module around it
        if *glob_module.file_path == *self.file_path {
            self.show_parent_names();
        } else if !self.visible_glob_modules().contains(&glob_module) {
            self.link_glob(&glob_module);
            self.scoped_names.add_glob_module(glob_module);
        }
    }

    /// Returns what a name stands for once a `use` binds it to a path.
    pub(super) fn to_use_binding(resolved_path: &ResolvedPath) -> Binding {
        let (binding_kind, package_name) = match &resolved_path.resolution {
            PathResolution::Module(module) => (BindingKind::Module(module.clone()), None),
            PathResolution::Item(item_path) => (BindingKind::Item(item_path.clone()), None),
            PathResolution::Crate { package_name } => (BindingKind::Crate, package_name.clone()),
            // a path of a shipped crate and a path that nothing declares keep their written names for the checks
            PathResolution::Unlisted | PathResolution::Unknown if !resolved_path.qualified_path.is_empty() => {
                (BindingKind::Crate, None)
            }
            PathResolution::Unlisted | PathResolution::Unknown => (BindingKind::LocalItem, None),
        };
        Binding {
            binding_kind,
            package_name,
            qualified_path: resolved_path.qualified_path.clone(),
            ..Binding::default()
        }
    }

    /// Binds the parameters of a function or a closure. A type says where a parameter's value comes from.
    pub(super) fn bind_parameters(&mut self, parameters_node: Node<'_>, passed_origin: Option<&ValueOrigin>) {
        let mut cursor = parameters_node.walk();
        for parameter_node in parameters_node.named_children(&mut cursor) {
            match parameter_node.kind() {
                "parameter" => {
                    // a typed parameter holds a value of its type
                    let type_node = parameter_node.child_by_field_name("type");
                    let type_origin = type_node.and_then(|type_node| self.to_type_origin(type_node));
                    if let Some(pattern_node) = parameter_node.child_by_field_name("pattern") {
                        self.bind_value(pattern_node, Binding::from_origin(type_origin));
                    }
                }
                // an untyped closure parameter holds the value that the call around the closure passes
                "identifier" => self.bind_value(parameter_node, Binding::from_origin(passed_origin.cloned())),
                "self_parameter" | "variadic_parameter" | "line_comment" | "block_comment" => {}
                _ => self.bind_pattern(parameter_node),
            }
        }
    }

    /// Binds a `let` once its value is read, with what the value and the type say.
    pub(super) fn bind_let(&mut self, node: Node<'_>) {
        let Some(pattern_node) = node.child_by_field_name("pattern") else {
            return;
        };
        let mut value_binding = self.describe_declared_value(node);

        // later code changes a `let mut` value
        let mut cursor = node.walk();
        let mut child_nodes = node.children(&mut cursor);
        if child_nodes.any(|child_node| child_node.kind() == "mutable_specifier") {
            value_binding.forget_first_value();
        }
        self.bind_value(pattern_node, value_binding);
    }

    /// Says what the value and the written type of a `let`, a constant or a static say about the name.
    pub(super) fn describe_declared_value(&self, declaration_node: Node<'_>) -> Binding {
        let value_node = declaration_node.child_by_field_name("value");
        let mut value_binding = value_node
            .map(|value_node| self.describe_value(value_node))
            .unwrap_or_default();

        // a written type says where the value comes from
        let type_node = declaration_node.child_by_field_name("type");
        if let Some(type_origin) = type_node.and_then(|type_node| self.to_type_origin(type_node)) {
            value_binding.set_origin(type_origin);
        }
        value_binding
    }

    /// Binds one name to a value. A pattern that takes a value apart binds each of its names as a local value.
    fn bind_value(&mut self, pattern_node: Node<'_>, value_binding: Binding) {
        // a `mut` or a `ref` pattern holds its name last
        let mut cursor = pattern_node.walk();
        let name_node = match pattern_node.kind() {
            "mut_pattern" | "ref_pattern" => pattern_node.named_children(&mut cursor).last(),
            _ => Some(pattern_node),
        };
        match name_node.filter(|name_node| name_node.kind() == "identifier") {
            Some(name_node) => {
                let bound_name = to_text(name_node, self.source_text);
                self.scoped_names.bind_name(bound_name, value_binding);
            }
            None => self.bind_pattern(pattern_node),
        }
    }

    /// Binds the names in the pattern of a match arm, an `if let` or a `while let`.
    pub(super) fn bind_pattern_of(&mut self, node: Node<'_>) {
        if let Some(pattern_node) = node.child_by_field_name("pattern") {
            self.bind_pattern(pattern_node);
        }
    }

    /// Binds each name that a pattern introduces as a value that nothing is known about.
    pub(super) fn bind_pattern(&mut self, pattern_node: Node<'_>) {
        for pattern_name in list_pattern_names(pattern_node, self.source_text) {
            self.scoped_names.bind_name(pattern_name, Binding::default());
        }
    }
}

impl Binding {
    /// Returns a value that comes from an origin, if one is known.
    fn from_origin(value_origin: Option<ValueOrigin>) -> Self {
        let mut value_binding = Self::default();
        value_binding.set_origin(value_origin.unwrap_or_default());
        value_binding
    }

    /// Says where the value comes from.
    pub(super) fn set_origin(&mut self, value_origin: ValueOrigin) {
        self.qualified_path = value_origin.qualified_path;
        self.package_name = value_origin.package_name;
    }
}

/// Returns the selected file that a path leads to and the path inside the file. A module's path ends at its file.
fn to_item_path(resolved_path: &ResolvedPath) -> Option<ItemPath> {
    match &resolved_path.resolution {
        PathResolution::Module(module) => module
            .file_path
            .as_deref()
            .map(|file_path| ItemPath::new(file_path, "")),
        PathResolution::Item(item_path) => Some(item_path.clone()),
        PathResolution::Crate { .. } | PathResolution::Unlisted | PathResolution::Unknown => None,
    }
}

/// Lists each name that a pattern introduces. A type, a variant and a constant introduce none.
pub(super) fn list_pattern_names<'text>(pattern_node: Node<'_>, source_text: &'text str) -> Vec<&'text str> {
    let mut pattern_names = Vec::new();
    let mut unread_nodes = vec![pattern_node];
    let mut node_count = 0;

    // read the nodes of the pattern up to a limit
    while let Some(node) = unread_nodes.pop() {
        node_count += 1;
        if node_count > MAXIMUM_PATTERN_NODES {
            break;
        }

        // take a lower case name. an upper case name is a type, a variant or a constant
        match node.kind() {
            "identifier" | "shorthand_field_identifier" => {
                let pattern_name = to_text(node, source_text);
                if is_module_like(pattern_name) {
                    pattern_names.push(pattern_name);
                }
            }
            // read the names inside a pattern, never its type, its guard or a path
            "match_pattern"
            | "tuple_struct_pattern"
            | "struct_pattern"
            | "field_pattern"
            | "captured_pattern"
            | "tuple_pattern"
            | "slice_pattern"
            | "reference_pattern"
            | "ref_pattern"
            | "mut_pattern"
            | "or_pattern"
            | "parenthesized_pattern"
            | "remaining_field_pattern" => {
                let skipped_nodes = [node.child_by_field_name("type"), node.child_by_field_name("condition")];

                // leave the name of a field out. the pattern after the name binds the field's value
                let mut cursor = node.walk();
                for child_node in node.named_children(&mut cursor) {
                    let is_field_name = node.kind() == "field_pattern" && child_node.kind() == "field_identifier";
                    if !is_field_name && !skipped_nodes.contains(&Some(child_node)) {
                        unread_nodes.push(child_node);
                    }
                }
            }
            // any other node introduces no name
            _ => {}
        }
    }
    pattern_names
}

/// Lists the names and the globs of one `use` declaration, with each nested list joined to its path.
fn list_use_imports<'text>(
    use_node: Node<'_>,
    source_text: &'text str,
    is_skipped_test: bool,
) -> Vec<UseImport<'text>> {
    let mut use_imports = Vec::new();
    let Some(argument_node) = use_node.child_by_field_name("argument") else {
        return use_imports;
    };

    // read what the whole declaration says: whether it exports its names again and where it is
    let mut cursor = use_node.walk();
    let is_public = use_node
        .children(&mut cursor)
        .any(|child_node| child_node.kind() == "visibility_modifier");
    let line = to_line(use_node);

    // read each nested list with the path before it
    let mut unread_nodes = vec![(argument_node, Vec::new(), false)];
    while let Some((node, path_prefix, has_leading_colons)) = unread_nodes.pop() {
        // add a name or a glob with the path that leads to it
        let mut add_import = |path_node: Option<Node<'_>>, alias: Option<&'text str>, is_glob: bool| {
            if let Some((path_segments, has_leading_colons)) =
                join_use_path(&path_prefix, has_leading_colons, path_node, source_text)
            {
                use_imports.push(UseImport {
                    path_segments,
                    has_leading_colons,
                    alias,
                    is_glob,
                    line,
                    is_public,
                    is_skipped_test,
                });
            }
        };

        // read a list's items later, a renamed name, a glob or a plain name now
        match node.kind() {
            "scoped_use_list" | "use_list" => {
                let path_node = node.child_by_field_name("path");
                let Some((list_prefix, has_leading_colons)) =
                    join_use_path(&path_prefix, has_leading_colons, path_node, source_text)
                else {
                    continue;
                };

                // give each item of the list the path before the list
                let list_node = node.child_by_field_name("list").unwrap_or(node);
                for item_node in list_syntax_children(list_node) {
                    unread_nodes.push((item_node, list_prefix.clone(), has_leading_colons));
                }
            }
            // bind a renamed name under the name after `as`
            "use_as_clause" => {
                let alias_node = node.child_by_field_name("alias");
                let alias = alias_node.map(|alias_node| to_text(alias_node, source_text));
                add_import(node.child_by_field_name("path"), alias, false);
            }
            "use_wildcard" => add_import(node.named_child(0), None, true),
            _ => add_import(Some(node), None, false),
        }
    }
    use_imports
}

/// Joins the path before a nested list to a path inside the list. `self` in a list names the path before it.
fn join_use_path<'text>(
    path_prefix: &[&'text str],
    has_leading_colons: bool,
    path_node: Option<Node<'_>>,
    source_text: &'text str,
) -> Option<(Vec<&'text str>, bool)> {
    let mut joined_segments = path_prefix.to_vec();
    let mut starts_with_colons = has_leading_colons;

    // only the first path of a declaration can start with `::`
    if let Some(path_node) = path_node {
        let (path_segments, path_has_leading_colons) = to_segments(path_node, source_text)?;
        starts_with_colons |= path_prefix.is_empty() && path_has_leading_colons;
        joined_segments.extend(path_segments);
    }

    // `self` at the end of a list's item names the path before the list
    if joined_segments.len() > 1 && joined_segments.last() == Some(&"self") {
        joined_segments.pop();
    }
    Some((joined_segments, starts_with_colons))
}
