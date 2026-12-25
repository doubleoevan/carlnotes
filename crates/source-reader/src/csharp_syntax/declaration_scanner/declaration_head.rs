//! Reads the start of one C# declaration, up to its braces or its semicolon: what it declares and under which name.

use crate::csharp_syntax::declaration_scanner::code_tokens::CodeToken;

/// Lists the words that can stand before the word `class` and before the type of a member.
const DECLARATION_MODIFIERS: [&str; 17] = [
    "abstract",
    "async",
    "extern",
    "internal",
    "new",
    "override",
    "private",
    "protected",
    "public",
    "readonly",
    "ref",
    "required",
    "sealed",
    "static",
    "unsafe",
    "virtual",
    "volatile",
];

/// Lists the words that can stand before the word `this` of an extension method.
const PARAMETER_MODIFIERS: [&str; 4] = ["in", "readonly", "ref", "scoped"];

/// Says what a declaration is, as far as the scan has read it.
#[derive(Clone, Copy, Debug, Default, Eq, PartialEq)]
pub(super) enum HeadKind {
    /// Has only modifiers and attributes so far.
    #[default]
    Start,
    /// Names a namespace.
    Namespace,
    /// Declares a class, a struct, a record or an interface.
    Type,
    /// Declares an enum. Its braces hold no declaration.
    Enum,
    /// Can declare a union. Only a list of types after the name makes it one.
    Union,
    /// Declares a delegate. Its name comes after the type that it returns.
    Delegate,
    /// Opens a block of extension members.
    ExtensionBlock,
    /// Declares a using that counts in the whole project.
    GlobalUsing,
    /// Declares an operator. The signs of its name say nothing.
    Operator,
    /// Declares another member, or is a statement outside every type.
    Member,
    /// Holds a value, which goes on up to a semicolon.
    Value,
}

/// Holds the start of the declaration at the position of the scan.
#[derive(Debug, Default)]
pub(super) struct DeclarationHead<'source> {
    /// Says what the declaration is.
    pub(super) kind: HeadKind,
    /// Holds the name, or the last word that can be the name.
    pub(super) name: &'source str,
    /// Counts the type parameters after the name.
    pub(super) type_parameter_count: usize,
    /// Holds the name of a namespace with its dots.
    pub(super) namespace_name: String,
    /// Marks the first byte of a using that counts in the whole project.
    pub(super) using_start: Option<usize>,
    /// Marks one part of a type that other files can continue.
    pub(super) is_partial: bool,
    /// Marks a type that only its own file can use.
    pub(super) is_file_local_type: bool,
    /// Says whether the first parameter is the value that a method extends.
    pub(super) is_extension_method: bool,
    /// Counts the open parentheses and square brackets.
    pub(super) open_bracket_count: usize,
    /// Counts the open angle brackets.
    angle_count: usize,
    /// Marks a name that no later word replaces.
    is_name_complete: bool,
    /// Says whether the scan stands at the start of the first parameter.
    is_first_parameter: bool,
}

impl<'source> DeclarationHead<'source> {
    /// Says whether the declaration goes on after braces, as a field does after the braces of its value.
    pub(super) fn can_continue_after_braces(&self) -> bool {
        self.open_bracket_count > 0 || self.kind == HeadKind::Value
    }

    /// Reads the next word or punctuation mark of the declaration.
    pub(super) fn read_token(&mut self, code_token: CodeToken<'source>) {
        if code_token.is_punctuation() {
            self.read_punctuation(code_token.text);
        } else {
            self.read_word(code_token);
        }
    }

