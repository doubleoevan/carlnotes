//! Takes out the attributes and the directives that the grammar can't read.

use super::ParseText;
use crate::swift_syntax::swift_tokens::{CodeToken, TokenKind};

/// Lists the attributes that the grammar can't read or that only the compiler needs. An underscore starts more of them.
const COMPILER_ATTRIBUTES: [&str; 9] = [
    "@abi",
    "@backDeployed",
    "@c",
    "@convention",
    "@lifetime",
    "@section",
    "@specialized",
    "@storageRestrictions",
    "@used",
];

/// Lists the attributes of a function without a body. Core Data or a C library supplies it.
const EXTERNAL_FUNCTION_ATTRIBUTES: [&str; 4] = ["@NSManaged", "@_silgen_name", "@_extern", "@_cdecl"];

/// Lists the modifiers that can stand before a function without a body.
const FUNCTION_MODIFIERS: [&str; 9] = [
    "class",
    "fileprivate",
    "internal",
    "mutating",
    "nonisolated",
    "open",
    "private",
    "public",
    "static",
];

/// Limits the attributes that one function type has.
const MAXIMUM_TYPE_ATTRIBUTES: usize = 8;

/// Lists the macros and the directives whose arguments hold no code of the app.
const EMPTY_DIRECTIVES: [&str; 5] = ["#error", "#Index", "#sourceLocation", "#Unique", "#warning"];

