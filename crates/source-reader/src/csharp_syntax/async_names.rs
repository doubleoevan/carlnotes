//! Parses a C# file whose code has a value with the name `async`. The grammar takes the word for a modifier, as in
//! `if (async)`, and loses the whole type around that code.

use std::time::Instant;

use ast_grep_core::AstGrep;

use crate::language::SyntaxLanguage;
use crate::read_result::UnreadReason;
use crate::syntax_tree::{PARSE_TIME_LIMIT, SyntaxDocument, parse_source, to_tree};

/// Holds the word that is a modifier or a name.
const ASYNC_WORD: &str = "async";

/// Names such a value for the grammar. The name is as long as the word, so that every offset in the file stays the
/// same.
const RENAMED_ASYNC_WORD: &str = "_sync";

/// Lists the characters that follow a name and never a modifier.
const CHARACTERS_AFTER_NAME: [char; 10] = [')', ']', '}', ',', ';', ':', '?', '=', '&', '|'];

/// Parses a C# file. A file with an error parses again if it has a value with the name `async`.
pub fn parse_csharp(source_text: &str) -> Result<AstGrep<SyntaxDocument>, UnreadReason> {
    let started_at = Instant::now();
    let syntax_root = parse_source(source_text, SyntaxLanguage::CSharp, PARSE_TIME_LIMIT)?;
    if !to_tree(&syntax_root).root_node().has_error() {
        return Ok(syntax_root);
    }

    // rename the values and parse the file again. a file with no such value keeps its first tree
    let Some(renamed_text) = rename_async_values(source_text) else {
        return Ok(syntax_root);
    };

    // both reads share the time of one. the first tree is still good without the second one
    let remaining_time = PARSE_TIME_LIMIT.saturating_sub(started_at.elapsed());
    Ok(parse_source(&renamed_text, SyntaxLanguage::CSharp, remaining_time).unwrap_or(syntax_root))
}

/// Gives each value with the name `async` another name, or returns nothing for a text with no such value.
fn rename_async_values(source_text: &str) -> Option<String> {
    let is_name_character =
        |name_character: char| name_character.is_alphanumeric() || matches!(name_character, '_' | '@');
    let mut renamed_text = String::new();
    let mut copied_end = 0;

    // copy the text up to each value and write the new name in its place
    for (word_start, _) in source_text.match_indices(ASYNC_WORD) {
        let word_end = word_start + ASYNC_WORD.len();
        let text_after = &source_text[word_end..];
        let is_whole_word =
            !source_text[..word_start].ends_with(is_name_character) && !text_after.starts_with(is_name_character);

        // write the new name in the place of a value
        if is_whole_word && text_after.trim_start().starts_with(CHARACTERS_AFTER_NAME) {
            renamed_text.push_str(&source_text[copied_end..word_start]);
            renamed_text.push_str(RENAMED_ASYNC_WORD);
            copied_end = word_end;
        }
    }

    // copy the rest of a text with such a value
    (copied_end > 0).then(|| renamed_text + &source_text[copied_end..])
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn renames_a_value_and_no_modifier() {
        let source_text =
            "async Task Run(bool async) { if (async) return async\n ? 1 : 2; Go(async () => 1, async x => 2); }";
        let renamed_text =
            "async Task Run(bool _sync) { if (_sync) return _sync\n ? 1 : 2; Go(async () => 1, async x => 2); }";
        assert_eq!(rename_async_values(source_text).as_deref(), Some(renamed_text));

        // a longer name and a file with modifiers alone stay as they are
        assert_eq!(rename_async_values("var isasync = asyncs; async Task Go() { }"), None);
    }

    #[test]
    fn keeps_the_type_around_a_value_with_the_name() {
        let source_text = "class Store { void Save(bool async) { if (async) { Run(); } } }";
        let syntax_root = parse_csharp(source_text).ok().unwrap();
        assert!(!to_tree(&syntax_root).root_node().has_error());
    }
}
