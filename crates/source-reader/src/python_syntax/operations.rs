//! Evaluate Python operations against the receiver, arguments and enclosing scope.

use super::expressions::{outer_call, qualified_name};
use super::{Binding, Reader};
use crate::read_request::InspectionKind;
use crate::read_result::SourceCandidate;
use crate::rules::{RuleError, list_rule_files};
use crate::syntax_tree::{list_syntax_children, to_line, to_text};
use serde::Deserialize;
use tree_sitter::Node;

/// A Python operation rule shares the existing check and subject names.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Rule {
    /// Identify the existing check.
    check_name: String,
    /// Group the check under its Inspection subject.
    subject: String,
    /// Restrict matches to operation names in the syntax tree.
    operations: Vec<String>,
}

/// Compile operation rules only for the selected kind.
pub struct PythonChecks(Vec<Rule>);

impl PythonChecks {
    /// Read the versioned rule set.
    pub fn load(kind: InspectionKind) -> Result<Self, RuleError> {
        let folder = match kind {
            InspectionKind::Performance => "performance/python",
            InspectionKind::Security => "security/python",
            _ => return Ok(Self(Vec::new())),
        };
        // Read the operation list for this kind.
        let rules = list_rule_files(folder)
            .next()
            .map(|file| file.parse())
            .transpose()?
            .unwrap_or_default();
        Ok(Self(rules))
    }
}

/// Treat interpolation as a changing value.
pub(super) fn is_literal(node: Node<'_>, source: &str) -> bool {
    let is_static_string = |part: Node<'_>| {
        let text = to_text(part, source);
        part.kind() == "string" && !text.starts_with(['f', 'F']) && !text.contains('{')
    };
    // Check adjacent fragments independently so an interpolated string cannot hide behind a constant.
    match node.kind() {
        "string" => is_static_string(node),
        "concatenated_string" => list_syntax_children(node).into_iter().all(is_static_string),
        "integer" | "float" | "true" | "false" | "none" => true,
        _ => false,
    }
}

/// Get a short surrounding expression, never a whole file for each match.
fn context<'source>(node: Node<'_>, source: &'source str) -> &'source str {
    let mut current = node;
    for _ in 0..10 {
        let Some(parent) = current.parent() else {
            break;
        };
        if matches!(
            parent.kind(),
            "block" | "module" | "for_statement" | "while_statement" | "function_definition"
        ) || parent.end_byte() - parent.start_byte() > 4096
        {
            break;
        }
        current = parent;
    }
    to_text(current, source)
}

