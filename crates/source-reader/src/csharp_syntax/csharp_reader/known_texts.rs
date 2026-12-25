//! Says what a fixed text of the code holds: a query, the start of a web address, a path or the name of a content type.

use crate::rust_syntax::query_text::{is_query_text, to_bare_query};
use crate::typed_languages::facts::TextKind;

/// Limits the text that the checks for a query read.
pub(super) const MAXIMUM_QUERY_BYTES: usize = 8192;

/// Lists what can stand before the first word of a text: the signs of its form, its quotes and white space.
pub(super) const TEXT_START_CHARACTERS: [char; 7] = ['$', '@', '"', '\r', '\n', ' ', '\t'];

/// Lists the first bytes of a text that can start with a query or with a comment before one.
const QUERY_STARTS: &[u8] = b"sSwWiIuUdD(-/";

/// Stands between the scheme and the host of a web address.
const SCHEME_END: &str = "://";

/// Lists the signs that end the host of a web address.
const HOST_ENDS: [char; 4] = ['/', '?', '#', ':'];

/// Starts a format item such as `{0}`, which `string.Format` fills with one of its arguments.
const FORMAT_ITEM_START: char = '{';

/// Lists the signs that another part of a host follows.
const HOST_PART_ENDS: [char; 3] = ['.', '-', '@'];

/// Names the one host with no dot that is complete.
const LOCAL_HOST: &str = "localhost";

/// Writes a backslash in a text that reads a backslash as the start of an escape.
const ESCAPED_BACKSLASH: &str = "\\\\";

/// Starts the text that names HTML as the type of a content.
const HTML_TYPE: &str = "text/html";

/// Names the shells. Each of them runs a command that it gets as an argument.
const SHELL_NAMES: [&str; 8] = ["bash", "cmd", "dash", "ksh", "powershell", "pwsh", "sh", "zsh"];

/// Ends the name of a program on Windows.
const PROGRAM_END: &str = ".exe";

/// Returns the bare text of a query that the code writes, or nothing for any other text. A text of one word, such as
/// `"Delete"`, is no query.
pub(super) fn find_bare_query(written_text: &str) -> Option<String> {
    let bare_text = written_text
        .trim_start_matches(TEXT_START_CHARACTERS)
        .trim_end_matches('"');
    let first_byte = bare_text.as_bytes().first();
    let can_be_query = bare_text.len() <= MAXIMUM_QUERY_BYTES
        && first_byte.is_some_and(|first_byte| QUERY_STARTS.contains(first_byte))
        && bare_text.contains(char::is_whitespace);

    // look at the words after the comments of the query
    let bare_query = can_be_query.then(|| to_bare_query(bare_text));
    bare_query.filter(|bare_query| is_query_text(bare_query))
}

/// Says whether a whole fixed text names a shell, as `"/bin/bash"` and `"cmd.exe"` do. Windows reads the name of a
/// program with capital letters too.
pub(super) fn names_shell(literal_text: &str) -> bool {
    let bare_text = literal_text
        .trim_start_matches(TEXT_START_CHARACTERS)
        .trim_end_matches('"');
    let file_name = bare_text.rsplit(['/', '\\']).next().unwrap_or_default();

    // compare the name with and without the ending of a program
    SHELL_NAMES.iter().any(|shell_name| {
        let name_parts = file_name.split_at_checked(shell_name.len());
        name_parts.is_some_and(|(program_name, name_end)| {
            program_name.eq_ignore_ascii_case(shell_name)
                && (name_end.is_empty() || name_end.eq_ignore_ascii_case(PROGRAM_END))
        })
    })
}

