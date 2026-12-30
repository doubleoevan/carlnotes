//! Writes and reads the expressions, the loops and lambdas, the operations and the read names of a file's code.

use crate::packed_numbers::{FactReader, FactWriter};
use crate::typed_languages::facts::{
    ContextFact, ContextKind, CoroutineDispatcher, Expression, FactId, FileFacts, FirstArgumentKind,
    LambdaParameterPosition, NO_FACT, NameUse, NamedValue, OperationFact, OperationKind, TextKind,
};

/// Marks an operation whose result only gives its id, in the first number of a packed operation.
const ID_READ_BIT: u32 = 1 << 2;

/// Marks an operation that the code gives more arguments than the operation keeps.
const MORE_ARGUMENTS_BIT: u32 = 1 << 3;

/// Holds the offset of the argument count.
const ARGUMENT_COUNT_SHIFT: u32 = 4;

/// Holds the five bits of the argument count, once they are at the start of the number.
const ARGUMENT_COUNT_BITS: u32 = 0b1_1111;

/// Marks an operation that writes a member. The two bits of the kind then say `Read`.
const WRITE_BIT: u32 = 1 << 9;

/// Marks a call that the code waits for.
const AWAITED_BIT: u32 = 1 << 10;

/// Marks a call with a type argument. The argument follows the receiver.
const TYPE_ARGUMENT_BIT: u32 = 1 << 11;

/// Marks a call whose first argument is a lambda.
const LAMBDA_BIT: u32 = 1 << 12;

/// Marks a call whose first argument is a text with values inside.
const INTERPOLATED_TEXT_BIT: u32 = 1 << 13;

/// Marks a Swift call that writes labels.
const LABELS_BIT: u32 = 1 << 14;

/// Writes an expression as its kind and the ids that the kind holds.
pub(super) fn write_expression(fact_writer: &mut FactWriter, file_expression: &Expression) {
    match *file_expression {
        // write the kinds that hold no id
        Expression::Unknown => fact_writer.write_number(0),
        Expression::Constant => fact_writer.write_number(1),
        Expression::FixedSizeList => fact_writer.write_number(11),
        Expression::UnlimitedSelect => fact_writer.write_number(12),
        Expression::KnownText(TextKind::Query) => fact_writer.write_number(13),
        Expression::KnownText(TextKind::HostStart) => fact_writer.write_number(14),
        Expression::KnownText(TextKind::Path) => fact_writer.write_number(15),
        Expression::KnownText(TextKind::HtmlType) => fact_writer.write_number(17),
        Expression::KnownText(TextKind::Shell) => fact_writer.write_number(19),

        // write the kinds that hold a written type, a written name or a declared type
        Expression::Value(written_type) => {
            fact_writer.write_number(3);
            fact_writer.write_id(written_type);
        }
        Expression::TypeName(type_name) => {
            fact_writer.write_number(4);
            fact_writer.write_id(type_name);
        }

        // write the instance of a declared type
        Expression::Own(type_id) => {
            fact_writer.write_number(9);
            fact_writer.write_id(type_id);
        }

        // write the kinds that hold two other expressions
        Expression::Joined {
            left_value,
            right_value,
        } => {
            fact_writer.write_number(2);
            fact_writer.write_expression_id(left_value);
            fact_writer.write_expression_id(right_value);
        }
        Expression::Choice {
            first_value,
            second_value,
        } => {
            fact_writer.write_number(16);
            fact_writer.write_expression_id(first_value);
            fact_writer.write_expression_id(second_value);
        }

        // write a typed value with the expression that it starts as
        Expression::Typed {
            written_type,
            origin_id,
        } => {
            fact_writer.write_number(5);
            fact_writer.write_id(written_type);
            fact_writer.write_expression_id(origin_id);
        }

        // write one element of another expression, or the expression that the code waited for
        Expression::Element(collection_id) => {
            fact_writer.write_number(8);
            fact_writer.write_expression_id(collection_id);
        }
        Expression::Awaited(task_id) => {
            fact_writer.write_number(10);
            fact_writer.write_expression_id(task_id);
        }

        // write what the code around a lambda gives a parameter
        Expression::LambdaInput {
            receiver_id,
            member_name,
            type_argument,
            parameter_position,
        } => {
            fact_writer.write_number(18);
            fact_writer.write_expression_id(receiver_id);
            fact_writer.write_id(member_name);
            fact_writer.write_id(type_argument);

            // write where the parameter sits in the call and in the lambda
            fact_writer.write_number(parameter_position.earlier_argument_count.into());
            fact_writer.write_id(parameter_position.argument_name);
            fact_writer.write_number(parameter_position.earlier_parameter_count.into());
            fact_writer.write_number(parameter_position.parameter_count.into());
        }

        // write what a call on a receiver returns
        Expression::Result {
            receiver_id,
            member_name,
        } => {
            fact_writer.write_number(6);
            fact_writer.write_expression_id(receiver_id);
            fact_writer.write_id(member_name);
        }

        // write what a member of a receiver reads
        Expression::Member {
            receiver_id,
            member_name,
        } => {
            fact_writer.write_number(7);
            fact_writer.write_expression_id(receiver_id);
            fact_writer.write_id(member_name);
        }
    }
}

