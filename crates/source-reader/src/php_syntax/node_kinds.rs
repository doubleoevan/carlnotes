//! Says how the walk reads each kind of node in the PHP grammar. The walk finds a node's kind by the number that the
//! grammar gives it, because a comparison of names for each node of a large read costs seconds.

use std::num::NonZeroU16;
use std::sync::LazyLock;

use tree_sitter::Node;

use crate::language::SyntaxLanguage;

/// Says how the walk reads a node.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(super) enum PhpKind {
    // the nodes where the walk stops, and broken code, which it goes into
    /// Marks a token that the grammar gives no name, such as a keyword or a bracket.
    Token,
    /// Marks a comment.
    Comment,
    /// Marks code that the grammar could not read.
    Broken,
    /// Marks a node with nothing to read in it.
    Leaf,
    /// Marks the tag that opens a block of PHP.
    OpeningTag,
    /// Marks a name with one part.
    Name,
    /// Marks a name with several parts.
    LongName,
    /// Marks `self`, `static` or `parent` before `::`.
    OwnScope,
    /// Marks a variable.
    Variable,
    /// Marks a text with no variable in it.
    Text,
    /// Marks the known part of a text that holds variables.
    TextPart,
    /// Marks a whole number.
    Number,
    /// Marks a value that cannot change, such as `null`.
    Constant,
    /// Marks the type of a parameter, a property or a returned value.
    WrittenType,
    /// Marks the type of a cast.
    CastType,
    /// Marks the `...` of a call that only names its function.
    CallableMark,

    // names and declarations
    /// Marks a `namespace` statement or block.
    Namespace,
    /// Marks a `use` statement that imports names.
    Imports,
    /// Marks a class.
    Class,
    /// Marks an interface.
    Interface,
    /// Marks a trait.
    Trait,
    /// Marks an enum.
    Enum,
    /// Marks a class with no name.
    AnonymousClass,
    /// Marks the parents of a type.
    Parents,
    /// Marks the interfaces of a type.
    Interfaces,
    /// Marks the traits that a type uses.
    UsedTraits,
    /// Marks a method.
    Method,
    /// Marks a function.
    Function,
    /// Marks a parameter.
    Parameter,
    /// Marks a parameter of a constructor that declares a property.
    PromotedParameter,
    /// Marks a statement that declares properties.
    Properties,
    /// Marks one property of such a statement.
    Property,
    /// Marks one constant of a `const` statement.
    ConstantElement,
    /// Marks a case of an enum.
    EnumCase,
    /// Marks an attribute.
    Attribute,

    // statements
    /// Marks a statement that holds one expression.
    ExpressionStatement,
    /// Marks an `echo`, a `print` or an `exit`.
    Echo,
    /// Marks a `return`.
    Return,
    /// Marks an `if`.
    If,
    /// Marks the code of a branch that may not run.
    Branch,
    /// Marks a `catch`.
    Catch,
    /// Marks a `foreach`.
    Foreach,
    /// Marks a `for`.
    For,
    /// Marks a `while` or a `do`.
    While,
    /// Marks a `global` statement or a variable of a `static` one.
    SharedVariables,

    // values
    /// Marks an assignment.
    Assignment,
    /// Marks an assignment with an operator, such as `.=`.
    OperatorAssignment,
    /// Marks two values with an operator between them.
    Binary,
    /// Marks an operator with one value, whose result is a number or a truth value.
    Unary,
    /// Marks a cast.
    Cast,
    /// Marks `a ? b : c`.
    Conditional,
    /// Marks a `match`.
    Match,
    /// Marks the arms of a `match`.
    MatchArms,
    /// Marks a node that has the value of its last child, such as a value in brackets.
    Wrapper,
    /// Marks a text that holds variables.
    MixedText,
    /// Marks a command in backticks.
    ShellCommand,
    /// Marks an array.
    Array,
    /// Marks an item of an array.
    ArrayItem,
    /// Marks a list of variables that an assignment fills.
    ListPattern,
    /// Marks a key and a value of a `foreach`.
    KeyAndValue,
    /// Marks a list that a call or an array spreads.
    Spread,
    /// Marks the value at one index of an array.
    Subscript,
    /// Marks a property of an object.
    MemberRead,
    /// Marks a property of a class.
    StaticRead,
    /// Marks a constant of a class.
    ClassConstant,
    /// Marks a call of an object's method.
    MemberCall,
    /// Marks a call of a class's method.
    StaticCall,
    /// Marks a call of a function.
    FunctionCall,
    /// Marks the creation of an object.
    New,
    /// Marks the arguments of a call.
    Arguments,
    /// Marks values with commas between them.
    Sequence,
    /// Marks one argument.
    Argument,
    /// Marks a closure with a body.
    Closure,
    /// Marks the variables that a closure takes from the code around it.
    CapturedVariables,
    /// Marks a closure with one expression.
    ArrowFunction,
    /// Marks a `require` or an `include`.
    Include,
    /// Marks any other node. The walk only reads its children.
    Other,
}

