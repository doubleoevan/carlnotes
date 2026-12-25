//! Evaluate only bounded literal paths, substitutions and local path functions.
use super::{MAXIMUM_TARGET_DEPTH, MAXIMUM_VALUE_BYTES, SettingsReader, TargetText};
use crate::repository_path::join_path;
use crate::syntax_tree::{
    MAXIMUM_LINKS, first_syntax_child, list_syntax_children, to_string_value, to_syntax_child, to_text,
    unwrap_parentheses,
};
use std::collections::HashMap;
use tree_sitter::Node;

impl<'tree, 'text> SettingsReader<'tree, 'text> {
    /// Returns what a target stands for, or nothing if the file does not write it out.
    pub(super) fn to_target(
        &self,
        node: Node<'tree>,
        arguments: &HashMap<&str, TargetText>,
        depth: usize,
    ) -> Option<TargetText> {
        if depth == MAXIMUM_TARGET_DEPTH || self.remaining_bytes.get() == 0 {
            return None;
        }
        // Charge even an empty substitution so wide fan-out cannot bypass the depth bound.
        self.remaining_bytes.set(self.remaining_bytes.get() - 1);
        let result = self.read_target(node, arguments, depth)?;
        let bytes = match &result {
            TargetText::Written(text) | TargetText::Path(text) => text.len(),
        };
        let remaining = self.remaining_bytes.get();
        self.remaining_bytes.set(remaining.saturating_sub(bytes));
        (bytes <= remaining && bytes <= MAXIMUM_VALUE_BYTES).then_some(result)
    }

    /// Read one already budgeted expression and bound each nested expansion separately.
    fn read_target(
        &self,
        node: Node<'tree>,
        arguments: &HashMap<&str, TargetText>,
        depth: usize,
    ) -> Option<TargetText> {
        let node = unwrap_parentheses(node);
        let text = to_text(node, self.source_text);

        match node.kind() {
            "string" => Some(TargetText::Written(to_string_value(node, self.source_text)?.to_owned())),
            "template_string" => self.join_template(node, arguments, depth),
            "as_expression" | "satisfies_expression" | "non_null_expression" => {
                self.to_target(first_syntax_child(node)?, arguments, depth + 1)
            }

            "identifier" if text == "__dirname" => Some(TargetText::Path(self.settings_folder.to_owned())),
            "identifier" => match arguments.get(text) {
                Some(argument) => Some(argument.clone()),
                None => {
                    let declaration_node = self.declarations.get(text)?;

                    self.to_target(
                        declaration_node.child_by_field_name("value")?,
                        &HashMap::new(),
                        depth + 1,
                    )
                }
            },

            "member_expression" if text == "import.meta.dirname" => {
                Some(TargetText::Path(self.settings_folder.to_owned()))
            }
            // `new URL("./src", import.meta.url)` starts at the file's folder, with `.pathname` or without
            "member_expression" => self.to_target(node.child_by_field_name("object")?, arguments, depth + 1),
            "new_expression" if to_text(node.child_by_field_name("constructor")?, self.source_text) == "URL" => {
                let arguments_node = node.child_by_field_name("arguments")?;
                let base_node = to_syntax_child(arguments_node, 1)?;
                if to_text(base_node, self.source_text) != "import.meta.url" {
                    return None;
                }

                match self.to_target(to_syntax_child(arguments_node, 0)?, arguments, depth + 1)? {
                    TargetText::Written(text) => join_path(self.settings_folder, &text).map(TargetText::Path),
                    TargetText::Path(_) => None,
                }
            }
            "call_expression" => self.call_function(node, arguments, depth),
            // `root + "src"`
            "binary_expression" => {
                let left_target = self.to_target(node.child_by_field_name("left")?, arguments, depth + 1)?;
                let right_target = self.to_target(node.child_by_field_name("right")?, arguments, depth + 1)?;
                match (left_target, right_target) {
                    (TargetText::Path(path), TargetText::Written(text)) => {
                        join_path(&path, &text).map(TargetText::Path)
                    }

                    (TargetText::Written(left), TargetText::Written(right)) => Some(TargetText::Written(left + &right)),
                    _ => None,
                }
            }
            _ => None,
        }
    }

