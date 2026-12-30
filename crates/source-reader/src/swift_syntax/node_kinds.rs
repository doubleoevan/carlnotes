//! Says how the walk of a Swift file reads each kind of node. The walk looks a node's kind and a child's field up by
//! their numbers and never compares their names.

// the names that the grammar gives each kind
mod node_names;

use std::sync::LazyLock;

use tree_sitter::{Language, Node};

use crate::language::SyntaxLanguage;
use crate::swift_syntax::node_kinds::node_names::{NODE_NAMES, TOKEN_NAMES};

/// Holds the number of a field, which says what a child is to its parent. Zero marks a child with no field.
pub(super) type FieldNumber = u16;

/// Says how the walk reads a node.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(super) enum SwiftKind {
    /// Says nothing to the walk, such as a keyword or a bracket.
    Token,
    /// Starts the value of a name in a condition or in a declaration.
    EqualSign,
    /// Leads the declaration below it.
    Comment,
    /// Has nothing below it that the walk reads, such as a line that starts with `#if` or the name of a type.
    Leaf,
    /// Holds children that belong to the node around it, such as the body of a type.
    Transparent,
    /// Could not be parsed.
    Broken,

    // the parts of a file
    /// Holds the whole file.
    File,
    /// Holds an `import` line.
    Import,

    // the declarations
    /// Declares a class, a struct, an enum or an actor, or extends a type.
    Type,
    /// Declares a protocol.
    Protocol,
    /// Declares a function or a method.
    Function,
    /// Declares an initializer.
    Initializer,
    /// Holds the code that runs before an object goes away.
    Deinitializer,
    /// Declares what the brackets after a value read.
    Subscript,
    /// Declares variables, constants or properties.
    Variables,
    /// Declares one or more cases of an enum.
    EnumCase,
    /// Declares another name for a type.
    TypeAlias,
    /// Names a type that each type of a protocol chooses.
    AssociatedType,

    // the parts of a declaration
    /// Holds the attributes and the words before a declaration, such as `@MainActor public static`.
    Modifiers,
    /// Holds an attribute such as `@MainActor` or `@Published`.
    Attribute,
    /// Holds one parameter of a function with its type.
    Parameter,
    /// Holds the type parameters of a declaration, as in `<Row: Codable>`.
    TypeParameters,
    /// Names a class that a type extends or a protocol that it conforms to.
    Supertype,
    /// Holds the code of a computed property.
    ComputedValue,
    /// Holds the names that a declaration, a loop or a case gives values to.
    Pattern,
    /// Holds the written type after a colon.
    TypeAnnotation,

    // the statements
    /// Holds statements whose names end with it.
    Scope,
    /// Holds the statements that run after an error.
    Catch,
    /// Runs its statements only if its conditions hold.
    If,
    /// Leaves the code around it unless its conditions hold.
    Guard,
    /// Holds a `while` loop.
    While,
    /// Holds a `repeat` loop.
    Repeat,
    /// Holds a `for` loop.
    For,
    /// Gives a value or a name a new value.
    Assignment,

    // the values
    /// Calls a function, a method or a type, or reads an element by its index.
    Call,
    /// Calls a type that has type arguments.
    Construction,
    /// Holds a value that a call gets.
    Argument,
    /// Names the parameter that a value is for.
    ArgumentLabel,
    /// Reads a member of a value.
    Member,
    /// Holds the member's name with its dot.
    MemberName,
    /// Holds a member of the type that the code around it expects, as in `.shared`, or a value after a sign. The value
    /// after a sign belongs to the node around it.
    SignedValue,
    /// Holds a function that is a value.
    Closure,
    /// Holds the parameters of such a function.
    ClosureParameters,
    /// Holds one value that a closure keeps, as in `[weak self]`.
    Capture,
    /// Turns a value into a value of a written type.
    Cast,
    /// Stands for the second value if the first one is missing.
    Coalesce,
    /// Holds one of two values.
    Choice,
    /// Adds two values or joins two texts.
    Sum,
    /// Holds the numbers from one value to another, as in `0..<10`.
    Range,
    /// Puts any other operator between two values, as in `paid && order.isOpen`.
    Operation,
    /// Holds values in parentheses.
    Tuple,
    /// Holds the items of a list, or names the type of the items as in `[Order]()`.
    List,
    /// Holds the entries of a dictionary, or names their types as in `[String: Order]()`.
    Dictionary,
    /// Has the value of the one expression inside it, such as `try` or `await`.
    Wrapper,
    /// Starts the path to a member, as in `\.name`.
    KeyPath,
    /// Holds a macro such as `#Predicate`.
    Macro,
    /// Holds a fixed text, or a text with values inside.
    Text,
    /// Says nothing itself and holds nodes that do.
    Other,

    // the nodes with nothing below them that the walk reads
    /// Holds a simple name.
    Name,
    /// Holds a written type.
    WrittenType,
    /// Holds any other fixed value.
    Literal,
    /// Holds `self`.
    OwnInstance,
    /// Holds `super`.
    BaseInstance,
}

