//! Says how the walk of a C# file reads each kind of node. The walk looks a node's kind and a child's field up by their
//! numbers and never compares their names.

// the names that the grammar gives each kind
mod node_names;

use std::sync::LazyLock;

use tree_sitter::{Language, Node};

use crate::csharp_syntax::node_kinds::node_names::{NODE_NAMES, TOKEN_NAMES};
use crate::language::SyntaxLanguage;

/// Holds the number of a field, which says what a child is to its parent. Zero marks a child with no field.
pub(super) type FieldNumber = u16;

/// Says how the walk reads a node.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(super) enum CSharpKind {
    /// Says nothing to the walk, such as a keyword or a bracket.
    Token,
    /// Leads the declaration below it.
    Comment,
    /// Ends the comments before it and has nothing below it, such as a preprocessor line.
    Leaf,
    /// Holds children that belong to the node around it, such as the parentheses of a call.
    Transparent,
    /// Could not be parsed.
    Broken,

    // the parts of a file
    /// Holds the whole file.
    File,
    /// Holds a namespace with braces, or a namespace line with the code after it.
    Namespace,
    /// Holds a `using` line.
    Using,
    /// Holds one statement outside every type.
    GlobalStatement,

    // the declarations
    /// Declares a class.
    Class,
    /// Declares a struct.
    Struct,
    /// Declares a record or a record struct.
    Record,
    /// Declares an interface.
    Interface,
    /// Declares an enum.
    Enum,
    /// Declares a union of types.
    Union,
    /// Declares a delegate.
    Delegate,
    /// Holds extension members and the value that they extend.
    Extension,
    /// Declares a method.
    Method,
    /// Declares a constructor.
    Constructor,
    /// Declares a finalizer.
    Destructor,
    /// Declares an operator.
    Operator,
    /// Declares a conversion between two types.
    Conversion,
    /// Declares a function inside another function or among the statements of a file.
    LocalFunction,
    /// Declares fields or events with no body.
    Fields,
    /// Declares a property.
    Property,
    /// Declares an indexer.
    Indexer,
    /// Declares an event with a body.
    Event,
    /// Declares a value of an enum.
    EnumMember,

    // the parts of a declaration
    /// Holds a word such as `public` or `async`.
    Modifier,
    /// Holds one pair of brackets with attributes.
    AttributeList,
    /// Holds one attribute.
    Attribute,
    /// Holds a value that an attribute gets.
    AttributeArgument,
    /// Holds the parameters of a function or of a type.
    ParameterList,
    /// Holds one parameter.
    Parameter,
    /// Holds the one untyped parameter of a lambda.
    ImplicitParameter,
    /// Holds the type parameters of a declaration.
    TypeParameterList,
    /// Holds one type parameter.
    TypeParameter,
    /// Holds the base type and the interfaces of a type.
    BaseList,
    /// Holds the interface that an explicit member belongs to.
    ExplicitInterface,
    /// Holds the code that reads or sets a property.
    Accessor,

    // the statements
    /// Holds statements whose names end with it.
    Scope,
    /// Holds such statements that run only in one case: a `catch` or a part of a `switch`.
    CaseScope,
    /// Runs its statements only if a condition holds.
    Branch,
    /// Holds a `foreach` loop.
    Foreach,
    /// Holds a `for` loop.
    For,
    /// Holds a `while` or a `do` loop.
    While,
    /// Ends a function with a value.
    Return,
    /// Holds the names that one declaration gives values to.
    VariableDeclaration,
    /// Holds one of those names with its first value.
    VariableDeclarator,
    /// Names the exception that a `catch` block gets.
    CatchDeclaration,

    // the values
    /// Calls a method or a function.
    Invocation,
    /// Holds a value that a call gets.
    Argument,
    /// Names a member of a value.
    MemberAccess,
    /// Names a member of the value before a `?.`.
    MemberBinding,
    /// Reads the member after a `?.` only if the value before it is there.
    ConditionalAccess,
    /// Reads an element by its index or its key.
    ElementAccess,
    /// Reads an element of the value before a `?[`.
    ElementBinding,
    /// Gives a name, a member or an element a new value.
    Assignment,
    /// Holds a function that is a value.
    Lambda,
    /// Waits for a task.
    Await,
    /// Creates an object of a written type.
    Creation,
    /// Creates an object of the type that the code around it names.
    ImplicitCreation,
    /// Creates a list or an array.
    ListCreation,
    /// Starts the values that an object, an array or a list is created with.
    InitializerStart,
    /// Copies a record with some members changed.
    Copy,
    /// Gives one member of such a copy its value.
    CopiedMember,
    /// Adds the items of another list to a list.
    Spread,
    /// Holds two values with an operator between them.
    Binary,
    /// Holds one of several values, after the value that decides which one.
    Choice,
    /// Holds one pattern of a choice with the value for it.
    ChoiceArm,
    /// Throws an exception in the place of a value.
    Throw,
    /// Turns a value into a value of a written type.
    Cast,
    /// Asks whether a value has a type.
    TypeTest,
    /// Asks whether a value fits a pattern.
    PatternTest,
    /// Holds a pattern with `not` before it or with brackets around it.
    PatternWrapper,
    /// Holds a text with values inside it.
    InterpolatedText,
    /// Holds one value of such a text.
    Interpolation,
    /// Declares a name inside an expression or a pattern.
    NameDeclaration,
    /// Holds the names that one value is taken apart into.
    NameGroup,
    /// Names a type and gives no value of it.
    TypeMention,
    /// Holds a query that is written with words such as `from` and `select`.
    Query,
    /// Names the rows of a list that a query reads.
    FromClause,
    /// Names the rows of another list that a query joins.
    JoinClause,
    /// Names a value inside a query.
    LetClause,
    /// Has the value of the one expression inside it.
    Wrapper,
    /// Holds the expression that is the whole body of a member.
    ArrowBody,
    /// Holds an identifier that no code can read as a value, such as a label or the name of a pattern's member.
    Label,
    /// Says nothing itself and holds nodes that do.
    Other,

    // the nodes with nothing below them that the walk reads
    /// Holds a simple name.
    Name,
    /// Holds a name with type arguments.
    GenericName,
    /// Holds a name with a dot or with `::`.
    DottedName,
    /// Holds any other written type.
    WrittenType,
    /// Holds a fixed text.
    Text,
    /// Holds any other fixed value.
    Literal,
    /// Holds `this` or `base`.
    OwnInstance,
    /// Joins two texts or adds two numbers.
    Plus,
    /// Stands for the second value if the first one is missing.
    Coalesce,
    /// Takes one number from another.
    Minus,
    /// Adds a text or a number to a name's value.
    PlusAssign,
    /// Gives a name a value if it has none.
    CoalesceAssign,
    /// Adds one to a number or takes one from it.
    Step,
}

