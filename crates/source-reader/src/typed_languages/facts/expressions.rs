//! Says what a value of a Java, Kotlin or C# file is, as far as the file's syntax shows it.

use crate::name_table::FactId;

/// Holds what the file's syntax says about one value.
#[derive(Clone, Copy, Debug, Eq, Hash, PartialEq)]
pub enum Expression {
    /// Has no known type.
    Unknown,
    /// Holds a literal value.
    Constant,
    /// Joins two values into one text.
    Joined {
        /// Marks the first value.
        left_value: FactId,
        /// Marks the second value.
        right_value: FactId,
    },
    /// Holds a value of a written type.
    Value(FactId),
    /// Names a type or a package member by a written name.
    TypeName(FactId),
    /// Holds a value of a written type that starts as another expression.
    Typed {
        /// Marks the written type.
        written_type: FactId,
        /// Marks the expression that the value starts as.
        origin_id: FactId,
    },
    /// Holds what a call returns.
    Result {
        /// Marks the receiver.
        receiver_id: FactId,
        /// Marks the called name.
        member_name: FactId,
    },
    /// Holds what a member of a value reads.
    Member {
        /// Marks the receiver.
        receiver_id: FactId,
        /// Marks the member's name.
        member_name: FactId,
    },
    /// Holds one element of a value.
    Element(FactId),
    /// Holds what the code around a C# lambda or a Swift closure gives one of its parameters. Only a read of package
    /// uses keeps the one of a lambda. A Swift value with no parameters has the type of the parameter that takes it.
    LambdaInput {
        /// Marks the value that takes the lambda.
        receiver_id: FactId,
        /// Marks the name of the called method, of the event or of the member.
        member_name: FactId,
        /// Marks the first written type between the angle brackets of a call.
        type_argument: FactId,
        /// Says which parameter gets the value.
        parameter_position: LambdaParameterPosition,
    },
    /// Holds the instance of a declared type of the file, or the file's top level.
    Own(FactId),
    /// Holds the result of a C# task that the code waited for.
    Awaited(FactId),
    /// Holds a C# list with as many items as the code writes.
    FixedSizeList,
    /// Holds a fixed C# text with a query that reads every row. The text is a constant too.
    UnlimitedSelect,
    /// Holds a fixed C# text that a Security check asks about. The text is a constant too.
    KnownText(TextKind),
    /// Holds one of two values. Only a C# Security read keeps both.
    Choice {
        /// Marks the first value.
        first_value: FactId,
        /// Marks the second value.
        second_value: FactId,
    },
}

/// Says which parameter of a lambda gets a value.
#[derive(Clone, Copy, Debug, Eq, Hash, PartialEq)]
pub struct LambdaParameterPosition {
    /// Counts the arguments of the call before the lambda. An argument with a written name has the highest number.
    pub earlier_argument_count: u8,
    /// Marks the written name of the lambda's argument, as in `configure: options => …`, or nothing. Such an argument
    /// can skip parameters, so its index says nothing.
    pub argument_name: FactId,
    /// Counts the parameters before this one.
    pub earlier_parameter_count: u8,
    /// Counts the parameters of the lambda.
    pub parameter_count: u8,
}

/// Says what a fixed text holds, as far as a Security check asks.
#[derive(Clone, Copy, Debug, Eq, Hash, PartialEq)]
pub enum TextKind {
    /// Starts with a query.
    Query,
    /// Ends before or inside the host of a web address, as `https://` does.
    HostStart,
    /// Holds a slash, such as the one between a folder and a file.
    Path,
    /// Names HTML as the type of a content, as `text/html` does.
    HtmlType,
    /// Names a shell, as `/bin/bash` does.
    Shell,
}

/// Holds a value that the code gives a name.
#[derive(Clone, Copy, Debug, Eq, Ord, PartialEq, PartialOrd)]
pub struct NamedValue {
    /// Marks the value.
    pub value: FactId,
    /// Marks the name.
    pub name: FactId,
    /// Marks the function that takes the value as a parameter.
    pub function: FactId,
    /// Marks the lambda that takes the value as a parameter.
    pub context: FactId,
}
