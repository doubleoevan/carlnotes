//! Says how the walk reads each kind of node in the Ruby grammar. The walk finds a node's kind by the number that the
//! grammar gives it, because a comparison of names for each node of a large read costs seconds.

use std::sync::LazyLock;

use tree_sitter::Node;

use crate::language::SyntaxLanguage;

/// Says how the walk reads a node.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(super) enum RubyKind {
    // the nodes that say nothing, and broken code, which the walk goes into
    /// Marks a token that the grammar gives no name, such as a keyword or a bracket, and code that names nothing.
    Token,
    /// Marks a comment.
    Comment,
    /// Marks code that the grammar could not read.
    Broken,

    // names and literals, which the walk reads without going into them
    /// Marks a name in lower case: a variable, or a method that the code calls with no argument.
    Identifier,
    /// Marks a constant with one part.
    Constant,
    /// Marks a variable of an object or a class, such as `@rental`.
    InstanceVariable,
    /// Marks a variable of the whole program, such as `$redis`.
    GlobalVariable,
    /// Marks `self`.
    OwnObject,
    /// Marks `true`.
    TrueWord,
    /// Marks a number, `false` or `nil`.
    Literal,
    /// Marks `__FILE__`.
    OwnPath,
    /// Marks a symbol such as `:total` and the name of an argument.
    Symbol,
    /// Marks an item of `%w[]` or `%i[]`.
    BareText,
    /// Marks the words of a text between its values.
    TextPart,
    /// Marks the sign that a text starts on the next line, such as `<<~SQL`.
    HeredocStart,

    // values that are made of others
    /// Marks a constant after another one, such as `Billing::Invoice`.
    ScopedConstant,
    /// Marks a text or a symbol in quotes.
    Text,
    /// Marks the lines of a text that a `<<~SQL` starts.
    HeredocBody,
    /// Marks a value inside a text.
    Interpolation,
    /// Marks two texts that follow each other.
    ChainedText,
    /// Marks a command in backticks.
    ShellCommand,
    /// Marks a list of words such as `%w[open closed]`.
    TextList,
    /// Marks an array.
    Array,
    /// Marks a hash.
    Hash,
    /// Marks a key with its value.
    Pair,
    /// Marks an operation with two sides.
    Binary,
    /// Marks an operation with one side and a pattern in slashes.
    Operation,
    /// Marks a range such as `1..5`.
    Range,
    /// Marks `a ? b : c`.
    Conditional,
    /// Marks a value with a `rescue` after it.
    RescueModifier,
    /// Marks an item that the code reads by its key.
    ElementRead,
    /// Marks a node whose value is the one inside it.
    Wrapper,

    // declarations
    /// Marks a class.
    Class,
    /// Marks a module.
    Module,
    /// Marks `class << self`.
    SingletonClass,
    /// Marks a method.
    Method,
    /// Marks a method that the code declares on an object, such as `def self.open`.
    SingletonMethod,
    /// Marks `alias`.
    Alias,
    /// Marks the parameters of a method or a block.
    Parameters,
    /// Marks a parameter with a default value.
    OptionalParameter,
    /// Marks a parameter with a label.
    KeywordParameter,
    /// Marks a parameter that takes every other argument.
    SplatParameter,
    /// Marks a parameter that takes the block.
    BlockParameter,
    /// Marks parameters in brackets, which take the items of one argument.
    DestructuredParameter,

    // code
    /// Marks the statements of a file, a type, a method, a block or a branch.
    Body,
    /// Marks the code of an `else`.
    Else,
    /// Marks the code of an `ensure`.
    Ensure,
    /// Marks a `rescue` with its code.
    Rescue,
    /// Marks the variable of a `rescue`.
    ExceptionVariable,
    /// Marks `if`, `unless` and `elsif`.
    If,
    /// Marks an `if` or an `unless` after its code.
    IfModifier,
    /// Marks `while` and `until`.
    While,
    /// Marks a `while` or an `until` after its code.
    WhileModifier,
    /// Marks `for`.
    For,
    /// Marks `case`.
    Case,
    /// Marks one branch of a `case`.
    When,
    /// Marks a pattern, which gives its names their values.
    Pattern,
    /// Marks a block of code that a call gets.
    Block,
    /// Marks `->(rental) { … }`.
    Lambda,
    /// Marks a call.
    Call,
    /// Marks a `super` with no arguments of its own.
    ParentCall,
    /// Marks the arguments of a call.
    Arguments,
    /// Marks a list whose items become the arguments of a call, such as `*names`.
    Splat,
    /// Marks a method or a block that a call gets as its block, such as `&:total`.
    BlockArgument,
    /// Marks `return`.
    Return,
    /// Marks `yield`, which runs the block of the method.
    Yield,
    /// Marks an assignment.
    Assignment,
    /// Marks an assignment such as `total += 1`.
    OperatorAssignment,
    /// Marks the names on the left side of an assignment.
    AssignmentTargets,
    /// Marks any other node. The walk only reads its children.
    Other,
}