/// Lists the walk's kind of every kind of node, by the kind's number.
static KINDS_BY_NUMBER: LazyLock<Vec<CSharpKind>> = LazyLock::new(|| {
    let parser_language = SyntaxLanguage::CSharp.to_parser_language();
    let find_node_kind = |node_names_by_kind: &[(CSharpKind, &[&str])], node_name: &str| {
        let mut listed_node_kinds = node_names_by_kind.iter();
        listed_node_kinds.find_map(|(node_kind, node_names)| node_names.contains(&node_name).then_some(*node_kind))
    };

    // one name can have several numbers, so ask for the name of each number
    let to_kind = |kind_number| match parser_language.node_kind_for_id(kind_number) {
        Some(node_name) if parser_language.node_kind_is_named(kind_number) => {
            find_node_kind(NODE_NAMES, node_name).unwrap_or(CSharpKind::Other)
        }
        Some(token_text) => find_node_kind(TOKEN_NAMES, token_text).unwrap_or(CSharpKind::Token),
        None => CSharpKind::Token,
    };
    let kind_count = u16::try_from(parser_language.node_kind_count()).unwrap_or(u16::MAX);
    (0..kind_count).map(to_kind).collect()
});

/// Finds the fields that the walk asks for.
pub(super) static CSHARP_FIELDS: LazyLock<CSharpFields> =
    LazyLock::new(|| CSharpFields::new(&SyntaxLanguage::CSharp.to_parser_language()));