impl Reader<'_> {
    /// Reject constant arguments and parameterized SQL before reporting an operation.
    fn has_changing_argument(&self, node: Node<'_>, operation: &str) -> bool {
        let Some(arguments) = node.child_by_field_name("arguments") else {
            return false;
        };
        // Select the URL argument after an explicit HTTP method.
        let index = u32::from(operation == "request");
        let Some(first) = arguments.named_child(index) else {
            return false;
        };
        // Unwrap keyword arguments before checking literal values.
        let value = first.child_by_field_name("value").unwrap_or(first);
        let text = to_text(value, self.source);
        if is_literal(value, self.source) || self.binding(text).is_some_and(|value| value.is_constant) {
            return false;
        }
        // A query object or literal text with bound parameters is not interpolated SQL.
        if matches!(operation, "execute" | "executemany" | "raw" | "text")
            && (text.starts_with("select(")
                || text.starts_with("text(")
                || text.starts_with("insert(")
                || text.starts_with("update("))
        {
            return false;
        }
        // Ignore escaped HTML values.
        !text.starts_with("escape(") && !text.starts_with("html.escape(")
    }

    /// Match only the relevant operations on resolved or recognizable receivers.
    pub(super) fn operation(&mut self, node: Node<'_>, callee: &str, binding: Option<Binding>) {
        if self.checks.0.is_empty() || node.end_byte() - node.start_byte() > 8192 {
            return;
        }
        // Resolve the API through its imported binding.
        let line = to_line(node);
        let resolved = binding.as_ref().map_or(callee, |value| &value.qualified);
        let operation = resolved.rsplit('.').next().unwrap_or(resolved);
        let package = resolved.split('.').next().unwrap_or("");
        let external = binding.as_ref().is_some_and(|value| value.target.is_none());
        let http = external && matches!(package, "requests" | "httpx" | "urllib" | "urllib3" | "aiohttp");
        // Separate database operations from unrelated calls named get or all.
        let expression = context(node, self.source);
        let lazy = node.kind() == "identifier"
            && self
                .binding(to_text(node, self.source))
                .is_some_and(|value| value.is_queryset);
        // Identify the receiver without reading argument text.
        let path = qualified_name(node, self.source).unwrap_or_default();
        let orm =
            lazy || path.split('.').any(|part| {
                matches!(
                    part,
                    "objects" | "session" | "cursor" | "query" | "scalars" | "awaitable_attrs" | "result"
                )
            }) || matches!(package, "sqlalchemy" | "django");
        // Keep row limits separate from relationship loading.
        let is_bounded = self.is_bounded(outer_call(node));
        let is_preloaded = operation == "awaitable_attrs" && self.preloaded(node);
        let async_scope = self.scope().is_async_scope;
        let body = to_text(node, self.source);
        // Match named operations before examining the arguments.
        for rule in &self.checks.0 {
            if !rule.operations.iter().any(|name| name == operation)
                && !(operation == "awaitable_attrs" && rule.check_name == "loopQuery")
                && !(rule.check_name == "modelCall" && matches!(operation, "post" | "request"))
            {
                continue;
            }
            // Reuse established check names for distinct subjects.
            let matches = match rule.check_name.as_str() {
                "loopQuery" => {
                    orm && self.scope().loop_depth > 0
                        && (!is_bounded || self.scope().item_loop_depth > 0)
                        && !is_preloaded
                        // Ignore query construction without per-item evaluation.
                        && !lazy
                        && !matches!(operation, "scalars" | "filter")
                        && !(operation == "all"
                            && path.contains(".objects.")
                            && !is_unbounded_read(operation, node, &path, self.source))
                }
                // Separate bounded fan-out from unbounded scheduling.
                "unboundedRead" if rule.subject == "concurrencyAndJobs" => {
                    external
                        && package == "asyncio"
                        && body.contains('*')
                        && !is_bounded
                        && (body.contains(" for ") || !(body.contains("*[") || body.contains("*(")))
                }
                // include lazy queries only when a caller consumes the rows
                "unboundedRead" => {
                    orm && !is_bounded && (lazy || is_unbounded_read(operation, node, &path, self.source))
                }
                "blockingRequest" => {
                    async_scope
                        && !expression.contains("to_thread(")
                        && !expression.contains("run_in_executor(")
                        // Exclude asynchronous transports and offloaded calls.
                        && ((http
                            && !matches!(package, "aiohttp")
                            && !resolved.contains("AsyncClient")
                            && !expression.contains("await client."))
                            || matches!(operation, "read_text" | "read_bytes" | "read" | "readlines")
                                && !expression.contains("await ")
                                && !resolved.contains("aiofiles"))
                }
                // Keep explicit provider endpoints even with a locally wrapped HTTP call.
                "modelCall" if matches!(operation, "post" | "request") => {
                    body.contains("https://")
                        && [
                            "/v1/messages",
                            "/v1/chat/completions",
                            "/v1/responses",
                            "/v1/embeddings",
                        ]
                        .iter()
                        .any(|path| body.contains(path))
                }
                // Require a bound provider client.
                "modelCall" => {
                    external
                        && (matches!(package, "openai" | "anthropic" | "litellm" | "langchain")
                            || package.starts_with("langchain_"))
                }
                // Keep explicit Celery registrations in small worker entry points.
                "workerQueue" => {
                    (external && matches!(package, "celery" | "rq" | "temporalio"))
                        || (callee == "celery.task" && self.binding("celery").is_none())
                }
                "requestUrl" => http && self.has_changing_argument(node, operation),
                "shellCommand" => {
                    external
                        && matches!(package, "os" | "subprocess" | "asyncio")
                        && self.has_changing_argument(node, operation)
                        && (!matches!(operation, "run" | "call" | "check_call" | "check_output" | "Popen")
                            || body.replace(' ', "").contains("shell=True"))
                }
                // Reject shadowed built-ins and constant arguments.
                "dynamicCode" => {
                    !callee.contains('.')
                        && self.binding(callee).is_none()
                        && self.has_changing_argument(node, operation)
                }
                // limit raw SQL leads to database operations with a changing argument
                "rawQuery" => {
                    self.has_changing_argument(node, operation)
                        && (orm || matches!(operation, "execute" | "executemany" | "executescript" | "raw" | "text"))
                }
                "rawHtml" | "fileSystemPath" => self.has_changing_argument(node, operation),
                _ => false,
            };
            if !matches {
                continue;
            }
            // Preserve only the operation and location, never argument text.
            let file = &mut self.reading.source_file;
            match rule.subject.as_str() {
                "databaseQueries" => file.queries.push(line),
                "capacityAndDeploys" => file.jobs.push(line),
                _ => {}
            }
            self.reading.candidates.push(SourceCandidate {
                path: file.path.clone(),
                subject: rule.subject.clone(),
                check_name: rule.check_name.clone(),
                line,
                check_observation: Some(format!("Python {operation}")),
            });
        }
    }
}

