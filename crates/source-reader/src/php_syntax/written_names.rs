//! Resolves the names that a PHP file writes to full names, by the file's `namespace` and `use` statements.

use std::collections::HashMap;

use tree_sitter::Node;

use crate::php_syntax::fact_builder::MAXIMUM_NAME_BYTES;
use crate::syntax_tree::to_text;

/// Separates the parts of a PHP name.
pub const NAME_SEPARATOR: char = '\\';

/// Ends the name of a class of CakePHP that reads the rows of one table, such as `OrdersTable`.
pub const TABLE_CLASS_END: &str = "Table";

/// Limits the names that one namespace of a file imports. Each name of a group repeats the name before the group.
const MAXIMUM_IMPORTS: usize = 4096;

/// Says what a written name names. PHP keeps the three apart, so one name can stand for each.
#[derive(Clone, Copy, Debug, Eq, Hash, PartialEq)]
pub enum NameKind {
    /// Names a class, an interface, a trait or an enum.
    Class,
    /// Names a function.
    Function,
    /// Names a constant.
    Constant,
}

/// Holds a name with its namespace and with no separator before it.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct FullName {
    /// Holds the name.
    pub text: String,
    /// Marks a function or a constant that PHP looks for in the global namespace too.
    pub can_be_global: bool,
}

/// Holds one name that a `use` statement imports.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct WrittenImport {
    /// Holds the full name.
    pub full_name: String,
    /// Holds the name that the file's code writes.
    pub local_name: String,
    /// Says what the name names.
    pub name_kind: NameKind,
}

/// Holds what the names around the walk's position stand for.
#[derive(Debug, Default)]
pub struct WrittenNames {
    /// Names the namespace. The global namespace has no name.
    namespace_text: String,
    /// Finds an imported class or namespace by its local name in lower case.
    class_imports: HashMap<String, String>,
    /// Finds an imported function by its local name in lower case.
    function_imports: HashMap<String, String>,
    /// Finds an imported constant by its local name.
    constant_imports: HashMap<String, String>,
    /// Counts the imports of the namespace.
    import_count: usize,
}

impl WrittenNames {
    /// Enters a namespace. The imports before it end, because each namespace of a file has its own.
    pub fn enter_namespace(&mut self, namespace_text: &str) {
        *self = Self {
            namespace_text: to_plain_name(namespace_text),
            ..Self::default()
        };
    }

    /// Adds the names that a `use` statement imports and returns them.
    pub fn add_imports(&mut self, imports_node: Node<'_>, source_text: &str) -> Vec<WrittenImport> {
        let mut statement_kind = to_import_kind(imports_node);
        let mut group_name = String::new();
        let mut written_imports = Vec::new();
        let mut tree_cursor = imports_node.walk();
        for child_node in imports_node.named_children(&mut tree_cursor) {
            match child_node.kind() {
                // add the names of a group, which share the name before the group
                "namespace_name" => group_name = to_plain_name(to_text(child_node, source_text)),
                "namespace_use_group" => {
                    let mut group_cursor = child_node.walk();
                    for clause_node in child_node.named_children(&mut group_cursor) {
                        let import_kind = to_import_kind(clause_node).or(statement_kind);
                        written_imports.extend(self.add_import(&group_name, clause_node, import_kind, source_text));
                    }
                }
                // keep the word `function` or `const` for the whole list, because the grammar gives it to the first
                // name
                "namespace_use_clause" => {
                    statement_kind = statement_kind.or_else(|| to_import_kind(child_node));
                    written_imports.extend(self.add_import("", child_node, statement_kind, source_text));
                }
                _ => {}
            }
        }

        // return them in the order of the statement
        written_imports
    }

