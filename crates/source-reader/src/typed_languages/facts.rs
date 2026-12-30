//! Holds what a Java, Kotlin or C# file declares and uses until every file of the read is known.

mod declarations;
mod expressions;
mod operations;

use crate::language::SyntaxLanguage;
pub use crate::name_table::{FactId, NO_FACT};
pub use declarations::{
    AnnotationFact, FetchMode, FieldFact, FunctionFact, ImportFact, TypeAliasFact, TypeFact, WrittenType,
};
pub use expressions::{Expression, LambdaParameterPosition, NamedValue, TextKind};
pub use operations::{ContextFact, ContextKind, CoroutineDispatcher, FirstArgumentKind, OperationFact, OperationKind};

/// Marks the expression that has no known type. Every file holds that expression first.
pub const UNKNOWN_EXPRESSION: FactId = 0;

/// Names the written type of an array. The array's one argument is its element type.
pub const ARRAY_TYPE_NAME: &str = "[]";

/// Names the first type parameter of a C# type in the types that its members declare. No code can write the name.
pub const TYPE_PARAMETER_NAME: &str = "<type>";

/// Names the first type parameter of a C# method in the types that the method declares.
pub const METHOD_PARAMETER_NAME: &str = "<method>";

/// Marks an expression id that stands for what an operation yields. The other bits hold the operation's index.
pub const OPERATION_RESULT: FactId = 1 << 31;

/// Limits the operations that one file keeps.
// ponytail: a file keeps its first operations and loses the candidates of later ones. only large API clients that a
// tool writes hit the limit, and a higher one makes the slowest crafted file slower
pub const MAXIMUM_OPERATIONS: usize = 4096;

/// Limits the expressions that one file keeps.
pub const MAXIMUM_EXPRESSIONS: usize = 16_384;

/// Holds one file's declarations and operations. A name is its index among the read's names.
#[derive(Debug, Eq, PartialEq)]
pub struct FileFacts {
    /// Names the file's language.
    pub language: SyntaxLanguage,
    /// Names the declared package, or nothing for the root package. A C# file has the first namespace of its types.
    pub package_name: FactId,
    /// Names the class that a `@file:JvmName` gives a Kotlin file's top-level declarations.
    pub facade_name: FactId,
    /// Marks a C# file that belongs to another part of a split read. Its facts hold the names of its types and of its
    /// extension methods and no member.
    pub has_declared_names_only: bool,
    /// Lists the imports in source order.
    pub imports: Vec<ImportFact>,
    /// Lists the Kotlin type aliases and the aliases of C# usings.
    pub type_aliases: Vec<TypeAliasFact>,
    /// Lists every declared type. A nested type follows its container.
    pub types: Vec<TypeFact>,
    /// Lists every field, property and record component.
    pub fields: Vec<FieldFact>,
    /// Lists every method, constructor and top-level function.
    pub functions: Vec<FunctionFact>,
    /// Lists the types as the file writes them.
    pub written_types: Vec<WrittenType>,
    /// Lists the expressions that no operation yields. A later expression only builds on earlier ones.
    pub expressions: Vec<Expression>,
    /// Lists the expressions that the file alone shows to be compile-time constants, in rising order.
    pub constants: Vec<FactId>,
    /// Lists the argument expressions of every operation, one operation after another.
    pub arguments: Vec<FactId>,
    /// Lists the values that a C# file gives a name, in the order of the values. Only a Security read lists them.
    pub named_values: Vec<NamedValue>,
    /// Lists the loops and the lambdas that an operation sits in.
    pub contexts: Vec<ContextFact>,
    /// Lists the calls, reads, constructions and writes in the order that the walk ends them.
    pub operations: Vec<OperationFact>,
    /// Lists each type name that the file writes, with the first line that writes it.
    pub type_uses: Vec<NameUse>,
    /// Lists each unbound value name that a Kotlin file reads, with the first line that reads it. A C# file lists the
    /// capitalized names, because each can be a member or a type.
    pub value_uses: Vec<NameUse>,
    /// Lists the names among `value_uses` that stand somewhere without a dot after them, in rising order. Only a Tech
    /// Stack read of a C# file lists them.
    pub names_without_dot: Vec<FactId>,
}