    /// Reads a word. Outside brackets it says what the declaration is or how it is named.
    fn read_word(&mut self, code_token: CodeToken<'source>) {
        // the first parameter of an extension method starts with the word `this`
        let word_text = code_token.text;
        if self.is_first_parameter && self.open_bracket_count == 1 {
            self.is_extension_method = word_text == "this";
            self.is_first_parameter = PARAMETER_MODIFIERS.contains(&word_text);
        }

        // a word inside brackets or after the name says nothing about the declaration
        if self.open_bracket_count > 0 || self.angle_count > 0 || self.is_name_complete {
            return;
        }
        match self.kind {
            HeadKind::Start => self.read_first_word(code_token),
            HeadKind::Namespace => self.namespace_name.push_str(word_text),
            HeadKind::GlobalUsing | HeadKind::Value => {}
            _ => match word_text {
                // a constraint can name the word `class` too
                "where" => self.is_name_complete = true,
                "operator" => self.kind = HeadKind::Operator,

                // the words of `record struct` name no type
                "class" | "struct" => {}
                _ => self.set_declared_name(word_text),
            },
        }
    }

    /// Reads a word after nothing but modifiers.
    fn read_first_word(&mut self, code_token: CodeToken<'source>) {
        match code_token.text {
            "partial" => self.is_partial = true,
            "file" => self.is_file_local_type = true,
            "global" => self.using_start = Some(code_token.start),
            "using" if self.using_start.is_some() => self.kind = HeadKind::GlobalUsing,
            "namespace" => self.kind = HeadKind::Namespace,
            "class" | "interface" | "record" | "struct" => self.kind = HeadKind::Type,
            "enum" => self.kind = HeadKind::Enum,
            "union" => self.kind = HeadKind::Union,
            "delegate" => self.kind = HeadKind::Delegate,
            "extension" => self.kind = HeadKind::ExtensionBlock,
            modifier_word if DECLARATION_MODIFIERS.contains(&modifier_word) => {}
            first_word => {
                self.kind = HeadKind::Member;
                self.set_declared_name(first_word);
            }
        }
    }

    /// Keeps a word as the name until a later word replaces it.
    fn set_declared_name(&mut self, name_word: &'source str) {
        self.name = name_word;
        self.type_parameter_count = 0;
        if self.kind == HeadKind::ExtensionBlock {
            // a type can have the name `extension` too
            self.kind = HeadKind::Member;
        }
    }

    /// Reads a punctuation mark.
    fn read_punctuation(&mut self, punctuation_text: &str) {
        match punctuation_text {
            "(" | "[" => {
                if punctuation_text == "(" && self.can_start_parameters() {
                    self.start_parameters();
                }
                self.open_bracket_count += 1;
            }
            ")" | "]" => {
                self.open_bracket_count = self.open_bracket_count.saturating_sub(1);
                self.is_first_parameter &= self.open_bracket_count > 0;
            }
            _ if self.open_bracket_count > 0 => {}
            "." if self.kind == HeadKind::Namespace => self.namespace_name.push('.'),
            _ if matches!(
                self.kind,
                HeadKind::GlobalUsing | HeadKind::Namespace | HeadKind::Operator | HeadKind::Value
            ) => {}
            "=" => self.kind = HeadKind::Value,
            _ if self.is_name_complete => {}

            // a base type follows the name
            ":" => self.is_name_complete = true,

            // a pointer to a function is the type of a member
            "*" if self.kind == HeadKind::Delegate && self.name.is_empty() => self.kind = HeadKind::Member,
            "<" => {
                self.angle_count += 1;
                self.type_parameter_count = self.type_parameter_count.max(1);
            }
            ">" => self.angle_count = self.angle_count.saturating_sub(1),
            "," if self.angle_count == 1 => self.type_parameter_count += 1,
            _ => {}
        }
    }

    /// Says whether parentheses at the position of the scan hold the parameters of the declaration.
    fn can_start_parameters(&self) -> bool {
        let is_after_declared_name = self.open_bracket_count == 0 && self.angle_count == 0 && !self.name.is_empty();
        is_after_declared_name && !self.is_name_complete && self.kind != HeadKind::Value
    }

    /// Enters the parentheses after the name.
    fn start_parameters(&mut self) {
        self.is_name_complete = true;
        self.is_first_parameter = true;

        // the parentheses of a union hold its types
        if self.kind == HeadKind::Union {
            self.kind = HeadKind::Type;
        }
    }
}