    /// Adds one imported name by its alias or its last part and returns it. A name past the limit is left out.
    fn add_import(
        &mut self,
        group_name: &str,
        clause_node: Node<'_>,
        import_kind: Option<NameKind>,
        source_text: &str,
    ) -> Option<WrittenImport> {
        let name_node = clause_node.named_child(0)?;
        if self.import_count == MAXIMUM_IMPORTS {
            return None;
        }
        self.import_count += 1;
        let imported_name = join_names(group_name, &to_plain_name(to_text(name_node, source_text)));

        // take the local name from the alias. `use App\Models\Order` brings in `Order`
        let local_name = clause_node.child_by_field_name("alias").map_or_else(
            || to_last_part(&imported_name),
            |alias_node| to_text(alias_node, source_text),
        );
        let name_kind = import_kind.unwrap_or(NameKind::Class);
        let written_import = WrittenImport {
            full_name: imported_name.clone(),
            local_name: local_name.to_owned(),
            name_kind,
        };

        // only a constant's name keeps its letter case
        match name_kind {
            NameKind::Class => self
                .class_imports
                .insert(local_name.to_ascii_lowercase(), imported_name),
            NameKind::Function => self
                .function_imports
                .insert(local_name.to_ascii_lowercase(), imported_name),
            NameKind::Constant => self.constant_imports.insert(local_name.to_owned(), imported_name),
        };
        Some(written_import)
    }

    /// Returns the full name of a name that the file declares in the namespace.
    pub fn to_declared_name(&self, declared_name: &str) -> String {
        join_names(&self.namespace_text, declared_name)
    }

    /// Returns the full name that a written name stands for.
    pub fn to_full_name(&self, written_name: &str, name_kind: NameKind) -> FullName {
        let to_known_name = |name_text: String| FullName {
            text: name_text,
            can_be_global: false,
        };

        // return a name that starts with a separator, because it is a full name already
        let written_name = strip_spaces(written_name);
        if let Some(full_name) = written_name.strip_prefix(NAME_SEPARATOR) {
            return to_known_name(full_name.to_owned());
        }

        // resolve the first part of a longer name. it is an import or a part of the namespace around the code
        if let Some((first_part, later_parts)) = written_name.split_once(NAME_SEPARATOR) {
            if first_part.eq_ignore_ascii_case("namespace") {
                return to_known_name(self.to_declared_name(later_parts));
            }
            return to_known_name(match self.class_imports.get(&first_part.to_ascii_lowercase()) {
                Some(imported_name) => join_names(imported_name, later_parts),
                None => self.to_declared_name(&written_name),
            });
        }

        // take an imported name
        let imported_name = match name_kind {
            NameKind::Class => self.class_imports.get(&written_name.to_ascii_lowercase()),
            NameKind::Function => self.function_imports.get(&written_name.to_ascii_lowercase()),
            NameKind::Constant => self.constant_imports.get(written_name.as_ref()),
        };
        if let Some(imported_name) = imported_name {
            return to_known_name(imported_name.clone());
        }

        // look for any other name in the namespace. a function and a constant can be global too, and a class cannot
        FullName {
            text: self.to_declared_name(&written_name),
            can_be_global: name_kind != NameKind::Class && !self.namespace_text.is_empty(),
        }
    }
}

/// Returns a name's last part, such as `Order` for `App\Models\Order`.
pub fn to_last_part(full_name: &str) -> &str {
    full_name.rsplit(NAME_SEPARATOR).next().unwrap_or(full_name)
}

/// Says whether the code writes one of some method names. PHP ignores the letter case of a method.
pub fn is_method_name(written_name: &str, method_names: &[&str]) -> bool {
    let mut method_names = method_names.iter();
    method_names.any(|method_name| written_name.eq_ignore_ascii_case(method_name))
}

/// Says whether a text of the code holds one of some words, in any letter case. The words are in lower case.
pub fn holds_any_word(written_text: &str, lower_words: &[impl AsRef<str>]) -> bool {
    lower_words.iter().any(|lower_word| {
        let word_bytes = lower_word.as_ref().as_bytes();
        let mut text_windows = written_text.as_bytes().windows(word_bytes.len());
        text_windows.any(|window_bytes| window_bytes.eq_ignore_ascii_case(word_bytes))
    })
}