impl FileFacts {
    /// Starts the facts of a file with the unknown expression at its fixed index.
    pub fn new(file_language: SyntaxLanguage) -> Self {
        Self {
            language: file_language,
            package_name: NO_FACT,
            facade_name: NO_FACT,
            has_declared_names_only: false,
            imports: Vec::new(),
            type_aliases: Vec::new(),
            types: Vec::new(),
            fields: Vec::new(),
            functions: Vec::new(),
            written_types: Vec::new(),
            expressions: vec![Expression::Unknown],
            constants: Vec::new(),
            arguments: Vec::new(),
            named_values: Vec::new(),
            contexts: Vec::new(),
            operations: Vec::new(),
            type_uses: Vec::new(),
            value_uses: Vec::new(),
            names_without_dot: Vec::new(),
        }
    }

    /// Returns an expression, or the unknown expression for a missing one. An operation's result is the call or the
    /// read that the operation records.
    pub fn expression(&self, expression_id: FactId) -> Expression {
        // return an expression that is no operation's result from the file's list
        let Some(operation_index) = to_operation_index(expression_id) else {
            return self
                .expressions
                .get(expression_id as usize)
                .copied()
                .unwrap_or(Expression::Unknown);
        };

        // read the operation as the expression that its result is
        let Some(operation_fact) = self.operations.get(operation_index) else {
            return Expression::Unknown;
        };
        operation_fact
            .kind
            .to_expression(operation_fact.receiver, operation_fact.name)
    }

    /// Returns a key of a value. Two reads of one member are two values, so their key holds the value before the member
    /// and the member's name.
    pub fn to_value_key(&self, expression_id: FactId) -> (FactId, FactId) {
        match self.expression(expression_id) {
            Expression::Member {
                receiver_id,
                member_name,
            } => (receiver_id, member_name),
            _ => (expression_id, NO_FACT),
        }
    }

    /// Returns the argument expressions of an operation.
    pub fn list_arguments(&self, operation_fact: &OperationFact) -> &[FactId] {
        let first_index = operation_fact.first_argument as usize;
        self.arguments
            .get(first_index..first_index + usize::from(operation_fact.argument_count))
            .unwrap_or_default()
    }

    /// Returns the first argument expression of an operation.
    pub fn first_argument(&self, operation_fact: &OperationFact) -> Option<FactId> {
        self.list_arguments(operation_fact).first().copied()
    }

    /// Says whether the file alone shows an expression to be a compile-time constant.
    pub fn is_constant(&self, expression_id: FactId) -> bool {
        self.constants.binary_search(&expression_id).is_ok()
    }

    /// Lists the name of each extension method and of each C# extension property with the type that declares it.
    pub fn list_extensions(&self) -> impl Iterator<Item = (FactId, FactId)> {
        let extension_methods = self
            .functions
            .iter()
            .filter(|function_fact| function_fact.extension_receiver != NO_FACT)
            .map(|function_fact| (function_fact.name, function_fact.owner));

        // C# 14 declares a property in an `extension` block
        let extension_properties = self
            .fields
            .iter()
            .filter(|field_fact| self.is_csharp() && field_fact.extension_receiver != NO_FACT)
            .map(|field_fact| (field_fact.name, field_fact.owner));
        extension_methods.chain(extension_properties)
    }

    /// Returns the name of a written type without its type arguments.
    pub fn to_written_name(&self, written_type_id: FactId) -> FactId {
        self.written_types
            .get(written_type_id as usize)
            .map_or(NO_FACT, |written_type| written_type.name)
    }

    /// Says whether the file is Kotlin.
    pub fn is_kotlin(&self) -> bool {
        self.language == SyntaxLanguage::Kotlin
    }

    /// Says whether the file is C#.
    pub fn is_csharp(&self) -> bool {
        self.language == SyntaxLanguage::CSharp
    }

    /// Says whether the file is Swift.
    pub fn is_swift(&self) -> bool {
        self.language == SyntaxLanguage::Swift
    }
}

/// Returns a count as an index in a list. A count past the limit is the missing index.
pub fn to_fact_id(item_count: usize) -> FactId {
    FactId::try_from(item_count).unwrap_or(NO_FACT)
}

/// Returns the expression id that stands for the result of an operation.
pub fn to_result_id(operation_index: usize) -> FactId {
    FactId::try_from(operation_index).map_or(NO_FACT, |operation_id| OPERATION_RESULT | operation_id)
}

/// Returns the index of the operation whose result an expression id stands for.
pub fn to_operation_index(expression_id: FactId) -> Option<usize> {
    (expression_id != NO_FACT && expression_id & OPERATION_RESULT != 0)
        .then_some((expression_id & !OPERATION_RESULT) as usize)
}

/// Holds a name with the first line that writes it.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct NameUse {
    /// Marks the name.
    pub name: FactId,
    /// Holds the line.
    pub line: u32,
}
