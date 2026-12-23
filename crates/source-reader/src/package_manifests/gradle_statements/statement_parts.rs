//! Reads the calls, the arguments, the paths and the values of one statement of a Gradle script.

use crate::package_manifests::gradle_tokens::{GradleToken, TokenKind};

/// Returns the script's text from the first token of a statement to its last token, as written.
pub fn to_source_text<'text>(script_text: &'text str, script_tokens: &[GradleToken<'_>]) -> &'text str {
    match (script_tokens.first(), script_tokens.last()) {
        (Some(first_token), Some(last_token)) => &script_text[first_token.start..last_token.end],
        _ => "",
    }
}

/// Finds the bracket that closes the bracket at the start of the tokens.
fn find_closing_bracket(script_tokens: &[GradleToken<'_>]) -> Option<usize> {
    let mut open_bracket_count = 0;
    script_tokens.iter().position(|script_token| {
        open_bracket_count = count_open_brackets(open_bracket_count, script_token);
        open_bracket_count == 0
    })
}

/// Returns the number of open brackets after a token.
fn count_open_brackets(open_bracket_count: usize, script_token: &GradleToken<'_>) -> usize {
    match (script_token.kind, script_token.text) {
        (TokenKind::Symbol, "(" | "[" | "{") => open_bracket_count + 1,
        (TokenKind::Symbol, ")" | "]" | "}") => open_bracket_count.saturating_sub(1),
        _ => open_bracket_count,
    }
}

/// Splits the arguments of a call at its commas. A comma inside brackets stays in its argument.
pub fn split_arguments<'tokens, 'text>(
    script_tokens: &'tokens [GradleToken<'text>],
) -> Vec<&'tokens [GradleToken<'text>]> {
    let mut call_arguments = Vec::new();
    let mut open_bracket_count = 0;
    let mut argument_start = 0;
    for (token_index, script_token) in script_tokens.iter().enumerate() {
        // end an argument at each comma outside brackets
        if open_bracket_count == 0 && script_token.is_symbol(",") {
            call_arguments.push(&script_tokens[argument_start..token_index]);
            argument_start = token_index + 1;
        }
        open_bracket_count = count_open_brackets(open_bracket_count, script_token);
    }

    // add the last argument. drop the empty argument after a trailing comma
    call_arguments.push(&script_tokens[argument_start..]);
    call_arguments.retain(|argument_tokens| !argument_tokens.is_empty());
    call_arguments
}

/// Splits the tokens after a callee's name into the call's arguments and the tokens after the call. A Groovy
/// command such as `implementation 'g:a:v'` has no brackets, so every token is an argument.
pub fn split_call<'tokens, 'text>(
    script_tokens: &'tokens [GradleToken<'text>],
) -> (&'tokens [GradleToken<'text>], &'tokens [GradleToken<'text>]) {
    if !script_tokens
        .first()
        .is_some_and(|script_token| script_token.is_symbol("("))
    {
        return (script_tokens, &[]);
    }
    match find_closing_bracket(script_tokens) {
        Some(close_index) => (&script_tokens[1..close_index], &script_tokens[close_index + 1..]),
        None => (&script_tokens[1..], &[]),
    }
}

/// Returns the callee's name and the arguments of tokens that are one call in brackets, such as
/// `platform("g:a:v")`.
pub fn to_call<'tokens, 'text>(
    script_tokens: &'tokens [GradleToken<'text>],
) -> Option<(&'text str, &'tokens [GradleToken<'text>])> {
    let [callee_token, call_tokens @ ..] = script_tokens else {
        return None;
    };
    if callee_token.kind != TokenKind::Name {
        return None;
    }

    // take the tokens between the brackets as the arguments
    Some((callee_token.text, strip_brackets(call_tokens, "(")?))
}

/// Drops the square brackets around a Groovy map or list. Tokens without the brackets stay as they are.
pub fn strip_square_brackets<'tokens, 'text>(
    script_tokens: &'tokens [GradleToken<'text>],
) -> &'tokens [GradleToken<'text>] {
    strip_brackets(script_tokens, "[").unwrap_or(script_tokens)
}

/// Returns the tokens inside an opening bracket that the last token closes. Returns nothing for any other tokens.
pub fn strip_brackets<'tokens, 'text>(
    script_tokens: &'tokens [GradleToken<'text>],
    open_bracket: &str,
) -> Option<&'tokens [GradleToken<'text>]> {
    let [first_token, inner_tokens @ .., _] = script_tokens else {
        return None;
    };
    let is_in_brackets =
        first_token.is_symbol(open_bracket) && find_closing_bracket(script_tokens) == Some(script_tokens.len() - 1);
    is_in_brackets.then_some(inner_tokens)
}