/// Reads an expression.
pub(super) fn read_expression(fact_reader: &mut FactReader<'_>) -> Expression {
    match fact_reader.read_number() {
        1 => Expression::Constant,
        2 => Expression::Joined {
            left_value: fact_reader.read_expression_id(),
            right_value: fact_reader.read_expression_id(),
        },
        3 => Expression::Value(fact_reader.read_id()),
        4 => Expression::TypeName(fact_reader.read_id()),
        5 => Expression::Typed {
            written_type: fact_reader.read_id(),
            origin_id: fact_reader.read_expression_id(),
        },
        6 => Expression::Result {
            receiver_id: fact_reader.read_expression_id(),
            member_name: fact_reader.read_id(),
        },
        7 => Expression::Member {
            receiver_id: fact_reader.read_expression_id(),
            member_name: fact_reader.read_id(),
        },
        8 => Expression::Element(fact_reader.read_expression_id()),
        9 => Expression::Own(fact_reader.read_id()),
        10 => Expression::Awaited(fact_reader.read_expression_id()),
        11 => Expression::FixedSizeList,
        12 => Expression::UnlimitedSelect,
        13 => Expression::KnownText(TextKind::Query),
        14 => Expression::KnownText(TextKind::HostStart),
        15 => Expression::KnownText(TextKind::Path),
        16 => Expression::Choice {
            first_value: fact_reader.read_expression_id(),
            second_value: fact_reader.read_expression_id(),
        },
        17 => Expression::KnownText(TextKind::HtmlType),
        18 => Expression::LambdaInput {
            receiver_id: fact_reader.read_expression_id(),
            member_name: fact_reader.read_id(),
            type_argument: fact_reader.read_id(),
            parameter_position: LambdaParameterPosition {
                earlier_argument_count: u8::try_from(fact_reader.read_number()).unwrap_or(u8::MAX),
                argument_name: fact_reader.read_id(),
                earlier_parameter_count: u8::try_from(fact_reader.read_number()).unwrap_or(u8::MAX),
                parameter_count: u8::try_from(fact_reader.read_number()).unwrap_or(u8::MAX),
            },
        },
        19 => Expression::KnownText(TextKind::Shell),
        _ => Expression::Unknown,
    }
}

/// Writes a value with its name and with the function or the lambda that takes it as a parameter.
pub(super) fn write_named_value(fact_writer: &mut FactWriter, named_value: &NamedValue) {
    fact_writer.write_expression_id(named_value.value);
    fact_writer.write_id(named_value.name);
    fact_writer.write_id(named_value.function);
    fact_writer.write_id(named_value.context);
}

