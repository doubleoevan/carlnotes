//! Matches a workspace folder against a glob of a manifest.

use regex::Regex;

/// Compiles a glob to a pattern for a whole path or returns nothing for a glob that the source reader does not support.
pub fn compile_glob(glob: &str) -> Option<Regex> {
    let glob = glob.trim_start_matches("./").trim_end_matches('/');
    let mut regex_pattern = String::from("^");
    let mut unread_text = glob;
    let mut is_inside_choice = false;
    while let Some(character) = unread_text.chars().next() {
        // a folder wildcard also matches no folder at all
        if let Some(after_wildcard) = unread_text.strip_prefix("**/") {
            regex_pattern.push_str("(?:.*/)?");
            unread_text = after_wildcard;
            continue;
        }

        // any other folder wildcard matches every character, a slash included
        if let Some(after_wildcard) = unread_text.strip_prefix("**") {
            regex_pattern.push_str(".*");
            unread_text = after_wildcard;
            continue;
        }

        // translate a wildcard, a choice or a literal character
        match character {
            '*' => regex_pattern.push_str("[^/]*"),
            '?' => regex_pattern.push_str("[^/]"),
            '{' => {
                is_inside_choice = true;
                regex_pattern.push_str("(?:");
            }
            '}' => {
                is_inside_choice = false;
                regex_pattern.push(')');
            }
            ',' if is_inside_choice => regex_pattern.push('|'),
            _ => regex_pattern.push_str(&regex::escape(&character.to_string())),
        }
        unread_text = &unread_text[character.len_utf8()..];
    }
    regex_pattern.push('$');
    Regex::new(&regex_pattern).ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn matches_whole_folders() {
        for (glob, folder, is_match) in [
            ("packages/*", "packages/ui", true),
            ("packages/*", "packages/ui/icons", false),
            ("./packages/**", "packages/ui/icons", true),
            ("**/fixtures/**", "fixtures/shop", true),
            ("{apps,libs}/*", "libs/ui", true),
            ("{apps,libs}/*", "tools/ui", false),
            ("packages/ui", "packages/ui-kit", false),
            ("pack.ges/*", "packages/ui", false),
        ] {
            assert_eq!(
                compile_glob(glob).unwrap().is_match(folder),
                is_match,
                "{glob} {folder}"
            );
        }
    }

    #[test]
    fn refuses_a_choice_without_an_end() {
        assert!(compile_glob("{apps/*").is_none());
    }
}