/// Lists the grammar's names of the kinds that the walk tells apart.
const RUBY_KIND_NAMES: &[(&str, RubyKind)] = &[
    ("comment", RubyKind::Comment),
    ("identifier", RubyKind::Identifier),
    ("constant", RubyKind::Constant),
    ("instance_variable", RubyKind::InstanceVariable),
    ("class_variable", RubyKind::InstanceVariable),
    ("global_variable", RubyKind::GlobalVariable),
    ("self", RubyKind::OwnObject),
    ("true", RubyKind::TrueWord),
    ("false", RubyKind::Literal),
    ("nil", RubyKind::Literal),
    ("integer", RubyKind::Literal),
    ("float", RubyKind::Literal),
    ("complex", RubyKind::Literal),
    ("rational", RubyKind::Literal),
    ("character", RubyKind::Literal),
    ("line", RubyKind::Literal),
    ("encoding", RubyKind::Literal),
    ("file", RubyKind::OwnPath),
    ("simple_symbol", RubyKind::Symbol),
    ("hash_key_symbol", RubyKind::Symbol),
    ("bare_string", RubyKind::BareText),
    ("bare_symbol", RubyKind::BareText),
    ("string_content", RubyKind::TextPart),
    ("escape_sequence", RubyKind::TextPart),
    ("heredoc_content", RubyKind::TextPart),
    ("heredoc_beginning", RubyKind::HeredocStart),
    // name the values
    ("scope_resolution", RubyKind::ScopedConstant),
    ("string", RubyKind::Text),
    ("delimited_symbol", RubyKind::Text),
    ("heredoc_body", RubyKind::HeredocBody),
    ("interpolation", RubyKind::Interpolation),
    ("chained_string", RubyKind::ChainedText),
    ("subshell", RubyKind::ShellCommand),
    ("string_array", RubyKind::TextList),
    ("symbol_array", RubyKind::TextList),
    ("array", RubyKind::Array),
    ("right_assignment_list", RubyKind::Array),
    ("hash", RubyKind::Hash),
    ("pair", RubyKind::Pair),
    ("binary", RubyKind::Binary),
    ("unary", RubyKind::Operation),
    ("regex", RubyKind::Operation),
    ("range", RubyKind::Range),
    ("conditional", RubyKind::Conditional),
    ("rescue_modifier", RubyKind::RescueModifier),
    ("element_reference", RubyKind::ElementRead),
    ("in", RubyKind::Wrapper),
    ("superclass", RubyKind::Wrapper),
    // name the declarations
    ("class", RubyKind::Class),
    ("module", RubyKind::Module),
    ("singleton_class", RubyKind::SingletonClass),
    ("method", RubyKind::Method),
    ("singleton_method", RubyKind::SingletonMethod),
    ("alias", RubyKind::Alias),
    ("method_parameters", RubyKind::Parameters),
    ("lambda_parameters", RubyKind::Parameters),
    ("block_parameters", RubyKind::Parameters),
    ("optional_parameter", RubyKind::OptionalParameter),
    ("keyword_parameter", RubyKind::KeywordParameter),
    ("splat_parameter", RubyKind::SplatParameter),
    ("hash_splat_parameter", RubyKind::SplatParameter),
    ("block_parameter", RubyKind::BlockParameter),
    ("destructured_parameter", RubyKind::DestructuredParameter),
    // name the code
    ("program", RubyKind::Body),
    ("body_statement", RubyKind::Body),
    ("block_body", RubyKind::Body),
    ("then", RubyKind::Body),
    ("do", RubyKind::Body),
    ("begin", RubyKind::Body),
    ("parenthesized_statements", RubyKind::Body),
    ("begin_block", RubyKind::Body),
    ("end_block", RubyKind::Body),
    ("else", RubyKind::Else),
    ("ensure", RubyKind::Ensure),
    ("rescue", RubyKind::Rescue),
    ("exception_variable", RubyKind::ExceptionVariable),
    ("if", RubyKind::If),
    ("unless", RubyKind::If),
    ("elsif", RubyKind::If),
    ("if_modifier", RubyKind::IfModifier),
    ("unless_modifier", RubyKind::IfModifier),
    ("while", RubyKind::While),
    ("until", RubyKind::While),
    ("while_modifier", RubyKind::WhileModifier),
    ("until_modifier", RubyKind::WhileModifier),
    ("for", RubyKind::For),
    ("case", RubyKind::Case),
    ("case_match", RubyKind::Case),
    ("when", RubyKind::When),
    ("in_clause", RubyKind::When),
    // name the patterns, the blocks, the calls and the assignments
    ("alternative_pattern", RubyKind::Pattern),
    ("array_pattern", RubyKind::Pattern),
    ("as_pattern", RubyKind::Pattern),
    ("find_pattern", RubyKind::Pattern),
    ("hash_pattern", RubyKind::Pattern),
    ("keyword_pattern", RubyKind::Pattern),
    ("parenthesized_pattern", RubyKind::Pattern),
    ("block", RubyKind::Block),
    ("do_block", RubyKind::Block),
    ("lambda", RubyKind::Lambda),
    ("call", RubyKind::Call),
    ("super", RubyKind::ParentCall),
    ("argument_list", RubyKind::Arguments),
    ("splat_argument", RubyKind::Splat),
    ("hash_splat_argument", RubyKind::Splat),
    ("block_argument", RubyKind::BlockArgument),
    ("return", RubyKind::Return),
    ("yield", RubyKind::Yield),
    ("assignment", RubyKind::Assignment),
    ("operator_assignment", RubyKind::OperatorAssignment),
    ("left_assignment_list", RubyKind::AssignmentTargets),
    ("destructured_left_assignment", RubyKind::AssignmentTargets),
    ("rest_assignment", RubyKind::AssignmentTargets),
    ("heredoc_end", RubyKind::Token),
    ("operator", RubyKind::Token),
    ("setter", RubyKind::Token),
    ("undef", RubyKind::Token),
    ("uninterpreted", RubyKind::Token),
];

