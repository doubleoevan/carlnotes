//! Guesses the declarations and imports of a language that the source reader has no grammar for, from its lines alone.

use std::collections::BTreeSet;

use regex::Regex;

use crate::read_result::{SourceSymbol, SymbolKind};
use crate::rules::RuleError;
use crate::text_rules::text_patterns::TextPatterns;

/// Holds the patterns of a declaration and an import.
pub struct LineSymbols {
    /// Finds a declaration's keyword and name.
    declaration: Regex,
    /// Finds a declaration that other files can import.
    exported_declaration: Regex,
    /// Finds an import in quotes.
    quoted_import: Regex,
}

impl LineSymbols {
    /// Picks the patterns.
    pub fn load(text_patterns: &TextPatterns) -> Result<Self, RuleError> {
        Ok(Self {
            declaration: text_patterns.get("declaration")?,
            exported_declaration: text_patterns.get("exportedDeclaration")?,
            quoted_import: text_patterns.get("quotedImport")?,
        })
    }

    /// Lists a file's declarations. Each declaration runs to the line before the next declaration.
    pub fn list_symbols(&self, source_text: &str) -> Vec<SourceSymbol> {
        let mut symbols: Vec<SourceSymbol> = Vec::new();
        let mut line_number = 0;
        for line_text in source_text.split('\n') {
            line_number += 1;
            let Some(captures) = self.declaration.captures(line_text) else {
                continue;
            };

            // end the previous declaration at the line before this declaration and list this declaration
            if let Some(previous_symbol) = symbols.last_mut() {
                previous_symbol.end_line = line_number - 1;
            }
            symbols.push(SourceSymbol {
                name: captures[2].to_owned(),
                kind: to_symbol_kind(&captures[1]),
                container: None,
                start_line: None,
                line: line_number,
                end_line: line_number,
                exported: self.exported_declaration.is_match(line_text),
            });
        }
        if let Some(last_symbol) = symbols.last_mut() {
            last_symbol.end_line = line_number;
        }
        symbols
    }

    /// Lists a file's imports once each.
    pub fn list_specifiers(&self, source_text: &str) -> BTreeSet<String> {
        self.quoted_import
            .captures_iter(source_text)
            .map(|captures| captures[1].to_owned())
            .collect()
    }
}

/// Says what a declaration's keyword declares.
fn to_symbol_kind(keyword: &str) -> SymbolKind {
    match keyword {
        "class" => SymbolKind::Class,
        "type" => SymbolKind::Type,
        "interface" => SymbolKind::Interface,
        "enum" => SymbolKind::Enum,
        "struct" => SymbolKind::Struct,
        "trait" => SymbolKind::Trait,
        "const" | "let" | "var" => SymbolKind::Variable,
        _ => SymbolKind::Function,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Loads the patterns.
    fn load_line_symbols() -> LineSymbols {
        LineSymbols::load(&TextPatterns::load().unwrap()).unwrap()
    }

    #[test]
    fn runs_each_declaration_to_the_next() {
        let symbols = load_line_symbols()
            .list_symbols("import os\n\nclass Store:\n  def load(self):\n    pass\n\nasync def run():\n  pass\n");
        let summaries: Vec<_> = symbols
            .iter()
            .map(|symbol| {
                (
                    symbol.kind,
                    symbol.name.as_str(),
                    symbol.line,
                    symbol.end_line,
                    symbol.exported,
                )
            })
            .collect();
        assert_eq!(
            summaries,
            [
                (SymbolKind::Class, "Store", 3, 3, true),
                (SymbolKind::Function, "load", 4, 6, true),
                (SymbolKind::Function, "run", 7, 9, false),
            ]
        );
    }

    #[test]
    fn lists_each_import_once() {
        let specifiers = load_line_symbols()
            .list_specifiers("local a = require(\"store\")\nlocal b = require('store')\nimport './page.css'");
        assert_eq!(specifiers.into_iter().collect::<Vec<_>>(), ["./page.css", "store"]);
    }
}
