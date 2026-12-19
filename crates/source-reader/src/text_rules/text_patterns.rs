//! Compiles the named line patterns of `rules/text/patterns.yml`.

use std::collections::HashMap;

use regex::Regex;

use crate::rules::{RuleError, TEXT_PATTERNS_FILE};

/// Holds every named pattern.
pub struct TextPatterns {
    /// Holds each pattern by its name. Copies of a pattern share the compiled program.
    patterns: HashMap<String, Regex>,
}

impl TextPatterns {
    /// Compiles every pattern.
    pub fn load() -> Result<Self, RuleError> {
        // compile each named pattern of the patterns file once
        let pattern_texts: HashMap<String, String> = TEXT_PATTERNS_FILE.parse()?;
        let mut patterns = HashMap::new();
        for (pattern_name, pattern_text) in pattern_texts {
            patterns.insert(pattern_name, compile_pattern(&pattern_text)?);
        }
        Ok(Self { patterns })
    }

    /// Returns a pattern by its name.
    pub fn get(&self, name: &str) -> Result<Regex, RuleError> {
        self.patterns
            .get(name)
            .cloned()
            .ok_or_else(|| TEXT_PATTERNS_FILE.to_error(format!("no pattern is named {name}")))
    }
}

/// Compiles one pattern. A word character is an ASCII letter, a digit or an underscore, as in JavaScript.
fn compile_pattern(pattern_text: &str) -> Result<Regex, RuleError> {
    let ascii_pattern = pattern_text
        .replace(r"\w", "[0-9A-Za-z_]")
        .replace(r"\d", "[0-9]")
        .replace(r"\b", r"(?-u:\b)");

    // compile the pattern. every other part of a pattern means the same in JavaScript and in Rust
    Regex::new(&ascii_pattern).map_err(|error| TEXT_PATTERNS_FILE.to_error(error))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_a_word_as_ascii() {
        let named_call = TextPatterns::load().unwrap().get("namedCall").unwrap();
        assert_eq!(
            &named_call
                .captures("café(")
                .map_or("", |captures| captures.extract::<1>().1[0]),
            &""
        );
        assert_eq!(
            named_call
                .captures("open (")
                .map(|captures| captures[1].to_owned())
                .as_deref(),
            Some("open")
        );
    }

    #[test]
    fn names_a_pattern_that_does_not_exist() {
        let rule_error = TextPatterns::load().unwrap().get("missing").unwrap_err();
        assert_eq!(rule_error.reason, "no pattern is named missing");
    }
}
