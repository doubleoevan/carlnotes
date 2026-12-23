//! Follows a value back to where it comes from: the crate path of the constructor, the name, the field,
//! the macro or the written type that gives the value.

use tree_sitter::Node;

use super::Reader;
use super::expressions::{to_called_node, to_method_chain};
use super::names::{ValueOrigin, to_origin_path};
use super::path_resolution::{PathPosition, PathResolution, to_segments};
use crate::syntax_tree::{MAXIMUM_LINKS, to_text};

/// Lists the types that hold one value of the type that they are given.
const WRAPPER_TYPES: [&str; 18] = [
    "Arc",
    "Rc",
    "Box",
    "Mutex",
    "RwLock",
    "RefCell",
    "Cell",
    "Option",
    "Result",
    "Data",
    "State",
    "Extension",
    "Lazy",
    "LazyLock",
    "LazyCell",
    "OnceCell",
    "OnceLock",
    "Pin",
];

impl Reader<'_> {
    /// Says where the value of an expression comes from: the first value of its chain.
    pub(super) fn to_value_origin(&self, node: Node<'_>) -> Option<ValueOrigin> {
        self.to_first_value_origin(to_method_chain(node, self.source_text).first_value_node)
    }

    /// Says where the first value of a chain comes from.
    pub(super) fn to_first_value_origin(&self, first_value_node: Node<'_>) -> Option<ValueOrigin> {
        match first_value_node.kind() {
            // a constructor's value comes from its type, `reqwest::Client` for `reqwest::Client::new()`
            "call_expression" => {
                let called_origin = self.to_path_origin(to_called_node(first_value_node)?)?;
                Some(ValueOrigin {
                    qualified_path: to_origin_path(&called_origin.qualified_path).to_owned(),
                    package_name: called_origin.package_name,
                })
            }
            "identifier" => {
                let name_binding = self.lookup_name(to_text(first_value_node, self.source_text))?;
                (!name_binding.qualified_path.is_empty()).then(|| ValueOrigin {
                    qualified_path: name_binding.qualified_path.clone(),
                    package_name: name_binding.package_name.clone(),
                })
            }
            "scoped_identifier" => self.to_path_origin(first_value_node),
            "struct_expression" => self.to_path_origin(first_value_node.child_by_field_name("name")?),
            // a field's value comes from the type that a struct of this file declares for the field
            "field_expression" => {
                let field_node = first_value_node.child_by_field_name("field")?;
                self.origins_by_field_name
                    .get(to_text(field_node, self.source_text))
                    .cloned()
                    .flatten()
            }
            // a macro's value comes from the macro, named with its `!`
            "macro_invocation" => {
                let mut macro_origin = self.to_path_origin(first_value_node.child_by_field_name("macro")?)?;
                macro_origin.qualified_path.push('!');
                Some(macro_origin)
            }
            _ => None,
        }
    }

    /// Says which crate path a written path stands for. A path into this repository has none.
    fn to_path_origin(&self, path_node: Node<'_>) -> Option<ValueOrigin> {
        let (path_segments, has_leading_colons) = to_segments(path_node, self.source_text)?;
        let resolved_path = self.resolve_path(&path_segments, has_leading_colons, PathPosition::Path);
        let package_name = match resolved_path.resolution {
            PathResolution::Crate { package_name } => package_name,
            _ => None,
        };
        (!resolved_path.qualified_path.is_empty()).then_some(ValueOrigin {
            qualified_path: resolved_path.qualified_path,
            package_name,
        })
    }

    /// Says where a value of a written type comes from. A wrapper such as `Arc` holds its first type argument.
    pub(super) fn to_type_origin(&self, type_node: Node<'_>) -> Option<ValueOrigin> {
        let mut current_node = type_node;
        for _ in 0..MAXIMUM_LINKS {
            match current_node.kind() {
                "reference_type" | "pointer_type" => current_node = current_node.child_by_field_name("type")?,
                "dynamic_type" | "abstract_type" => current_node = current_node.child_by_field_name("trait")?,
                "type_identifier" | "scoped_type_identifier" => return self.to_path_origin(current_node),
                "generic_type" => {
                    let base_node = current_node.child_by_field_name("type")?;
                    let base_text = to_text(base_node, self.source_text);
                    let base_name = base_text.rsplit("::").next().unwrap_or(base_text);
                    if !WRAPPER_TYPES.contains(&base_name) {
                        return self.to_path_origin(base_node);
                    }
                    // read the first type argument that is no lifetime
                    let arguments_node = current_node.child_by_field_name("type_arguments")?;
                    let mut cursor = arguments_node.walk();
                    current_node = arguments_node
                        .named_children(&mut cursor)
                        .find(|argument_node| argument_node.kind() != "lifetime")?;
                }
                _ => return None,
            }
        }
        None
    }
}
