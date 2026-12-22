//! Match static dispatch keys across languages without retaining repository strings.
use crate::content_hash::to_content_hash;
use crate::syntax_tree::{SyntaxWalk, WalkStep, to_text};
use tree_sitter::Node;

/// Accept only simple non-interpolated keys.
pub(crate) fn job_key(node: Node<'_>, text: &str) -> Option<String> {
    if !matches!(node.kind(), "string" | "interpreted_string_literal") {
        return None;
    }
    // Disallow prefixes, escape sequences and dynamic keys.
    let raw = to_text(node, text);
    let quote = raw.chars().next().filter(|first| matches!(first, '"' | '\''))?;
    let key = raw.strip_prefix(quote)?.strip_suffix(quote)?;
    if !(1..=128).contains(&key.len()) || !key.bytes().all(|ch| ch.is_ascii_alphanumeric() || b"_.-".contains(&ch)) {
        return None;
    }
    Some(to_content_hash(key))
}

/// Recognize a submission only at a call's first argument.
fn submission(node: Node<'_>, text: &str) -> Option<String> {
    let callee = node.child_by_field_name("function")?;
    let name = match callee.kind() {
        "identifier" => callee,
        "member_expression" => callee.child_by_field_name("property")?,
        "attribute" => callee.child_by_field_name("attribute")?,
        "selector_expression" => callee.child_by_field_name("field")?,
        _ => return None,
    };
    // Match the terminal method name independently of its receiver.
    let method = to_text(name, text).to_ascii_lowercase();
    if !method.starts_with("enqueue")
        && !matches!(
            method.as_str(),
            "addjob" | "publish" | "dispatch" | "sendtask" | "send_task"
        )
    {
        return None;
    }
    // Skip comments that precede the first argument.
    let args = node.child_by_field_name("arguments")?;
    let mut cursor = args.walk();
    let key = args.named_children(&mut cursor).find(|arg| arg.kind() != "comment")?;
    job_key(key, text)
}

/// Avoid a second walk for files without submission methods.
pub(crate) fn submitted_jobs(root: Node<'_>, text: &str) -> Vec<String> {
    if !text.contains(['"', '\'']) || !text.contains('(') {
        return Vec::new();
    }
    // Reuse one case-insensitive prefilter across all files.
    static METHODS: std::sync::LazyLock<Result<regex::Regex, regex::Error>> =
        std::sync::LazyLock::new(|| regex::Regex::new("(?i-u:enqueue|addjob|publish|dispatch|send_?task)"));
    if METHODS.as_ref().is_ok_and(|methods| !methods.is_match(text)) {
        return Vec::new();
    }
    // Retain each digest once.
    let mut keys = Vec::new();
    // Ignore declarations, comments and string contents.
    for step in SyntaxWalk::new(root) {
        if let WalkStep::Enter(node) = step
            && matches!(node.kind(), "call" | "call_expression")
            && let Some(key) = submission(node, text)
        {
            keys.push(key);
        }
    }
    // Collapse repeated submissions to one edge.
    keys.sort_unstable();
    keys.dedup();
    keys
}
