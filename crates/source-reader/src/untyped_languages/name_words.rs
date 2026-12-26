//! Compares the names that the code writes with words and with parts of a name.

/// Returns a name's last part, such as `Order` for `App\Models\Order` and for `Shop::Order`.
pub fn to_last_part(full_name: &str) -> &str {
    full_name.rsplit(['\\', ':']).next().unwrap_or(full_name)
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn returns_the_last_part_of_a_name() {
        assert_eq!(to_last_part(r"App\Models\Order"), "Order");
        assert_eq!(to_last_part("Shop::Order"), "Order");
        assert_eq!(to_last_part("Order"), "Order");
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