/// Says what a fixed text holds that a check asks about. The text stands the way the code writes it.
pub(super) fn find_text_kind(written_text: &str, has_escapes: bool) -> Option<TextKind> {
    if find_bare_query(written_text).is_some() {
        return Some(TextKind::Query);
    }

    // find a web address that ends before its host is complete
    let bare_text = written_text
        .trim_start_matches(TEXT_START_CHARACTERS)
        .trim_end_matches('"');
    let host_text = bare_text.rsplit_once(SCHEME_END).map(|(_, host_text)| host_text);
    if host_text.is_some_and(is_incomplete_host) || bare_text.starts_with(FORMAT_ITEM_START) {
        return Some(TextKind::HostStart);
    }

    // find the content type of a page
    if bare_text.starts_with(HTML_TYPE) {
        return Some(TextKind::HtmlType);
    }

    // find a slash. a backslash starts an escape in most texts
    let has_backslash = if has_escapes {
        bare_text.contains(ESCAPED_BACKSLASH)
    } else {
        bare_text.contains('\\')
    };
    (has_backslash || bare_text.contains('/')).then_some(TextKind::Path)
}

/// Says whether the text after the scheme of a web address ends before its host does, as `api.` does. A host with a
/// format item of `string.Format` is incomplete too.
fn is_incomplete_host(host_text: &str) -> bool {
    let host_end = host_text.find(HOST_ENDS);

    // an argument fills the host
    if host_text
        .get(..host_end.unwrap_or(host_text.len()))
        .is_some_and(|host_part| host_part.contains(FORMAT_ITEM_START))
    {
        return true;
    }

    // any other sign after the host ends it
    if host_end.is_some() {
        return false;
    }
    host_text.is_empty() || host_text.ends_with(HOST_PART_ENDS) || (!host_text.contains('.') && host_text != LOCAL_HOST)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn says_what_a_fixed_text_holds() {
        for (written_text, text_kind) in [
            ("\"SELECT * FROM Orders\"", Some(TextKind::Query)),
            ("@\"\n  update Orders set Total = 1\"", Some(TextKind::Query)),
            ("\"-- the open ones\\nselect 1\"", Some(TextKind::Query)),
            ("\"DELETE\"", None),
            ("\"https://\"", Some(TextKind::HostStart)),
            ("$\"https://api.", Some(TextKind::HostStart)),
            ("\"https://user:key@\"", Some(TextKind::Path)),
            ("\"https://key@\"", Some(TextKind::HostStart)),
            ("\"https://eu-\"", Some(TextKind::HostStart)),
            // an argument of `string.Format` fills the host
            ("\"https://{0}/orders\"", Some(TextKind::HostStart)),
            ("\"https://api.{0}:8080\"", Some(TextKind::HostStart)),
            ("\"{0}/orders/{1}\"", Some(TextKind::HostStart)),
            ("\"https://example.com/{0}\"", Some(TextKind::Path)),
            // a complete host stays the one that the code names
            ("\"https://example.com\"", Some(TextKind::Path)),
            ("\"http://localhost\"", Some(TextKind::Path)),
            ("\"https://example.com/orders?id=\"", Some(TextKind::Path)),
            ("\"/orders/\"", Some(TextKind::Path)),
            ("\"text/html; charset=utf-8\"", Some(TextKind::HtmlType)),
            ("\"text/plain\"", Some(TextKind::Path)),
            ("\"\\\\\"", Some(TextKind::Path)),
            // a backslash before another sign is an escape
            ("\"\\n\"", None),
            ("\"Name = '\"", None),
            ("\".pdf\"", None),
            ("\"\"", None),
        ] {
            assert_eq!(find_text_kind(written_text, true), text_kind, "{written_text}");
        }
        assert_eq!(find_text_kind("@\"\\\"", false), Some(TextKind::Path));
    }

    #[test]
    fn says_which_text_names_a_shell() {
        for (written_text, is_shell) in [
            ("\"/bin/bash\"", true),
            ("\"sh\"", true),
            ("\"cmd.exe\"", true),
            ("@\"C:\\Windows\\System32\\cmd.exe\"", true),
            ("\"C:\\\\Program Files\\\\PowerShell\\\\7\\\\pwsh.exe\"", true),
            ("\"CMD.exe\"", true),
            ("\"C:\\\\Windows\\\\System32\\\\PowerShell.EXE\"", true),
            ("\"cmdlet\"", false),
            ("\"/usr/bin/convert\"", false),
            ("\"publish\"", false),
            ("\"/bin/bash/\"", false),
            ("\"\"", false),
        ] {
            assert_eq!(names_shell(written_text), is_shell, "{written_text}");
        }
    }
}