/// Holds how the walk reads each kind, by the kind's number.
static KINDS_BY_NUMBER: LazyLock<Vec<PhpKind>> = LazyLock::new(|| {
    let parser_language = SyntaxLanguage::Php.to_parser_language();
    let kind_count = u16::try_from(parser_language.node_kind_count()).unwrap_or(u16::MAX);
    let to_kind = |kind_number| match parser_language.node_kind_for_id(kind_number) {
        Some(kind_name) if parser_language.node_kind_is_named(kind_number) => to_kind_by_name(kind_name),
        _ => PhpKind::Token,
    };
    (0..kind_count).map(to_kind).collect()
});

/// Holds the numbers of the fields that the walk asks a node for.
pub(super) static PHP_FIELDS: LazyLock<PhpFields> = LazyLock::new(|| {
    let parser_language = SyntaxLanguage::Php.to_parser_language();
    PhpFields {
        name: parser_language.field_id_for_name("name"),
        object: parser_language.field_id_for_name("object"),
        operator: parser_language.field_id_for_name("operator"),
        initialize: parser_language.field_id_for_name("initialize"),
        body: parser_language.field_id_for_name("body"),
    }
});

/// Holds the numbers of the fields that the walk asks a node for. A comparison of names costs more.
pub(super) struct PhpFields {
    /// Marks the name of a declaration, of a called method or of a property.
    pub name: Option<NonZeroU16>,
    /// Marks the object before `->`.
    pub object: Option<NonZeroU16>,
    /// Marks the operator between two values.
    pub operator: Option<NonZeroU16>,
    /// Marks the first part of a `for`.
    pub initialize: Option<NonZeroU16>,
    /// Marks the code of a function or the code that a loop repeats.
    pub body: Option<NonZeroU16>,
}

