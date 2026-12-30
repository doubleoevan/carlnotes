//! Takes out words that no check needs and turns a keyword that is a name into a plain name.

use super::ParseText;
use crate::swift_syntax::swift_tokens::TokenKind;

/// Lists the words before a value or a type that say who owns its memory. No check needs them.
const OWNERSHIP_WORDS: [&str; 12] = [
    "__consuming",
    "__owned",
    "__shared",
    "_const",
    "borrowing",
    "consume",
    "consuming",
    "copy",
    "discard",
    "isolated",
    "sending",
    "unsafe",
];

/// Lists the modifiers that Swift also allows as names, as in prefix(3).
const MODIFIER_NAMES: [&str; 10] = [
    "convenience",
    "dynamic",
    "indirect",
    "infix",
    "open",
    "optional",
    "postfix",
    "prefix",
    "required",
    "yield",
];

/// Lists the keywords that are names only before a sign that no value or type starts with, as in final.append(row).
const KEYWORD_NAMES: [&str; 6] = ["any", "each", "final", "lazy", "override", "some"];

/// Lists the words that start a clause whose conditions are about values.
const CLAUSE_WORDS: [&str; 7] = ["case", "catch", "for", "guard", "if", "switch", "while"];

/// Lists the words that start a declaration whose conditions are about types.
const DECLARATION_WORDS: [&str; 10] = [
    "actor",
    "associatedtype",
    "class",
    "enum",
    "extension",
    "func",
    "init",
    "protocol",
    "struct",
    "subscript",
];

impl ParseText<'_> {
    /// Fixes a word or the clause that it starts.
    pub(super) fn fix_word(&mut self, index: usize) {
        if self.text_before(index, 1) == "." {
            self.fix_member_name(index);
            return;
        }

        // remember whether the conditions that follow are about values or about types
        let word = self.text(index);
        if CLAUSE_WORDS.contains(&word) {
            self.is_declaration = false;
        } else if DECLARATION_WORDS.contains(&word) {
            self.is_declaration = true;
        }

        // fix the clause that a keyword starts, or the word itself
        match self.text(index) {
            "if" | "guard" | "while" | "switch" | "for" => self.fix_condition(index),
            "catch" => self.fix_catch(index),
            "where" if self.is_declaration => self.fix_type_conditions(index),
            "async" if self.text(index + 1) == "let" => {
                // the grammar reads the word as a part of the type on the line before
                self.blank(index, index);
            }
            "associatedtype" => self.fix_associated_type(index),
            "typealias" => self.fix_type_alias(index),
            "nonisolated" => self.fix_isolation(index),
            "self" if self.text(index + 1) == ":" && self.text_before(index, 1) == "(" => {
                // the parameter of a closure can have this name, as in { (self: Self, change) in … }
                self.rename_word(index);
            }
            "await" | "try" if self.text(index + 1) == "!" && self.is_joined(index + 1) => {
                // the grammar loses a statement such as return await !store.isReady
                self.blank(index + 1, index + 1);
            }
            word if OWNERSHIP_WORDS.contains(&word) => self.fix_ownership_word(index),
            word if MODIFIER_NAMES.contains(&word) => {
                let is_setter = self.text(index + 1) == "(" && self.text(index + 2) == "set";
                if self.kind(index + 1) == Some(TokenKind::Sign) && !is_setter {
                    self.rename_word(index);
                }
            }
            word if KEYWORD_NAMES.contains(&word) => {
                if matches!(
                    self.text(index + 1),
                    "." | "=" | ")" | "," | "?" | "!" | "]" | "as" | "is"
                ) {
                    self.rename_word(index);
                }
            }
            _ => self.fix_label(index),
        }
        self.fix_dollar_sign(index);
    }

    /// Turns a keyword after a dot into a plain name, as in `Step.await`.
    fn fix_member_name(&mut self, index: usize) {
        if matches!(self.text(index), "await" | "try") {
            self.rename_word(index);
        }
        self.fix_dollar_sign(index);
    }

    /// Takes out `nonisolated(unsafe)`, and the word before a type that conforms outside its actor.
    fn fix_isolation(&mut self, index: usize) {
        if self.text(index + 1) == "(" && matches!(self.text(index + 2), "unsafe" | "nonsending") {
            self.blank(index, (index + 3).min(self.code_tokens.len() - 1));
        } else if matches!(self.text_before(index, 1), ":" | ",") {
            self.blank(index, index);
        }
    }

    /// Takes out a word about ownership. Two names never stand side by side, so such a word before a value is no name. A
    /// label before a parameter is one, as in `init(copy order: Order)`.
    fn fix_ownership_word(&mut self, index: usize) {
        if !self.has_space_after(index) {
            return;
        }

        // read what follows the word
        let next_text = self.text(index + 1);
        let next_kind = self.kind(index + 1);
        let is_label = next_kind == Some(TokenKind::Word) && self.text(index + 2) == ":";
        let is_assignment = self.text(index + 2) == "=";
        let is_prefix = matches!(next_text, "!" | "." | "&" | "-") && self.is_joined(index + 1) && !is_assignment;
        let is_operator = next_kind == Some(TokenKind::Sign) && !matches!(next_text, "(" | "[") && !is_prefix;
        let is_other_keyword = matches!(next_text, "in" | "as" | "is" | "where" | "else" | "async" | "throws");

        // take the word out if it stands before a value or a type
        if !is_label && !is_operator && !is_other_keyword {
            self.blank(index, index);
        }
    }

    /// Joins a labeled closure on its own line to the call before it, as in `Button { … }` and then `label: { … }`.
    fn fix_label(&mut self, index: usize) {
        let is_label = self.code_tokens[index].is_line_start
            && self.text_before(index, 1) == "}"
            && self.text(index + 1) == ":"
            && self.text(index + 2) == "{"
            && self.text(index) != "default";

        // write the label as a member with a closure, which the grammar reads
        if is_label {
            let start = self.code_tokens[index].start;
            self.fill(start, start + 1, b'.');
            self.blank(index + 1, index + 1);
        }
    }

    /// Fixes the name of a property wrapper's value, which can have a dollar sign inside, as in `\._$id`.
    fn fix_dollar_sign(&mut self, index: usize) {
        if let Some(sign_offset) = self.text(index).bytes().skip(1).position(|byte| byte == b'$') {
            let start = self.code_tokens[index].start + 1 + sign_offset;
            self.fill(start, start + 1, b'_');
        }
    }
}