impl ParseText<'_> {
    /// Takes out a condition of the compiler. Every branch stays and is read as code. A macro without code goes with its
    /// arguments.
    pub(super) fn fix_directive(&mut self, index: usize) {
        match self.text(index) {
            "#if" | "#elseif" => {
                // the condition goes on after a line that ends with an operator
                let mut last_index = index;
                while !self.is_line_start(last_index + 1) || matches!(self.text(last_index), "&" | "|") {
                    if last_index + 1 == self.code_tokens.len() {
                        break;
                    }
                    last_index += 1;
                }

                // take out the condition and leave the branch
                self.blank(index, last_index);
            }
            // both branches stay
            "#else" | "#endif" => self.blank(index, index),
            directive_name if EMPTY_DIRECTIVES.contains(&directive_name) => {
                // pass over the type arguments of #Index<Order>([\.createdAt])
                let mut argument_index = index + 1;
                if self.text(argument_index) == "<" {
                    let is_end = |next_index: &usize| self.text(*next_index) == ">";
                    argument_index = (argument_index..argument_index + 20).find(is_end).unwrap_or(index) + 1;
                }

                // take the arguments out
                if self.text(argument_index) == "(" {
                    let last_index = self.find_closing_bracket(argument_index).unwrap_or(index);
                    self.blank(index, last_index);
                }
            }
            _ => {}
        }
    }

    /// Takes out an attribute that only the compiler needs, one that stands where the grammar allows none, and a
    /// declaration that Core Data fills in.
    pub(super) fn fix_attribute(&mut self, index: usize) {
        let last_index = self.find_last_argument(index);
        if self.remove_function_without_body(index, last_index + 1) {
            return;
        }
        let attribute_name = self.text(index);

        // the name for Objective-C has a colon after each part, as in @objc(tableView:didSelect:)
        if attribute_name == "@objc" && last_index > index {
            self.blank(index + 1, last_index);
        }
        let attribute_name = self.text(index);
        let is_hidden = attribute_name.starts_with("@_")
            && attribute_name.as_bytes().get(2).is_some_and(u8::is_ascii_lowercase)
            && !matches!(attribute_name, "@_exported" | "@_implementationOnly");
        let is_compiler_attribute = is_hidden || COMPILER_ATTRIBUTES.contains(&attribute_name);

        // a macro takes no attribute in the grammar, as in @available(iOS 17, *) #Preview { … }
        let is_before_macro = self.kind(last_index + 1) == Some(TokenKind::Directive);

        // a declaration of a case takes none either, as in @MainActor func show() { … }
        let is_in_case = self
            .open_brackets
            .last()
            .is_some_and(|open_bracket| open_bracket.is_switch);
        if is_compiler_attribute || is_before_macro || is_in_case || self.is_before_parameters(last_index) {
            self.blank(index, last_index);
        }
    }

    /// Says whether an attribute stands before the parameters of a function type, as in `@Sendable (Order) async -> Void`.
    /// With a word before the arrow, the grammar takes the parameters for the attribute's own arguments.
    fn is_before_parameters(&self, last_index: usize) -> bool {
        // pass over the attributes that follow
        let mut parameter_index = last_index + 1;
        for _ in 0..MAXIMUM_TYPE_ATTRIBUTES {
            if self.kind(parameter_index) != Some(TokenKind::Attribute) {
                break;
            }
            parameter_index = self.find_last_argument(parameter_index) + 1;
        }

        // the parameters end before the word
        let last_parameter = self
            .find_closing_bracket(parameter_index)
            .filter(|_| self.text(parameter_index) == "(");
        last_parameter
            .is_some_and(|last_parameter| matches!(self.text(last_parameter + 1), "async" | "throws" | "rethrows"))
    }

    /// Returns the index of the last token of an attribute with its arguments. The arguments start right after the name.
    fn find_last_argument(&self, name_index: usize) -> usize {
        if self.text(name_index + 1) != "(" || !self.is_joined(name_index) {
            return name_index;
        }
        self.find_closing_bracket(name_index + 1).unwrap_or(name_index)
    }

    /// Takes out a function without a body, as in `@NSManaged public func addToOrders(_ value: Order)`, with all of its
    /// attributes. Tells whether there was one.
    fn remove_function_without_body(&mut self, first_index: usize, next_index: usize) -> bool {
        // Check every attribute in declaration order.
        let mut has_no_body = EXTERNAL_FUNCTION_ATTRIBUTES.contains(&self.text(first_index));
        let mut name_index = next_index;
        while self.kind(name_index) == Some(TokenKind::Attribute) {
            if name_index - next_index >= MAXIMUM_TYPE_ATTRIBUTES * 16 {
                return false;
            }
            // Advance past this attribute and its arguments.
            has_no_body |= EXTERNAL_FUNCTION_ATTRIBUTES.contains(&self.text(name_index));
            name_index = self.find_last_argument(name_index) + 1;
        }

        // leave every other function as it is
        if !has_no_body {
            return false;
        }

        // find the function after its modifiers
        while FUNCTION_MODIFIERS.contains(&self.text(name_index)) {
            name_index += 1;
        }
        if self.text(name_index) != "func" {
            return false;
        }

        // pass over the type arguments
        let mut parameter_index = name_index + 2;
        while !matches!(self.text(parameter_index), "(" | "{" | "") {
            parameter_index += 1;
        }
        let Some(mut last_index) = self.find_closing_bracket(parameter_index) else {
            return false;
        };

        // the type after an arrow ends with its line. a function that C calls has a body
        while !self.is_line_start(last_index + 1) && self.text(last_index + 1) != "{" {
            last_index += 1;
        }
        if self.text(last_index + 1) == "{" {
            return false;
        }

        // take out the attributes and the function
        self.blank(first_index, last_index);
        true
    }

    /// Turns a regular expression into a string of its length. The signs inside mean nothing to the grammar.
    pub(super) fn fix_pattern(&mut self, index: usize) {
        let CodeToken { start, end, .. } = self.code_tokens[index];
        if end - start < 3 {
            return;
        }

        // Preserve line breaks when replacing a multiline pattern with an empty list.
        let is_multiline = self.source_text[start..end].contains('\n');
        let (first_sign, inner_sign, last_sign) = if is_multiline {
            (b'[', b' ', b']')
        } else {
            (b'"', b'_', b'"')
        };

        // write the inner signs first and the two outer ones over them
        self.fill(start, end, inner_sign);
        self.fill(start, start + 1, first_sign);
        self.fill(end - 1, end, last_sign);
    }
}