/// Splits a named argument into its name and the tokens of its value: `group: 'g'`, `group = "g"` or
/// `"name" to "value"`.
pub fn to_named_argument<'tokens, 'text>(
    argument_tokens: &'tokens [GradleToken<'text>],
) -> Option<(&'tokens GradleToken<'text>, &'tokens [GradleToken<'text>])> {
    let [name_token, separator_token, value_tokens @ ..] = argument_tokens else {
        return None;
    };

    // take the argument if it has a name, one of the three separators and a value
    let has_name = matches!(name_token.kind, TokenKind::Name | TokenKind::Text);
    let has_separator =
        separator_token.is_symbol(":") || separator_token.is_symbol("=") || separator_token.is_name("to");
    (has_name && has_separator && !value_tokens.is_empty()).then_some((name_token, value_tokens))
}

/// Joins the names at the start of a statement into a dotted path, such as `java.toolchain.languageVersion`.
/// Returns the path and the tokens after it.
pub fn split_leading_path<'tokens, 'text>(
    script_tokens: &'tokens [GradleToken<'text>],
) -> (String, &'tokens [GradleToken<'text>]) {
    // return no path for tokens that start with no name
    let is_name = |token_index: usize| {
        let script_token = script_tokens.get(token_index);
        script_token.is_some_and(|script_token| script_token.kind == TokenKind::Name)
    };
    if !is_name(0) {
        return (String::new(), script_tokens);
    }

    // count the path's first name and then each point that another name follows
    let is_point = |token_index: usize| {
        let script_token = script_tokens.get(token_index);
        script_token.is_some_and(|script_token| script_token.is_symbol("."))
    };
    let mut path_length = 1;
    while is_point(path_length) && is_name(path_length + 1) {
        path_length += 2;
    }

    // join the names. a name is every second token of the path
    let (path_tokens, after_path) = script_tokens.split_at(path_length);
    let path_names: Vec<_> = path_tokens
        .iter()
        .step_by(2)
        .map(|name_token| name_token.text)
        .collect();
    (path_names.join("."), after_path)
}

/// Returns a dotted path of names, such as `libs.jackson.databind`. A `.get()` after the path is dropped. Returns
/// nothing for tokens that are anything else.
pub fn to_accessor_path(script_tokens: &[GradleToken<'_>]) -> Option<String> {
    let (path, after_path) = split_leading_path(script_tokens);
    match after_path {
        [] => (!path.is_empty()).then_some(path),
        [open_token, close_token] if open_token.is_symbol("(") && close_token.is_symbol(")") => {
            path.strip_suffix(".get").map(str::to_owned)
        }
        _ => None,
    }
}

/// Returns the text of tokens that are one quoted text with no template in it.
pub fn to_literal<'text>(script_tokens: &[GradleToken<'text>]) -> Option<&'text str> {
    match script_tokens {
        [text_token] if text_token.is_text() && !text_token.text.contains('$') => Some(text_token.text),
        _ => None,
    }
}

/// Returns a value as written. A quoted text is returned without its quotes. Any other expression is returned as
/// a template such as `${libs.versions.jackson.get()}`. An empty value returns nothing.
pub fn to_written_value(script_text: &str, script_tokens: &[GradleToken<'_>]) -> Option<String> {
    match script_tokens {
        [] => None,
        [text_token] if text_token.is_text() => (!text_token.text.is_empty()).then(|| text_token.text.to_owned()),
        _ => Some(format!("${{{}}}", to_source_text(script_text, script_tokens))),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::package_manifests::gradle_tokens::GradleTokens;

    #[test]
    fn reads_the_parts_of_a_statement() {
        let script_text =
            "implementation(platform(libs.spring.bom.get()), group: 'g', version = jackson.version, [a: 1])";
        let statement_tokens: Vec<_> = GradleTokens::new("build.gradle", script_text).collect();

        // split the call into its arguments and the first argument into a call of its own
        let (callee_name, argument_tokens) = to_call(&statement_tokens).unwrap();
        let call_arguments = split_arguments(argument_tokens);
        let (wrapper_name, accessor_tokens) = to_call(call_arguments[0]).unwrap();
        assert_eq!(
            (callee_name, call_arguments.len(), wrapper_name),
            ("implementation", 4, "platform")
        );
        assert_eq!(to_accessor_path(accessor_tokens).unwrap(), "libs.spring.bom");

        // read the named arguments and the map
        let group_argument = to_named_argument(call_arguments[1])
            .map(|(name_token, group_tokens)| (name_token.text, to_literal(group_tokens)));
        let (version_name, version_tokens) = to_named_argument(call_arguments[2]).unwrap();
        assert_eq!(group_argument, Some(("group", Some("g"))));
        assert_eq!(
            (version_name.text, to_written_value(script_text, version_tokens)),
            ("version", Some("${jackson.version}".to_owned()))
        );
        assert_eq!(strip_square_brackets(call_arguments[3]).len(), 3);
        assert_eq!(split_leading_path(&statement_tokens).0, "implementation");
    }
}