    /// Returns what a call gives, if the call joins paths or goes to a function of the same file.
    fn call_function(
        &self,
        call_node: Node<'tree>,
        arguments: &HashMap<&str, TargetText>,
        depth: usize,
    ) -> Option<TargetText> {
        let function_node = call_node.child_by_field_name("function")?;

        let function_text = to_text(function_node, self.source_text);
        if function_text == "process.cwd" {
            return Some(TargetText::Path(self.package_folder.to_owned()));
        }

        // Reject wide calls before collecting arguments or rebuilding their prefixes.
        let arguments_node = call_node.child_by_field_name("arguments")?;
        if arguments_node.named_child_count() > MAXIMUM_LINKS {
            return None;
        }
        let given_arguments = list_syntax_children(arguments_node)
            .into_iter()
            .map(|argument_node| {
                let is_spread = argument_node.kind() == "spread_element";

                let value_node = if is_spread {
                    first_syntax_child(argument_node)?
                } else {
                    argument_node
                };
                self.to_target(value_node, arguments, depth + 1)
            })
            .collect::<Option<Vec<_>>>()?;

        // a function of the file wins over a function of the same name from `path`
        if let Some(declaration_node) = self.declarations.get(function_text)
            && let Some(target_text) = self.call_own_function(*declaration_node, &given_arguments, depth)
        {
            return Some(target_text);
        }

        match function_text.rsplit('.').next()? {
            "resolve" | "join" => self.join_arguments(&given_arguments),
            "fileURLToPath" | "normalizePath" | "normalize" => given_arguments.into_iter().next(),
            _ => None,
        }
    }

    /// Returns what a function of the file gives for some arguments.
    fn call_own_function(
        &self,
        declaration_node: Node<'tree>,
        given_arguments: &[TargetText],
        depth: usize,
    ) -> Option<TargetText> {
        let function_node = declaration_node
            .child_by_field_name("value")
            .unwrap_or(declaration_node);
        let body_node = function_node.child_by_field_name("body")?;

        // give each parameter its argument. a rest parameter takes the joined arguments
        let parameter_nodes = match function_node.child_by_field_name("parameters") {
            Some(parameters_node) => list_syntax_children(parameters_node),
            None => vec![function_node.child_by_field_name("parameter")?],
        };
        let mut own_arguments = HashMap::new();
        for (index, parameter_node) in parameter_nodes.into_iter().enumerate() {
            let pattern_node = parameter_node.child_by_field_name("pattern").unwrap_or(parameter_node);

            let is_rest = pattern_node.kind() == "rest_pattern";
            let name_node = if is_rest {
                first_syntax_child(pattern_node)?
            } else {
                pattern_node
            };

            let argument = if is_rest {
                let texts = given_arguments.get(index..)?.iter().map(|argument| match argument {
                    TargetText::Written(text) => Some(text.as_str()),
                    TargetText::Path(_) => None,
                });

                TargetText::Written(texts.collect::<Option<Vec<_>>>()?.join("/"))
            } else {
                given_arguments.get(index).cloned()?
            };
            own_arguments.insert(to_text(name_node, self.source_text), argument);
        }

        // read what the function returns
        let result_node = if body_node.kind() == "statement_block" {
            let return_node = list_syntax_children(body_node)
                .into_iter()
                .find(|statement_node| statement_node.kind() == "return_statement")?;
            first_syntax_child(return_node)?
        } else {
            body_node
        };

        self.to_target(result_node, &own_arguments, depth + 1)
    }

    /// Joins the arguments of `path.resolve` or `path.join`. Without a folder in front they start at the package.
    fn join_arguments(&self, given_arguments: &[TargetText]) -> Option<TargetText> {
        let mut joined_path = self.package_folder.to_owned();

        for argument in given_arguments {
            joined_path = match argument {
                TargetText::Path(path) => path.clone(),
                TargetText::Written(text) => {
                    // Charge the path prefix each time a join copies it, including separators.
                    let bytes = joined_path.len() + text.len() + 1;
                    if bytes > MAXIMUM_VALUE_BYTES {
                        return None;
                    }
                    // Stop before allocating a path beyond the settings file's allowance.
                    self.remaining_bytes.set(self.remaining_bytes.get().checked_sub(bytes)?);
                    join_path(&joined_path, text)?
                }
            };
        }
        Some(TargetText::Path(joined_path))
    }

    /// Joins the parts of a template text.
    fn join_template(
        &self,
        template_node: Node<'tree>,
        arguments: &HashMap<&str, TargetText>,
        depth: usize,
    ) -> Option<TargetText> {
        let mut folder_path = None;

        let mut written_text = String::new();
        for part_node in list_syntax_children(template_node) {
            if written_text.len() > MAXIMUM_VALUE_BYTES {
                return None;
            }
            if part_node.kind() != "template_substitution" {
                // Keep literal text in source order.
                written_text.push_str(to_text(part_node, self.source_text));
                continue;
            }
            match self.to_target(first_syntax_child(part_node)?, arguments, depth + 1)? {
                TargetText::Written(text) => written_text.push_str(&text),
                // a folder can only stand in front
                TargetText::Path(path) if folder_path.is_none() && written_text.is_empty() => folder_path = Some(path),
                TargetText::Path(_) => return None,
            }
        }

        match folder_path {
            Some(folder_path) => join_path(&folder_path, &written_text).map(TargetText::Path),
            None => Some(TargetText::Written(written_text)),
        }
    }
}
