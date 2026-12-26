//! Reads the patterns that tell a plain text from one that can hold quotes, slashes, spaces and other signs. A plain text
//! has letters, digits and the signs `-`, `_` and `.`.

use std::collections::HashMap;

use super::ruby_text::is_name_letter;
use super::value_checks::ValueCheck;

/// Lists the signs besides letters and digits that a plain text can hold.
const PLAIN_SIGNS: &str = "-_.";

/// Lists the names of plain characters that a pattern writes in brackets, each with its short form.
const NAMED_CLASSES: [(&str, &str); 6] = [
    ("[:alnum:]", r"\w"),
    ("[:alpha:]", r"\w"),
    ("[:digit:]", r"\d"),
    ("[:lower:]", r"\w"),
    ("[:upper:]", r"\w"),
    ("[:word:]", r"\w"),
];

/// Lists the patterns that the constants of a file hold by the names of the constants, such as `/\A[a-z]+\z/` for
/// `NAME_PATTERN = /\A[a-z]+\z/`. A name that two classes give to different patterns gets no pattern.
pub(super) fn list_constant_patterns(source_text: &str) -> HashMap<&str, &str> {
    let mut constant_patterns = HashMap::new();
    for line_text in source_text.lines() {
        let Some((constant_name, written_value)) = line_text.trim().split_once('=') else {
            continue;
        };

        // read the name before the sign and the value after it
        let (constant_name, pattern_code) = (constant_name.trim_end(), written_value.trim_start());
        let is_constant = constant_name.starts_with(char::is_uppercase) && constant_name.chars().all(is_name_letter);

        // leave out a constant whose value starts like no pattern
        if !is_constant || !(pattern_code.starts_with('/') || pattern_code.starts_with("%r")) {
            continue;
        }

        // keep no pattern for a name that two classes give to different ones
        let known_pattern = constant_patterns.entry(constant_name).or_insert(pattern_code);
        if *known_pattern != pattern_code {
            *known_pattern = "";
        }
    }
    constant_patterns
}

/// Says what a text keeps without the characters that a pattern finds, as after `gsub(/[^a-z0-9]/i, "")`. Returns
/// nothing if a sign can stay.
pub(super) fn find_filter_check(pattern_code: &str) -> Option<ValueCheck> {
    match to_pattern_text(pattern_code)?.trim_end_matches(['+', '*']) {
        r"\D" => Some(ValueCheck::WrittenValue),
        r"\W" | r"\H" => Some(ValueCheck::PlainName),
        pattern_text => find_character_list_check(pattern_text.strip_prefix("[^")?.strip_suffix(']')?),
    }
}

/// Says what a text keeps without the characters that the list of `tr` or `delete` names, as `"^a-z"` does.
pub(super) fn find_sign_list_check(list_code: &str) -> Option<ValueCheck> {
    let list_text = list_code.trim_matches(['"', '\'']);
    find_character_list_check(list_text.strip_prefix('^')?)
}

/// Says what a pattern leaves open of a text that it matches from the first character to the last one, as
/// `/\A[a-z]+\z/` does. Returns nothing for a pattern that lets another sign through.
pub(super) fn find_whole_text_check(pattern_code: &str) -> Option<ValueCheck> {
    let pattern_text = to_pattern_text(pattern_code)?;
    let later_text = pattern_text.strip_prefix(r"\A")?;
    let text_before_end_sign = later_text.strip_suffix(r"\z");
    find_pattern_check(text_before_end_sign.or_else(|| later_text.strip_suffix(r"\Z"))?, false)
}

/// Says what the part of a text can be that a pattern finds, such as the result of `name[/\d+/]`.
pub(super) fn find_text_part_check(pattern_code: &str) -> Option<ValueCheck> {
    find_pattern_check(&to_pattern_text(pattern_code)?, true)
}

/// Returns a pattern without the signs around it and with its named classes in their short form. A pattern that ignores
/// spaces is left out, and so is any other code.
fn to_pattern_text(pattern_code: &str) -> Option<String> {
    let bracketed_pattern = match pattern_code.strip_prefix("%r") {
        Some(bracketed_pattern) => bracketed_pattern,
        None => pattern_code.starts_with('/').then_some(pattern_code)?,
    };
    let opening_sign = bracketed_pattern.chars().next()?;
    let closing_sign = match opening_sign {
        '{' => '}',
        '(' => ')',
        '[' => ']',
        '<' => '>',
        _ => opening_sign,
    };
    let (pattern_text, pattern_flags) = bracketed_pattern[1..].rsplit_once(closing_sign)?;
    let mut short_pattern = (!pattern_flags.contains('x')).then(|| pattern_text.to_owned())?;
    for (class_name, short_class) in NAMED_CLASSES {
        short_pattern = short_pattern.replace(class_name, short_class);
    }
    Some(short_pattern)
}