/// Recognize operations that extract one row from a SQLAlchemy result.
fn takes_one_row(operation: &str) -> bool {
    matches!(
        operation,
        "first" | "one" | "one_or_none" | "scalar_one" | "scalar_one_or_none"
    )
}

/// Require consumption of a lazy queryset or a result set with no single-row control.
fn is_unbounded_read(operation: &str, node: Node<'_>, path: &str, source: &str) -> bool {
    let outer = outer_call(node);
    let chain = qualified_name(outer, source).unwrap_or_default();
    // Exclude single rows and aggregate answers from an inline query chain.
    if chain
        .split('.')
        .any(|part| takes_one_row(part) || matches!(part, "get" | "exists" | "count"))
    {
        return false;
    }
    // Require an actual consumer for a lazy queryset.
    let consumed = outer.parent().is_some_and(|parent| {
        matches!(parent.kind(), "for_statement" | "for_in_clause")
            || (parent.kind() == "argument_list"
                && parent
                    .parent()
                    .and_then(|call| call.child_by_field_name("function"))
                    .is_some_and(|function| {
                        matches!(
                            to_text(function, source),
                            "list" | "tuple" | "set" | "sorted" | "sum" | "len"
                        )
                    }))
    });
    match operation {
        "all" => !path.contains(".objects.") || consumed,
        "execute" => {
            let query = node
                .child_by_field_name("arguments")
                .and_then(|args| args.named_child(0));
            query.is_some_and(|query| is_select(query, source))
                && !chain.ends_with(".all")
                && !consumes_single_row(outer, source)
        }
        "fetchall" => true,
        "scalars" | "filter" => consumed && outer == node,
        _ => false,
    }
}

/// Exclude aggregate queries and text that only looks like a select.
fn is_select(node: Node<'_>, source: &str) -> bool {
    if !qualified_name(node, source).is_some_and(|name| name.split('.').any(|member| member == "select")) {
        return false;
    }
    // Skip aggregate count queries.
    !crate::syntax_tree::SyntaxWalk::new(node).any(|step| {
        matches!(step, crate::syntax_tree::WalkStep::Enter(call) if call.kind() == "call"
            && call.child_by_field_name("function").is_some_and(|function| to_text(function, source) == "func.count"))
    })
}

/// Recognize a result consumed as a single row in the following statement.
fn consumes_single_row(outer: Node<'_>, source: &str) -> bool {
    let Some(assignment) = outer.parent().filter(|node| node.kind() == "assignment") else {
        return false;
    };
    // Require a single result variable.
    let Some(target) = assignment
        .child_by_field_name("left")
        .filter(|name| name.kind() == "identifier")
    else {
        return false;
    };
    // Stop at the next statement.
    let Some(next) = assignment.parent().and_then(|statement| statement.next_named_sibling()) else {
        return false;
    };
    // Follow just the first expression on the right, never an unrelated call in the same block.
    let Some(expression) = next.named_child(0) else {
        return false;
    };
    let value = expression.child_by_field_name("right").unwrap_or(expression);
    qualified_name(value, source).is_some_and(|name| {
        // Follow only known result projections, never a different object on the same variable.
        let mut parts = name.split('.');
        parts.next() == Some(to_text(target, source))
            && parts.next_back().is_some_and(takes_one_row)
            && parts.all(|part| matches!(part, "scalars" | "mappings" | "unique" | "columns" | "tuples"))
    })
}