/// Lists the walk's kind of every kind of node, by the kind's number.
static KINDS_BY_NUMBER: LazyLock<Vec<SwiftKind>> = LazyLock::new(|| {
    let parser_language = SyntaxLanguage::Swift.to_parser_language();
    let find_node_kind = |node_names_by_kind: &[(SwiftKind, &[&str])], node_name: &str| {
        let mut listed_node_kinds = node_names_by_kind.iter();
        listed_node_kinds.find_map(|(node_kind, node_names)| node_names.contains(&node_name).then_some(*node_kind))
    };

    // one name can have several numbers, so ask for the name of each number
    let to_kind = |kind_number| match parser_language.node_kind_for_id(kind_number) {
        Some(node_name) if parser_language.node_kind_is_named(kind_number) => {
            find_node_kind(NODE_NAMES, node_name).unwrap_or(SwiftKind::Other)
        }
        Some(token_text) => find_node_kind(TOKEN_NAMES, token_text).unwrap_or(SwiftKind::Token),
        None => SwiftKind::Token,
    };
    let kind_count = u16::try_from(parser_language.node_kind_count()).unwrap_or(u16::MAX);
    (0..kind_count).map(to_kind).collect()
});

/// Returns how the walk reads a node.
pub(super) fn to_swift_kind(syntax_node: Node<'_>) -> SwiftKind {
    if syntax_node.is_error() || syntax_node.is_missing() {
        return SwiftKind::Broken;
    }

    // the grammar has a number for each kind
    KINDS_BY_NUMBER
        .get(usize::from(syntax_node.kind_id()))
        .copied()
        .unwrap_or(SwiftKind::Other)
}

/// Holds the numbers of the fields that the walk reads.
pub(super) struct SwiftFields {
    /// Marks the name of a declaration, or a written type.
    pub(super) name: FieldNumber,
    /// Marks the name that a condition or a pattern declares.
    pub(super) bound_name: FieldNumber,
    /// Marks the name that a call writes for a parameter.
    pub(super) external_name: FieldNumber,
    /// Marks the word that says what a declaration declares, such as `struct`.
    pub(super) declaration_word: FieldNumber,
    /// Marks the list that a loop goes through.
    pub(super) collection: FieldNumber,
    /// Marks the names that a loop gives values to.
    pub(super) item: FieldNumber,
    /// Marks the value before a dot, or the name that gets a new value.
    pub(super) target: FieldNumber,
    /// Marks the value of a declared name.
    pub(super) value: FieldNumber,
    /// Marks the value that a parameter has if a call leaves it out.
    pub(super) default_value: FieldNumber,
    /// Marks the value of a choice if its condition holds.
    pub(super) if_true: FieldNumber,
    /// Marks the code of a declaration.
    pub(super) body: FieldNumber,
}

/// Holds the numbers of the fields.
pub(super) static SWIFT_FIELDS: LazyLock<SwiftFields> = LazyLock::new(|| {
    let parser_language: Language = SyntaxLanguage::Swift.to_parser_language();
    let find_field = |field_name: &str| parser_language.field_id_for_name(field_name).map_or(0, u16::from);
    SwiftFields {
        name: find_field("name"),
        bound_name: find_field("bound_identifier"),
        external_name: find_field("external_name"),
        declaration_word: find_field("declaration_kind"),
        collection: find_field("collection"),
        item: find_field("item"),
        target: find_field("target"),
        value: find_field("value"),
        default_value: find_field("default_value"),
        if_true: find_field("if_true"),
        body: find_field("body"),
    }
});

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn knows_every_name_that_it_lists() {
        // ask the grammar for each listed name, so a changed grammar shows here
        let parser_language: Language = SyntaxLanguage::Swift.to_parser_language();
        for (listed_names, is_named) in [(NODE_NAMES, true), (TOKEN_NAMES, false)] {
            for node_name in listed_names.iter().flat_map(|(_, node_names)| *node_names) {
                assert_ne!(parser_language.id_for_node_kind(node_name, is_named), 0, "{node_name}");
            }
        }

        // no field has the number of a missing one
        let fields = &*SWIFT_FIELDS;
        for field_number in [
            fields.name,
            fields.bound_name,
            fields.external_name,
            fields.declaration_word,
            fields.collection,
            fields.item,
            fields.target,
            fields.value,
            fields.default_value,
            fields.if_true,
            fields.body,
        ] {
            assert_ne!(field_number, 0);
        }
    }
}