/// Reads a value with its name and with the function or the lambda that takes it as a parameter.
pub(super) fn read_named_value(fact_reader: &mut FactReader<'_>) -> NamedValue {
    NamedValue {
        value: fact_reader.read_expression_id(),
        name: fact_reader.read_id(),
        function: fact_reader.read_id(),
        context: fact_reader.read_id(),
    }
}

/// Writes a loop or a lambda.
pub(super) fn write_context(fact_writer: &mut FactWriter, context_fact: &ContextFact) {
    fact_writer.write_id(context_fact.parent);
    fact_writer.write_id(context_fact.name);
    fact_writer.write_expression_id(context_fact.receiver);

    // write the dispatcher in two bits after the other marks
    let dispatcher_bits = match context_fact.dispatcher {
        CoroutineDispatcher::Unset => [false, false],
        CoroutineDispatcher::Io => [true, false],
        CoroutineDispatcher::Injected => [false, true],
        CoroutineDispatcher::Other => [true, true],
    };
    fact_writer.write_flags(&[
        context_fact.kind == ContextKind::Lambda,
        context_fact.has_literal_source,
        context_fact.is_awaited,
        context_fact.is_moved_by_chain,
        dispatcher_bits[0],
        dispatcher_bits[1],
        context_fact.is_async,
        context_fact.is_while,
        context_fact.has_no_rows,
        context_fact.has_call,
    ]);
}

/// Reads a loop or a lambda.
pub(super) fn read_context(fact_reader: &mut FactReader<'_>) -> ContextFact {
    let (parent_id, call_name, receiver_id) = (
        fact_reader.read_id(),
        fact_reader.read_id(),
        fact_reader.read_expression_id(),
    );
    let [
        is_lambda,
        has_literal_source,
        is_awaited,
        is_moved_by_chain,
        first_bit,
        second_bit,
        is_async,
        is_while,
        has_no_rows,
        has_call,
    ] = fact_reader.read_flags();
    let lambda_dispatcher = match (first_bit, second_bit) {
        (false, false) => CoroutineDispatcher::Unset,
        (true, false) => CoroutineDispatcher::Io,
        (false, true) => CoroutineDispatcher::Injected,
        (true, true) => CoroutineDispatcher::Other,
    };
    ContextFact {
        parent: parent_id,
        kind: if is_lambda {
            ContextKind::Lambda
        } else {
            ContextKind::Loop
        },
        name: call_name,
        receiver: receiver_id,
        has_literal_source,
        is_awaited,
        dispatcher: lambda_dispatcher,
        is_moved_by_chain,
        is_async,
        is_while,
        has_no_rows,
        has_call,
    }
}

/// Writes an operation with its arguments. The first number holds the kind, the marks and the argument count.
pub(super) fn write_operation(fact_writer: &mut FactWriter, operation_fact: &OperationFact, file_facts: &FileFacts) {
    let kind_bits = match operation_fact.kind {
        OperationKind::Call => 0,
        OperationKind::BareCall => 1,
        OperationKind::Read => 2,
        OperationKind::Construct => 3,
        OperationKind::Write => 2 | WRITE_BIT,
    };
    let argument_ids = file_facts.list_arguments(operation_fact);
    let argument_count = u32::try_from(argument_ids.len()).unwrap_or(0);
    let has_type_argument = operation_fact.type_argument != NO_FACT;
    let has_labels = operation_fact.labels != NO_FACT;
    let mark_bits = [
        (operation_fact.is_id_read, ID_READ_BIT),
        (operation_fact.has_more_arguments, MORE_ARGUMENTS_BIT),
        (operation_fact.is_awaited, AWAITED_BIT),
        (
            operation_fact.first_argument_kind == FirstArgumentKind::Lambda,
            LAMBDA_BIT,
        ),
        (
            operation_fact.first_argument_kind == FirstArgumentKind::InterpolatedText,
            INTERPOLATED_TEXT_BIT,
        ),
        (has_type_argument, TYPE_ARGUMENT_BIT),
        (has_labels, LABELS_BIT),
    ]
    .into_iter()
    .filter_map(|(is_marked, mark_bit)| is_marked.then_some(mark_bit))
    .fold(0, |mark_bits, mark_bit| mark_bits | mark_bit);
    fact_writer.write_number(kind_bits | mark_bits | (argument_count << ARGUMENT_COUNT_SHIFT));

    // write what the operation names and where it sits
    fact_writer.write_id(operation_fact.name);
    fact_writer.write_expression_id(operation_fact.receiver);
    if has_type_argument {
        fact_writer.write_id(operation_fact.type_argument);
    }
    if has_labels {
        fact_writer.write_id(operation_fact.labels);
    }

    // write where the operation stands
    fact_writer.write_id(operation_fact.function);
    fact_writer.write_id(operation_fact.context);
    fact_writer.write_line(operation_fact.line);

    // write the arguments that the first number counted
    for argument_id in argument_ids {
        fact_writer.write_expression_id(*argument_id);
    }
}