/// Returns a node's child by the field's number.
pub(super) fn to_field(syntax_node: Node<'_>, field_number: Option<NonZeroU16>) -> Option<Node<'_>> {
    syntax_node.child_by_field_id(field_number?.get())
}

/// Says how the walk reads a node.
pub(super) fn to_php_kind(syntax_node: Node<'_>) -> PhpKind {
    let kind_number = usize::from(syntax_node.kind_id());
    KINDS_BY_NUMBER.get(kind_number).copied().unwrap_or(PhpKind::Broken)
}

/// Says how the walk reads a node by the grammar's name of its kind.
fn to_kind_by_name(kind_name: &str) -> PhpKind {
    match kind_name {
        "comment" => PhpKind::Comment,
        // names, literals and types
        "name" => PhpKind::Name,
        "qualified_name" | "relative_name" => PhpKind::LongName,
        "relative_scope" => PhpKind::OwnScope,
        "variable_name" => PhpKind::Variable,
        "string" | "nowdoc" => PhpKind::Text,
        "string_content" | "escape_sequence" => PhpKind::TextPart,
        "integer" => PhpKind::Number,
        "float" | "boolean" | "null" => PhpKind::Constant,
        "named_type"
        | "optional_type"
        | "union_type"
        | "intersection_type"
        | "disjunctive_normal_form_type"
        | "primitive_type"
        | "bottom_type"
        | "type_list" => PhpKind::WrittenType,
        "cast_type" => PhpKind::CastType,
        "variadic_placeholder" => PhpKind::CallableMark,
        // namespaces, types and their members
        "namespace_definition" => PhpKind::Namespace,
        "namespace_use_declaration" => PhpKind::Imports,
        "class_declaration" => PhpKind::Class,
        "interface_declaration" => PhpKind::Interface,
        "trait_declaration" => PhpKind::Trait,
        "enum_declaration" => PhpKind::Enum,
        "anonymous_class" => PhpKind::AnonymousClass,
        "base_clause" => PhpKind::Parents,
        "class_interface_clause" => PhpKind::Interfaces,
        "use_declaration" => PhpKind::UsedTraits,
        "method_declaration" => PhpKind::Method,
        "function_definition" => PhpKind::Function,
        "simple_parameter" | "variadic_parameter" => PhpKind::Parameter,
        "property_promotion_parameter" => PhpKind::PromotedParameter,
        "property_declaration" => PhpKind::Properties,
        "property_element" => PhpKind::Property,
        "const_element" => PhpKind::ConstantElement,
        "enum_case" => PhpKind::EnumCase,
        "attribute" => PhpKind::Attribute,
        _ => to_code_kind(kind_name),
    }
}

/// Says how the walk reads a statement or a value.
fn to_code_kind(kind_name: &str) -> PhpKind {
    match kind_name {
        "php_tag" => PhpKind::OpeningTag,
        // statements
        "expression_statement" => PhpKind::ExpressionStatement,
        "echo_statement" | "print_intrinsic" | "exit_statement" => PhpKind::Echo,
        "return_statement" => PhpKind::Return,
        "if_statement" => PhpKind::If,
        "else_clause" | "else_if_clause" | "case_statement" | "default_statement" => PhpKind::Branch,
        "catch_clause" => PhpKind::Catch,
        "foreach_statement" => PhpKind::Foreach,
        "for_statement" => PhpKind::For,
        "while_statement" | "do_statement" => PhpKind::While,
        "global_declaration" | "static_variable_declaration" => PhpKind::SharedVariables,
        // values with an operator
        "assignment_expression" | "reference_assignment_expression" => PhpKind::Assignment,
        "augmented_assignment_expression" => PhpKind::OperatorAssignment,
        "binary_expression" => PhpKind::Binary,
        "unary_op_expression" | "update_expression" => PhpKind::Unary,
        "cast_expression" => PhpKind::Cast,
        "conditional_expression" => PhpKind::Conditional,
        "match_expression" => PhpKind::Match,
        "match_block" => PhpKind::MatchArms,
        "parenthesized_expression"
        | "error_suppression_expression"
        | "clone_expression"
        | "match_conditional_expression"
        | "match_default_expression"
        | "heredoc"
        | "by_ref" => PhpKind::Wrapper,
        // texts and arrays
        "encapsed_string" | "heredoc_body" => PhpKind::MixedText,
        "shell_command_expression" => PhpKind::ShellCommand,
        "array_creation_expression" => PhpKind::Array,
        "array_element_initializer" => PhpKind::ArrayItem,
        "list_literal" => PhpKind::ListPattern,
        "pair" => PhpKind::KeyAndValue,
        "variadic_unpacking" => PhpKind::Spread,
        "subscript_expression" => PhpKind::Subscript,
        // reads and calls
        "member_access_expression" | "nullsafe_member_access_expression" => PhpKind::MemberRead,
        "scoped_property_access_expression" => PhpKind::StaticRead,
        "class_constant_access_expression" => PhpKind::ClassConstant,
        "member_call_expression" | "nullsafe_member_call_expression" => PhpKind::MemberCall,
        "scoped_call_expression" => PhpKind::StaticCall,
        "function_call_expression" => PhpKind::FunctionCall,
        "object_creation_expression" => PhpKind::New,
        "arguments" => PhpKind::Arguments,
        "sequence_expression" => PhpKind::Sequence,
        "argument" => PhpKind::Argument,
        "anonymous_function" => PhpKind::Closure,
        "anonymous_function_use_clause" => PhpKind::CapturedVariables,
        "arrow_function" => PhpKind::ArrowFunction,
        "include_expression" | "include_once_expression" | "require_expression" | "require_once_expression" => {
            PhpKind::Include
        }
        // a modifier or a mark, with nothing to read in it
        "namespace_name"
        | "heredoc_start"
        | "heredoc_end"
        | "visibility_modifier"
        | "static_modifier"
        | "abstract_modifier"
        | "final_modifier"
        | "readonly_modifier"
        | "var_modifier"
        | "reference_modifier"
        | "argument_placeholder"
        | "php_end_tag"
        | "text" => PhpKind::Leaf,
        _ => PhpKind::Other,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_every_field_and_kind() {
        // a name that the grammar does not know would match nothing
        for field_number in [
            PHP_FIELDS.name,
            PHP_FIELDS.object,
            PHP_FIELDS.operator,
            PHP_FIELDS.initialize,
            PHP_FIELDS.body,
        ] {
            assert!(field_number.is_some());
        }

        // every kind that the walk tells apart stands for a node of the grammar
        let known_kinds = &*KINDS_BY_NUMBER;
        for kind_number in PhpKind::Token as u8..=PhpKind::Other as u8 {
            let is_known_kind = known_kinds.iter().any(|known_kind| *known_kind as u8 == kind_number);
            assert!(
                is_known_kind || kind_number == PhpKind::Broken as u8,
                "kind {kind_number}"
            );
        }
    }
}