/// Holds how the walk reads each kind, by the kind's number.
static KINDS_BY_NUMBER: LazyLock<Vec<RubyKind>> = LazyLock::new(|| {
    let parser_language = SyntaxLanguage::Ruby.to_parser_language();
    let kind_count = u16::try_from(parser_language.node_kind_count()).unwrap_or(u16::MAX);

    // pass over the marks and the words that no node of its own names
    let to_kind = |kind_number| match parser_language.node_kind_for_id(kind_number) {
        Some(kind_name) if parser_language.node_kind_is_named(kind_number) => {
            let mut kind_names = RUBY_KIND_NAMES.iter();
            let known_kind = kind_names.find(|(known_name, _)| *known_name == kind_name);
            known_kind.map_or(RubyKind::Other, |(_, ruby_kind)| *ruby_kind)
        }
        _ => RubyKind::Token,
    };
    (0..kind_count).map(to_kind).collect()
});

/// Holds the numbers of the fields that the walk asks a node for.
pub(super) static RUBY_FIELDS: LazyLock<RubyFields> = LazyLock::new(|| {
    let parser_language = SyntaxLanguage::Ruby.to_parser_language();
    let to_field_number = |field_name| parser_language.field_id_for_name(field_name).map_or(0, u16::from);
    RubyFields {
        name: to_field_number("name"),
        superclass: to_field_number("superclass"),
        object: to_field_number("object"),
        receiver: to_field_number("receiver"),
        method: to_field_number("method"),
        parameters: to_field_number("parameters"),
        arguments: to_field_number("arguments"),
        block: to_field_number("block"),
        body: to_field_number("body"),
        condition: to_field_number("condition"),
        alternative: to_field_number("alternative"),
        pattern: to_field_number("pattern"),
        key: to_field_number("key"),
        value: to_field_number("value"),
        left: to_field_number("left"),
        right: to_field_number("right"),
        operator: to_field_number("operator"),
    }
});