/// Says what a pattern made of plain characters alone leaves open, or nothing for any other one. A choice counts only in
/// brackets, unless any part of the text can match. A pattern with no character class matches the words that it writes.
fn find_pattern_check(pattern_text: &str, can_match_part: bool) -> Option<ValueCheck> {
    let mut value_check = ValueCheck::WrittenValue;
    let mut open_bracket_count = 0_usize;
    let mut pattern_characters = pattern_text.chars();
    while let Some(pattern_character) = pattern_characters.next() {
        let is_plain_character = match pattern_character {
            // read what a character stands for after a backslash
            '\\' => {
                let escaped_character = pattern_characters.next()?;
                let class_check = find_class_check(escaped_character);
                value_check = value_check.max(class_check.unwrap_or(ValueCheck::WrittenValue));
                class_check.is_some()
                    || PLAIN_SIGNS.contains(escaped_character)
                    || can_match_part && "AbzZ".contains(escaped_character)
            }

            // look into a list of characters
            '[' => {
                let character_list: String = pattern_characters
                    .by_ref()
                    .take_while(|list_character| *list_character != ']')
                    .collect();
                value_check = value_check.max(find_character_list_check(&character_list)?);
                true
            }

            // count the open brackets
            '(' => {
                open_bracket_count += 1;
                true
            }
            ')' => {
                open_bracket_count = open_bracket_count.saturating_sub(1);
                true
            }
            '|' => can_match_part || open_bracket_count > 0,
            '?' | ':' | '+' | '*' | '{' | '}' | ',' => true,
            '^' | '$' => can_match_part,
            '.' => false,
            _ => pattern_character.is_alphanumeric() || PLAIN_SIGNS.contains(pattern_character),
        };
        if !is_plain_character {
            return None;
        }
    }
    Some(value_check)
}

/// Says what a list such as `a-z0-9_` leaves open, or nothing if it names a sign that is not plain.
fn find_character_list_check(character_list: &str) -> Option<ValueCheck> {
    let mut value_check = ValueCheck::WrittenValue;
    let mut list_characters = character_list.chars();
    while let Some(list_character) = list_characters.next() {
        let later_characters = list_characters.as_str();
        let last_character = later_characters
            .strip_prefix('-')
            .and_then(|range_end| range_end.chars().next());

        // read a sign after a `\` as a name of characters or as the sign itself
        let character_check = match (list_character, last_character) {
            ('\\', _) => {
                let escaped_character = list_characters.next()?;
                let sign_check =
                    || find_character_check(escaped_character).filter(|_| !escaped_character.is_alphanumeric());
                find_class_check(escaped_character).or_else(sign_check)
            }

            // read a range such as `a-z`. the one of `.-_` holds a slash and other signs too
            (_, Some(last_character)) => {
                list_characters.nth(1);
                find_character_check(list_character)
                    .filter(|_| is_plain_character_range(list_character, last_character))
            }
            _ => find_character_check(list_character),
        };
        value_check = value_check.max(character_check?);
    }
    Some(value_check)
}

/// Says what a class of characters leaves open, such as `w` in `\w`.
fn find_class_check(class_letter: char) -> Option<ValueCheck> {
    match class_letter {
        'd' => Some(ValueCheck::WrittenValue),
        'h' | 'w' => Some(ValueCheck::PlainName),
        _ => None,
    }
}

/// Says what a character in a list leaves open. Digits alone make a number.
fn find_character_check(listed_character: char) -> Option<ValueCheck> {
    match listed_character {
        '0'..='9' => Some(ValueCheck::WrittenValue),
        '.' => Some(ValueCheck::PlainText),
        _ => (listed_character.is_alphanumeric() || PLAIN_SIGNS.contains(listed_character))
            .then_some(ValueCheck::PlainName),
    }
}