/// Says whether a text of the code starts with a word, in any letter case.
pub fn starts_with_word(written_text: &str, first_word: &str) -> bool {
    let text_start = written_text.get(..first_word.len());
    text_start.is_some_and(|text_start| text_start.eq_ignore_ascii_case(first_word))
}

/// Says what an import or one of its names imports, or nothing if it has no `function` or `const` before it.
fn to_import_kind(import_node: Node<'_>) -> Option<NameKind> {
    match import_node.child_by_field_name("type")?.kind() {
        "function" => Some(NameKind::Function),
        _ => Some(NameKind::Constant),
    }
}

/// Joins a namespace and a name. The global namespace adds nothing.
fn join_names(namespace_text: &str, own_name: &str) -> String {
    if namespace_text.is_empty() {
        own_name.to_owned()
    } else {
        format!("{namespace_text}{NAME_SEPARATOR}{own_name}")
    }
}

/// Returns the name of a namespace or of an import with no spaces and no separator at its ends. Many other names repeat
/// it, so a name past the limit reads as an empty one.
fn to_plain_name(written_name: &str) -> String {
    if written_name.len() > MAXIMUM_NAME_BYTES {
        return String::new();
    }
    strip_spaces(written_name).trim_matches(NAME_SEPARATOR).to_owned()
}