/// Holds the numbers of the fields that the walk asks a node for. A comparison of names costs more.
pub(super) struct RubyFields {
    /// Marks the name of a declaration, the new name of an alias and the last part of a constant.
    pub name: u16,
    /// Marks the parent of a class.
    pub superclass: u16,
    /// Marks the object of `def self.open` and the list of `rentals[0]`.
    pub object: u16,
    /// Marks the object before the dot of a call.
    pub receiver: u16,
    /// Marks the name of a called method.
    pub method: u16,
    /// Marks the parameters of a method or a block.
    pub parameters: u16,
    /// Marks the arguments of a call.
    pub arguments: u16,
    /// Marks the block of a call.
    pub block: u16,
    /// Marks the code of a declaration, a loop or a block.
    pub body: u16,
    /// Marks the condition of an `if` or a loop.
    pub condition: u16,
    /// Marks the `else` or the `elsif` of an `if`, and the last value of `a ? b : c`.
    pub alternative: u16,
    /// Marks the names that a loop or a branch gives their values.
    pub pattern: u16,
    /// Marks the key of a pair.
    pub key: u16,
    /// Marks the value of a pair, a parameter, a loop or a `case`.
    pub value: u16,
    /// Marks what an assignment sets and the first side of an operation.
    pub left: u16,
    /// Marks the value of an assignment and the second side of an operation.
    pub right: u16,
    /// Marks the sign of an operation.
    pub operator: u16,
}

/// Returns a node's child by the field's number.
pub(super) fn to_field(syntax_node: Node<'_>, field_number: u16) -> Option<Node<'_>> {
    syntax_node.child_by_field_id(field_number)
}

/// Says how the walk reads a node.
pub(super) fn to_ruby_kind(syntax_node: Node<'_>) -> RubyKind {
    let kind_number = usize::from(syntax_node.kind_id());
    KINDS_BY_NUMBER.get(kind_number).copied().unwrap_or(RubyKind::Broken)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_every_field_and_kind() {
        // a name that the grammar does not know would match nothing
        let RubyFields {
            name,
            superclass,
            object,
            receiver,
            method,
            parameters,
            arguments,
            block,
            body,
            condition,
            alternative,
            pattern,
            key,
            value,
            left,
            right,
            operator,
        } = &*RUBY_FIELDS;
        let field_numbers = [
            name,
            superclass,
            object,
            receiver,
            method,
            parameters,
            arguments,
            block,
            body,
            condition,
            alternative,
            pattern,
            key,
            value,
            left,
            right,
            operator,
        ];
        assert!(field_numbers.into_iter().all(|field_number| *field_number > 0));

        // every kind that the walk tells apart stands for a node of the grammar
        let parser_language = SyntaxLanguage::Ruby.to_parser_language();
        for (kind_name, _) in RUBY_KIND_NAMES {
            assert!(parser_language.id_for_node_kind(kind_name, true) > 0, "{kind_name}");
        }
    }
}