/// Says whether a range of characters goes from a digit to a digit, or from a letter to a letter of the same kind.
fn is_plain_character_range(first_character: char, last_character: char) -> bool {
    let is_letter = |range_character: char| !range_character.is_ascii() && range_character.is_alphanumeric();
    [first_character, last_character].iter().all(char::is_ascii_digit)
        || [first_character, last_character].iter().all(char::is_ascii_lowercase)
        || [first_character, last_character].iter().all(char::is_ascii_uppercase)
        || is_letter(first_character) && is_letter(last_character)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tells_plain_characters_from_other_ones() {
        let plain_patterns = [
            "/[^a-z0-9]/i",
            r"/[^\w-]/",
            r"/[^\w\-.]+/",
            "/[^[:alnum:]]/",
            "%r{[^a-z]}",
            "/[^A-Za-z0-9._-]/",
            "/[^а-я]/",
        ];
        let other_patterns = [
            "/[a-z]/",
            "/[^a-z\\/]/",
            "/[^a-z']/",
            "/[^a]b[^c]/",
            "/'/",
            "\"'\"",
            "/[^#{list}]/",
            "/[^a-z0-9.-_]/",
            "/[^A-z]/",
            r"/[^\w\s]/",
            "/[^a-z ]/",
            "",
        ];
        assert!(plain_patterns.into_iter().all(|code| find_filter_check(code).is_some()));
        assert_eq!(other_patterns.into_iter().find_map(find_filter_check), None);

        // read the lists of `tr` and `delete`
        let plain_lists = ["\"^a-z\"", "'^A-Za-z0-9_'"];
        let other_lists = ["\"a-z\"", "\"^a-z/\"", "\"^.-_\"", "'"];
        assert!(plain_lists.into_iter().all(|code| find_sign_list_check(code).is_some()));
        assert_eq!(other_lists.into_iter().find_map(find_sign_list_check), None);
    }

    #[test]
    fn says_what_a_pattern_leaves_open() {
        let written_values = [
            r"/\A(asc|desc)\z/i",
            r"/\A\d+\z/",
            r"/\A[0-9]{4}-\d\z/",
            r"/\A[[:digit:]]+\z/",
        ];
        let plain_names = [
            r"/\A[a-z]+\z/",
            r"/\A\w+\.example\.com\z/",
            r"/\A[[:alpha:]\-]+\z/",
            r"/\A\h+\z/",
        ];
        let plain_texts = [r"/\A[\w.-]+\z/", r"/\A[a-z\.]+\z/", r"/\A[0-9.]+\z/"];
        for (expected_check, pattern_codes) in [
            (ValueCheck::WrittenValue, &written_values[..]),
            (ValueCheck::PlainName, &plain_names),
            (ValueCheck::PlainText, &plain_texts),
        ] {
            for pattern_code in pattern_codes {
                assert_eq!(
                    find_whole_text_check(pattern_code),
                    Some(expected_check),
                    "{pattern_code}"
                );
            }
        }

        // take the opposite of a class too
        assert_eq!(find_filter_check(r"/\D+/"), Some(ValueCheck::WrittenValue));
        assert_eq!(find_filter_check(r"/\W/"), Some(ValueCheck::PlainName));
        assert_eq!(find_filter_check(r"/\S/"), None);
    }

    #[test]
    fn lists_the_patterns_of_the_constants() {
        let source_text = "\
class Rental
  NAME_PATTERN = /\\A[a-z]+\\z/.freeze
  NUMBER_PATTERN=%r{\\d+}
  FIELDS = %w[number cents]
  name = /a/
  return if NAME == /b/ || OTHER =~ /c/
end
";
        let expected_patterns = [("NAME_PATTERN", r"/\A[a-z]+\z/.freeze"), ("NUMBER_PATTERN", r"%r{\d+}")];
        assert_eq!(list_constant_patterns(source_text), HashMap::from(expected_patterns));
        assert_eq!(
            find_whole_text_check(r"/\A[a-z]+\z/.freeze"),
            Some(ValueCheck::PlainName)
        );
    }

    #[test]
    fn asks_a_checked_text_for_its_ends() {
        let whole_patterns = [r"/\A[a-z_]+\z/", r"/\A\d+\z/", r"/\A(asc|desc)\z/i", r"%r{\A[\w-]+\Z}"];
        let open_patterns = [
            r"/^[a-z]+$/",
            r"/[a-z]+/",
            r"/\Aasc|desc\z/",
            r"/\A.+\z/",
            r"/\A[^']+\z/",
            r"/\A\S+\z/",
        ];
        assert!(
            whole_patterns
                .into_iter()
                .all(|code| find_whole_text_check(code).is_some())
        );
        assert_eq!(open_patterns.into_iter().find_map(find_whole_text_check), None);

        // take a part of a text as it is
        let checks_text_part = |pattern_code: &str| find_text_part_check(pattern_code).is_some();
        let part_patterns = [r"/\d+/", r"/^[a-z]+$/", r"/\Aasc|desc\z/"];
        assert!(part_patterns.into_iter().all(checks_text_part));
        let open_patterns = [r"/.+/", r"/[^a]+/", r"/\S+/"];
        assert!(!open_patterns.into_iter().any(checks_text_part));
    }
}
