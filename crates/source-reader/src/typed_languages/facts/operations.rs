//! Holds the operations of a Java, Kotlin or C# file, and the loops and the lambdas that they sit in.

use super::UNKNOWN_EXPRESSION;
use super::expressions::Expression;
use crate::name_table::{FactId, NO_FACT};

/// Says what a loop or a lambda is.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum ContextKind {
    /// Marks a loop statement.
    Loop,
    /// Marks a lambda that a call takes.
    Lambda,
}

/// Holds a loop or a lambda that operations sit in.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct ContextFact {
    /// Marks the loop or lambda around this one, inside the same function.
    pub parent: FactId,
    /// Says what the context is.
    pub kind: ContextKind,
    /// Marks the name of the call that takes the lambda.
    pub name: FactId,
    /// Marks the expression that a loop walks or that the lambda's call is on.
    pub receiver: FactId,
    /// Marks a loop over fixed numbers, or a lambda's call with a literal count.
    pub has_literal_source: bool,
    /// Marks a context that waits inside for the work it started.
    pub is_awaited: bool,
    /// Says which dispatcher the lambda's call names.
    pub dispatcher: CoroutineDispatcher,
    /// Marks a lambda whose call chain goes on to move its work off the caller's thread.
    pub is_moved_by_chain: bool,
    /// Marks a C# lambda that is async itself.
    pub is_async: bool,
    /// Marks a C# `while` or `do` loop. A loop over a queue or over the pages of a list looks the same.
    pub is_while: bool,
    /// Marks a C# loop that does not take one row in each round. The loop looks for a free name, tries again, runs
    /// until the program stops or takes many rows in each round.
    pub has_no_rows: bool,
    /// Marks a C# loop or lambda that calls something itself. A call of a local name counts, which is no operation.
    pub has_call: bool,
}

impl ContextFact {
    /// Starts a loop or a lambda with nothing known about it yet.
    pub const fn new(context_kind: ContextKind) -> Self {
        Self {
            parent: NO_FACT,
            kind: context_kind,
            name: NO_FACT,
            receiver: UNKNOWN_EXPRESSION,
            has_literal_source: false,
            is_awaited: false,
            dispatcher: CoroutineDispatcher::Unset,
            is_moved_by_chain: false,
            is_async: false,
            is_while: false,
            has_no_rows: false,
            has_call: false,
        }
    }
}

/// Says which coroutine dispatcher a call names.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum CoroutineDispatcher {
    /// Names no dispatcher.
    Unset,
    /// Names `Dispatchers.IO`.
    Io,
    /// Names a dispatcher that the code was given.
    Injected,
    /// Names another dispatcher of `Dispatchers`.
    Other,
}

/// Says what an operation does.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum OperationKind {
    /// Calls a member of a receiver.
    Call,
    /// Calls a name with no receiver.
    BareCall,
    /// Reads a member of a receiver.
    Read,
    /// Constructs a written type.
    Construct,
    /// Gives a member of a receiver the value of the operation's one argument.
    Write,
}

impl OperationKind {
    /// Returns the expression of what an operation of this kind yields. The file alone knows no type for a
    /// construction.
    pub fn to_expression(self, receiver_id: FactId, member_name: FactId) -> Expression {
        match self {
            Self::Call | Self::BareCall => Expression::Result {
                receiver_id,
                member_name,
            },
            Self::Read | Self::Write => Expression::Member {
                receiver_id,
                member_name,
            },
            Self::Construct => Expression::Unknown,
        }
    }
}

/// Holds one call, read, construction or write.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct OperationFact {
    /// Holds the line of the called or read name.
    pub line: u32,
    /// Marks the called or read name, or a constructed type's written name.
    pub name: FactId,
    /// Marks the receiver's expression.
    pub receiver: FactId,
    /// Marks the function around the operation.
    pub function: FactId,
    /// Marks the innermost loop or lambda around the operation, inside the same function.
    pub context: FactId,
    /// Marks the first of the operation's arguments.
    pub first_argument: FactId,
    /// Counts the operation's kept arguments.
    pub argument_count: u8,
    /// Says what the operation does.
    pub kind: OperationKind,
    /// Marks an operation whose result only gives its id.
    pub is_id_read: bool,
    /// Marks an operation that the code gives more arguments than the operation keeps.
    pub has_more_arguments: bool,
    /// Marks a call of C# or Swift that the code waits for with `await`.
    pub is_awaited: bool,
    /// Says what the first argument of a C# call is.
    pub first_argument_kind: FirstArgumentKind,
    /// Marks the first written type between the angle brackets of a C# call, or the type that an argument of a Swift
    /// call names.
    pub type_argument: FactId,
    /// Holds the labels that a Swift call writes, such as `id:from:`, or nothing.
    pub labels: FactId,
}

/// Says what the first argument of a C# call is, where the value of the argument does not tell.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum FirstArgumentKind {
    /// Is any other value, or missing.
    Other,
    /// Is a lambda.
    Lambda,
    /// Is a text with values inside that the call itself writes, such as `$"… {name}"`.
    InterpolatedText,
}