/// Reads an operation and adds its arguments to the file's list of arguments.
pub(super) fn read_operation(fact_reader: &mut FactReader<'_>, file_arguments: &mut Vec<FactId>) -> OperationFact {
    let head_number = fact_reader.read_number();
    let operation_kind = match head_number & 3 {
        0 => OperationKind::Call,
        1 => OperationKind::BareCall,
        2 if head_number & WRITE_BIT != 0 => OperationKind::Write,
        2 => OperationKind::Read,
        _ => OperationKind::Construct,
    };
    let argument_count = u8::try_from((head_number >> ARGUMENT_COUNT_SHIFT) & ARGUMENT_COUNT_BITS).unwrap_or(0);
    let first_argument_kind = match head_number & (LAMBDA_BIT | INTERPOLATED_TEXT_BIT) {
        LAMBDA_BIT => FirstArgumentKind::Lambda,
        INTERPOLATED_TEXT_BIT => FirstArgumentKind::InterpolatedText,
        _ => FirstArgumentKind::Other,
    };

    // read what the operation names and where it sits
    let used_name = fact_reader.read_id();
    let receiver_id = fact_reader.read_expression_id();
    let type_argument = if head_number & TYPE_ARGUMENT_BIT == 0 {
        NO_FACT
    } else {
        fact_reader.read_id()
    };

    // and the labels only if the call has any
    let labels = if head_number & LABELS_BIT == 0 {
        NO_FACT
    } else {
        fact_reader.read_id()
    };

    // read the code around the operation, and then its arguments
    let function_id = fact_reader.read_id();
    let context_id = fact_reader.read_id();
    let line = fact_reader.read_line();
    let first_argument = FactId::try_from(file_arguments.len()).unwrap_or(FactId::MAX);
    file_arguments.extend((0..argument_count).map(|_| fact_reader.read_expression_id()));
    OperationFact {
        line,
        name: used_name,
        receiver: receiver_id,
        function: function_id,
        context: context_id,
        first_argument,
        argument_count,
        kind: operation_kind,
        is_id_read: head_number & ID_READ_BIT != 0,
        has_more_arguments: head_number & MORE_ARGUMENTS_BIT != 0,
        is_awaited: head_number & AWAITED_BIT != 0,
        first_argument_kind,
        type_argument,
        labels,
    }
}

/// Writes a name with its line.
pub(super) fn write_name_use(fact_writer: &mut FactWriter, name_use: &NameUse) {
    fact_writer.write_id(name_use.name);
    fact_writer.write_line(name_use.line);
}

/// Reads a name with its line.
pub(super) fn read_name_use(fact_reader: &mut FactReader<'_>) -> NameUse {
    NameUse {
        name: fact_reader.read_id(),
        line: fact_reader.read_line(),
    }
}