/// Holds the numbers of the fields that the walk asks for.
pub(super) struct CSharpFields {
    /// Holds the name of a declaration, a member or an argument.
    pub(super) name: FieldNumber,
    /// Holds the written type of a declaration, a cast or a creation.
    pub(super) written_type: FieldNumber,
    /// Holds the type that a method returns.
    pub(super) returns: FieldNumber,
    /// Holds the code of a declaration or of a loop.
    pub(super) body: FieldNumber,
    /// Holds the called value of a call.
    pub(super) function: FieldNumber,
    /// Holds the left value of an assignment or the name of a loop's row.
    pub(super) left: FieldNumber,
    /// Holds the right value of an assignment or the list that a loop reads.
    pub(super) right: FieldNumber,
    /// Holds the declaration that a `for` loop starts with.
    pub(super) initializer: FieldNumber,
    /// Holds the condition of a choice, a loop or a `?.`.
    pub(super) condition: FieldNumber,
    /// Holds what a `for` loop does after each round.
    pub(super) update: FieldNumber,
    /// Holds the receiver of a member or an element.
    pub(super) expression: FieldNumber,
    /// Holds the value of a declaration or of a changed value.
    pub(super) value: FieldNumber,
}

impl CSharpFields {
    /// Looks the numbers up in the grammar.
    fn new(parser_language: &Language) -> Self {
        // a field that the grammar does not know gets a number that no child has
        let find_field = |field_name: &str| {
            parser_language
                .field_id_for_name(field_name)
                .map_or(FieldNumber::MAX, FieldNumber::from)
        };
        Self {
            name: find_field("name"),
            written_type: find_field("type"),
            returns: find_field("returns"),
            body: find_field("body"),
            function: find_field("function"),
            left: find_field("left"),
            right: find_field("right"),
            initializer: find_field("initializer"),
            condition: find_field("condition"),
            update: find_field("update"),
            expression: find_field("expression"),
            value: find_field("value"),
        }
    }
}

/// Returns the child of a node in a field.
pub(super) fn to_field<'tree>(syntax_node: Node<'tree>, field_number: FieldNumber) -> Option<Node<'tree>> {
    syntax_node.child_by_field_id(field_number)
}

/// Returns the walk's kind of a node.
pub(super) fn to_csharp_kind(syntax_node: Node<'_>) -> CSharpKind {
    // a node with no number of its own holds text that the grammar could not read
    KINDS_BY_NUMBER
        .get(usize::from(syntax_node.kind_id()))
        .copied()
        .unwrap_or(CSharpKind::Broken)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_every_field_and_every_named_node() {
        // a field that the grammar does not know has a number that no child has
        let csharp_fields = &CSHARP_FIELDS;
        let field_numbers = [
            csharp_fields.name,
            csharp_fields.written_type,
            csharp_fields.returns,
            csharp_fields.body,
            csharp_fields.function,
            csharp_fields.left,
            csharp_fields.right,
            csharp_fields.initializer,
            csharp_fields.condition,
            csharp_fields.expression,
            csharp_fields.value,
            csharp_fields.update,
        ];
        assert!(!field_numbers.contains(&FieldNumber::MAX));

        // a name that the grammar does not know would match nothing
        let parser_language = SyntaxLanguage::CSharp.to_parser_language();
        for (node_names_by_kind, is_named) in [(NODE_NAMES, true), (TOKEN_NAMES, false)] {
            for kind_name in node_names_by_kind.iter().flat_map(|(_, node_names)| *node_names) {
                assert_ne!(parser_language.id_for_node_kind(kind_name, is_named), 0, "{kind_name}");
            }
        }
    }
}
