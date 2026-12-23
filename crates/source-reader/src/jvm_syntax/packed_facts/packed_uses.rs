//! Writes and reads the expressions, the loops and lambdas, the uses and the read names of a file's code.

use crate::jvm_syntax::facts::{
    CoroutineDispatcher, FactId, JvmContext, JvmContextKind, JvmExpression, JvmFileFacts, JvmUse, JvmUseKind, NameUse,
};
use crate::jvm_syntax::packed_facts::packed_numbers::{FactReader, FactWriter};

/// Writes an expression as its kind and the ids that the kind holds.
pub(super) fn write_expression(fact_writer: &mut FactWriter, jvm_expression: &JvmExpression) {
    match *jvm_expression {
        // write the kinds that hold no id
        JvmExpression::Unknown => fact_writer.write_number(0),
        JvmExpression::Constant => fact_writer.write_number(1),

        // write the kinds that hold a written type, a written name or a declared type
        JvmExpression::Value(written_type) => {
            fact_writer.write_number(3);
            fact_writer.write_id(written_type);
        }
        JvmExpression::TypeName(type_name) => {
            fact_writer.write_number(4);
            fact_writer.write_id(type_name);
        }

        // write the instance of a declared type
        JvmExpression::Own(type_id) => {
            fact_writer.write_number(9);
            fact_writer.write_id(type_id);
        }

        // write the kind that joins two other expressions
        JvmExpression::Joined {
            left_value,
            right_value,
        } => {
            fact_writer.write_number(2);
            fact_writer.write_expression_id(left_value);
            fact_writer.write_expression_id(right_value);
        }

        // write a typed value with the expression that it starts as
        JvmExpression::Typed {
            written_type,
            origin_id,
        } => {
            fact_writer.write_number(5);
            fact_writer.write_id(written_type);
            fact_writer.write_expression_id(origin_id);
        }

        // write one element of another expression
        JvmExpression::Element(collection_id) => {
            fact_writer.write_number(8);
            fact_writer.write_expression_id(collection_id);
        }

        // write what a call on a receiver returns
        JvmExpression::Result {
            receiver_id,
            member_name,
        } => {
            fact_writer.write_number(6);
            fact_writer.write_expression_id(receiver_id);
            fact_writer.write_id(member_name);
        }

        // write what a member of a receiver reads
        JvmExpression::Member {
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
pub(super) fn read_expression(fact_reader: &mut FactReader<'_>) -> JvmExpression {
    match fact_reader.read_number() {
        1 => JvmExpression::Constant,
        2 => JvmExpression::Joined {
            left_value: fact_reader.read_expression_id(),
            right_value: fact_reader.read_expression_id(),
        },
        3 => JvmExpression::Value(fact_reader.read_id()),
        4 => JvmExpression::TypeName(fact_reader.read_id()),
        5 => JvmExpression::Typed {
            written_type: fact_reader.read_id(),
            origin_id: fact_reader.read_expression_id(),
        },
        6 => JvmExpression::Result {
            receiver_id: fact_reader.read_expression_id(),
            member_name: fact_reader.read_id(),
        },
        7 => JvmExpression::Member {
            receiver_id: fact_reader.read_expression_id(),
            member_name: fact_reader.read_id(),
        },
        8 => JvmExpression::Element(fact_reader.read_expression_id()),
        9 => JvmExpression::Own(fact_reader.read_id()),
        _ => JvmExpression::Unknown,
    }
}

/// Writes a loop or a lambda.
pub(super) fn write_context(fact_writer: &mut FactWriter, jvm_context: &JvmContext) {
    fact_writer.write_id(jvm_context.parent);
    fact_writer.write_id(jvm_context.name);
    fact_writer.write_expression_id(jvm_context.receiver);

    // write the dispatcher in two bits after the other marks
    let dispatcher_bits = match jvm_context.dispatcher {
        CoroutineDispatcher::Unset => [false, false],
        CoroutineDispatcher::Io => [true, false],
        CoroutineDispatcher::Injected => [false, true],
        CoroutineDispatcher::Other => [true, true],
    };
    fact_writer.write_flags(&[
        jvm_context.kind == JvmContextKind::Lambda,
        jvm_context.has_literal_source,
        jvm_context.is_awaited,
        jvm_context.is_moved_by_chain,
        dispatcher_bits[0],
        dispatcher_bits[1],
    ]);
}

/// Reads a loop or a lambda.
pub(super) fn read_context(fact_reader: &mut FactReader<'_>) -> JvmContext {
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
    ] = fact_reader.read_flags();
    let lambda_dispatcher = match (first_bit, second_bit) {
        (false, false) => CoroutineDispatcher::Unset,
        (true, false) => CoroutineDispatcher::Io,
        (false, true) => CoroutineDispatcher::Injected,
        (true, true) => CoroutineDispatcher::Other,
    };
    JvmContext {
        parent: parent_id,
        kind: if is_lambda {
            JvmContextKind::Lambda
        } else {
            JvmContextKind::Loop
        },
        name: call_name,
        receiver: receiver_id,
        has_literal_source,
        is_awaited,
        dispatcher: lambda_dispatcher,
        is_moved_by_chain,
    }
}

/// Writes a use with its arguments. The first number holds the kind, the two marks and the argument count.
pub(super) fn write_use(fact_writer: &mut FactWriter, jvm_use: &JvmUse, file_facts: &JvmFileFacts) {
    let kind_bits = match jvm_use.kind {
        JvmUseKind::Call => 0,
        JvmUseKind::BareCall => 1,
        JvmUseKind::Read => 2,
        JvmUseKind::Construct => 3,
    };
    let argument_ids = file_facts.list_arguments(jvm_use);
    let argument_count = u32::try_from(argument_ids.len()).unwrap_or(0);
    let mark_bits = (u32::from(jvm_use.is_id_read) << 2) | (u32::from(jvm_use.has_more_arguments) << 3);
    fact_writer.write_number(kind_bits | mark_bits | (argument_count << 4));

    // write what the use names and where it sits
    fact_writer.write_id(jvm_use.name);
    fact_writer.write_expression_id(jvm_use.receiver);
    fact_writer.write_id(jvm_use.function);
    fact_writer.write_id(jvm_use.context);
    fact_writer.write_line(jvm_use.line);

    // write the arguments that the first number counted
    for argument_id in argument_ids {
        fact_writer.write_expression_id(*argument_id);
    }
}

/// Reads a use and adds its arguments to the file's list of arguments.
pub(super) fn read_use(fact_reader: &mut FactReader<'_>, file_arguments: &mut Vec<FactId>) -> JvmUse {
    let head_number = fact_reader.read_number();
    let use_kind = match head_number & 3 {
        0 => JvmUseKind::Call,
        1 => JvmUseKind::BareCall,
        2 => JvmUseKind::Read,
        _ => JvmUseKind::Construct,
    };
    let argument_count = u8::try_from(head_number >> 4).unwrap_or(0);

    // read what the use names and where it sits
    let used_name = fact_reader.read_id();
    let receiver_id = fact_reader.read_expression_id();
    let function_id = fact_reader.read_id();
    let context_id = fact_reader.read_id();
    let line = fact_reader.read_line();
    let first_argument = FactId::try_from(file_arguments.len()).unwrap_or(FactId::MAX);
    file_arguments.extend((0..argument_count).map(|_| fact_reader.read_expression_id()));
    JvmUse {
        line,
        name: used_name,
        receiver: receiver_id,
        function: function_id,
        context: context_id,
        first_argument,
        argument_count,
        kind: use_kind,
        is_id_read: head_number & 4 != 0,
        has_more_arguments: head_number & 8 != 0,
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