/// Returns a name without the spaces that older PHP allows between its parts.
fn strip_spaces(written_name: &str) -> std::borrow::Cow<'_, str> {
    if written_name.contains(char::is_whitespace) {
        written_name.split_whitespace().collect::<String>().into()
    } else {
        written_name.into()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::language::SyntaxLanguage;
    use crate::syntax_tree::{PARSE_TIME_LIMIT, SyntaxWalk, WalkStep, parse_source, to_tree};

    /// Reads the `namespace` and `use` statements of a source's last namespace.
    fn read_names(source_text: &str) -> WrittenNames {
        let syntax_root = parse_source(source_text, SyntaxLanguage::Php, PARSE_TIME_LIMIT)
            .ok()
            .unwrap();

        // read the statements in the order of the source
        let mut written_names = WrittenNames::default();
        for walk_step in SyntaxWalk::new(to_tree(&syntax_root).root_node()) {
            let WalkStep::Enter(syntax_node) = walk_step else {
                continue;
            };

            // start a new namespace, which ends the imports before it
            match syntax_node.kind() {
                "namespace_definition" => {
                    let name_node = syntax_node.child_by_field_name("name");
                    written_names.enter_namespace(name_node.map_or("", |name_node| to_text(name_node, source_text)));
                }

                // read the imports. a test reads the names afterward and not this list
                "namespace_use_declaration" => {
                    written_names.add_imports(syntax_node, source_text);
                }
                _ => {}
            }
        }
        written_names
    }

    /// Resolves names of one kind. A name that can be global ends with a mark.
    fn resolve_names(written_names: &WrittenNames, name_kind: NameKind, source_names: &[&str]) -> Vec<String> {
        let to_marked_name = |full_name: FullName| {
            if full_name.can_be_global {
                format!("{} or global", full_name.text)
            } else {
                full_name.text
            }
        };

        // resolve the names in the order of the list
        let full_names = source_names
            .iter()
            .map(|source_name| written_names.to_full_name(source_name, name_kind));
        full_names.map(to_marked_name).collect()
    }

    /// Holds one import of every form.
    const EVERY_IMPORT: &str = r"<?php
namespace App\Http\Controllers;

use App\Services\{OrderService, Billing\InvoiceService as Invoices, function App\total, const RATE};
use function App\Support\money, App\Support\round_up as up;
use const App\Support\SIZE;
use \App\Shared as S, Closure;
use namespace\Local;
";

    #[test]
    fn resolves_class_names() {
        let written_names = read_names(EVERY_IMPORT);
        assert_eq!(
            resolve_names(
                &written_names,
                NameKind::Class,
                &[
                    "OrderService",
                    "invoices",
                    "Billing",
                    r"\Billing",
                    r"S\Logs",
                    r"s\Logs",
                    r"Reports\Daily",
                    r"namespace\Order",
                    r"NAMESPACE\Order",
                    "Closure",
                    "Order",
                ]
            ),
            [
                r"App\Services\OrderService",
                r"App\Services\Billing\InvoiceService",
                r"App\Http\Controllers\Billing",
                "Billing",
                r"App\Shared\Logs",
                r"App\Shared\Logs",
                r"App\Http\Controllers\Reports\Daily",
                r"App\Http\Controllers\Order",
                r"App\Http\Controllers\Order",
                "Closure",
                r"App\Http\Controllers\Order",
            ]
        );
    }

    #[test]
    fn resolves_function_and_constant_names() {
        let written_names = read_names(EVERY_IMPORT);
        assert_eq!(
            resolve_names(
                &written_names,
                NameKind::Function,
                &[
                    "money",
                    "UP",
                    "round_up",
                    "strlen",
                    r"\strlen",
                    r"S\log",
                    r"namespace\helper"
                ]
            ),
            [
                r"App\Support\money",
                r"App\Support\round_up",
                r"App\Http\Controllers\round_up or global",
                r"App\Http\Controllers\strlen or global",
                "strlen",
                r"App\Shared\log",
                r"App\Http\Controllers\helper",
            ]
        );

        // expect the letter case of a constant's name to count
        assert_eq!(
            resolve_names(&written_names, NameKind::Constant, &["SIZE", "size", "RATE"]),
            [
                r"App\Support\SIZE",
                r"App\Http\Controllers\size or global",
                r"App\Services\RATE",
            ]
        );
    }

    #[test]
    fn keeps_the_names_of_each_namespace_apart() {
        let source_text =
            "<?php\nnamespace App { use App\\Models\\Order; }\nnamespace { use App\\Reports\\Order as Report; }\n";
        let written_names = read_names(source_text);
        assert_eq!(
            resolve_names(&written_names, NameKind::Class, &["Order", "Report"]),
            ["Order", r"App\Reports\Order"]
        );
        assert_eq!(resolve_names(&written_names, NameKind::Function, &["money"]), ["money"]);
        assert_eq!(written_names.to_declared_name("Order"), "Order");
    }

    #[test]
    fn limits_the_imports_of_a_namespace() {
        let group_names: String = (0..5000).map(|name_index| format!("Order{name_index}, ")).collect();
        let import_text = format!("use App\\{{{group_names}}};");
        let written_names = read_names(&format!("<?php\nnamespace Shop;\n{import_text}"));
        assert_eq!(written_names.class_imports.len(), MAXIMUM_IMPORTS);

        // count the imports of the next namespace from zero
        let written_names = read_names(&format!(
            "<?php\nnamespace Shop;\n{import_text}\nnamespace Mail;\nuse App\\Order;"
        ));
        assert_eq!(
            resolve_names(&written_names, NameKind::Class, &["Order"]),
            [r"App\Order"]
        );
    }

    #[test]
    fn joins_a_name_that_older_code_writes_with_spaces() {
        let written_names = read_names("<?php\nnamespace App \\ Http;\nuse App \\ Models \\ Order;\n");
        assert_eq!(
            resolve_names(&written_names, NameKind::Class, &["Order", r"Reports \ Daily"]),
            [r"App\Models\Order", r"App\Http\Reports\Daily"]
        );
        assert_eq!(to_last_part(r"App\Models\Order"), "Order");
    }

    #[test]
    fn finds_a_word_in_any_letter_case() {
        let query_words = ["query", "getone"];
        for written_name in ["query", "dbQuery", "GetOne", "SQL_QUERY"] {
            assert!(holds_any_word(written_name, &query_words), "{written_name}");
        }
        for written_name in ["", "quer", "getOther"] {
            assert!(!holds_any_word(written_name, &query_words), "{written_name}");
        }

        // check the start of a name. the length of `fetch` ends inside the two bytes of `é`
        assert!(starts_with_word("fetchAssoc", "fetch"));
        assert!(!starts_with_word("prefetch", "fetch"));
        assert!(!starts_with_word("fetcé", "fetch"));
    }
}
