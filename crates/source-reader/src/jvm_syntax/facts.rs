//! Holds what a Java or Kotlin file declares and uses until every file of the read is known.

use crate::language::SyntaxLanguage;

/// Marks a place in one of a file's lists, or a name of the read.
pub type FactId = u32;

/// Marks a missing place in a list.
pub const NO_FACT: FactId = u32::MAX;

/// Marks the expression that has no known type. Every file holds that expression first.
pub const UNKNOWN_EXPRESSION: FactId = 0;

/// Names the written type of an array. The array's one argument is its element type.
pub const ARRAY_TYPE_NAME: &str = "[]";

/// Marks an expression id that stands for what a use yields. The other bits hold the use's place.
pub const USE_RESULT: FactId = 1 << 31;

/// Limits the uses that one file keeps.
// ponytail: a file keeps its first uses and loses the candidates of later ones. raise the limit if a real file hits it
pub const MAXIMUM_USES: usize = 4096;

/// Limits the expressions that one file keeps.
pub const MAXIMUM_EXPRESSIONS: usize = 16_384;

/// Holds one file's declarations and uses. A name is its place among the read's names.
#[derive(Debug, Eq, PartialEq)]
pub struct JvmFileFacts {
    /// Names the file's language.
    pub language: SyntaxLanguage,
    /// Names the declared package, or nothing for the root package.
    pub package_name: FactId,
    /// Names the class that a `@file:JvmName` gives a Kotlin file's top-level declarations.
    pub facade_name: FactId,
    /// Lists the imports in source order.
    pub imports: Vec<JvmImport>,
    /// Lists the Kotlin type aliases.
    pub type_aliases: Vec<JvmTypeAlias>,
    /// Lists every declared type. A nested type follows its container.
    pub types: Vec<JvmType>,
    /// Lists every field, property and record component.
    pub fields: Vec<JvmField>,
    /// Lists every method, constructor and top-level function.
    pub functions: Vec<JvmFunction>,
    /// Lists the types as the file writes them.
    pub written_types: Vec<WrittenType>,
    /// Lists the expressions that no use yields. A later expression only builds on earlier ones.
    pub expressions: Vec<JvmExpression>,
    /// Lists the expressions that the file alone shows to be compile-time constants, in rising order.
    pub constants: Vec<FactId>,
    /// Lists the argument expressions of every use, one use after another.
    pub arguments: Vec<FactId>,
    /// Lists the loops and the lambdas that a use sits in.
    pub contexts: Vec<JvmContext>,
    /// Lists the calls, reads and constructions in source order.
    pub uses: Vec<JvmUse>,
    /// Lists each type name that the file writes, with the first line that writes it.
    pub type_uses: Vec<NameUse>,
    /// Lists each unbound value name that a Kotlin file reads, with the first line that reads it.
    pub value_uses: Vec<NameUse>,
}

impl JvmFileFacts {
    /// Starts the facts of a file with the unknown expression in its fixed place.
    pub fn new(language: SyntaxLanguage) -> Self {
        Self {
            language,
            package_name: NO_FACT,
            facade_name: NO_FACT,
            imports: Vec::new(),
            type_aliases: Vec::new(),
            types: Vec::new(),
            fields: Vec::new(),
            functions: Vec::new(),
            written_types: Vec::new(),
            expressions: vec![JvmExpression::Unknown],
            constants: Vec::new(),
            arguments: Vec::new(),
            contexts: Vec::new(),
            uses: Vec::new(),
            type_uses: Vec::new(),
            value_uses: Vec::new(),
        }
    }

    /// Returns an expression, or the unknown expression for a missing one. A use's result is the call or the read
    /// that the use records.
    pub fn expression(&self, expression_id: FactId) -> JvmExpression {
        // return an expression that is no use's result from the file's list
        let Some(use_place) = to_use_place(expression_id) else {
            return self
                .expressions
                .get(expression_id as usize)
                .copied()
                .unwrap_or(JvmExpression::Unknown);
        };

        // read the use as the expression that its result is
        let Some(jvm_use) = self.uses.get(use_place) else {
            return JvmExpression::Unknown;
        };
        jvm_use.kind.to_expression(jvm_use.receiver, jvm_use.name)
    }

    /// Returns the argument expressions of a use.
    pub fn list_arguments(&self, jvm_use: &JvmUse) -> &[FactId] {
        let first_place = jvm_use.first_argument as usize;
        self.arguments
            .get(first_place..first_place + usize::from(jvm_use.argument_count))
            .unwrap_or_default()
    }

    /// Says whether the file alone shows an expression to be a compile-time constant.
    pub fn is_constant(&self, expression_id: FactId) -> bool {
        self.constants.binary_search(&expression_id).is_ok()
    }

    /// Says whether the file is Kotlin.
    pub fn is_kotlin(&self) -> bool {
        self.language == SyntaxLanguage::Kotlin
    }
}

/// Returns a count as a place in a list. A count past the limit of places is the missing place.
pub fn to_fact_id(item_count: usize) -> FactId {
    FactId::try_from(item_count).unwrap_or(NO_FACT)
}

/// Returns the place of the use whose result an expression id stands for.
pub fn to_use_place(expression_id: FactId) -> Option<usize> {
    (expression_id != NO_FACT && expression_id & USE_RESULT != 0).then_some((expression_id & !USE_RESULT) as usize)
}

/// Holds one import.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct JvmImport {
    /// Names what the import brings in, with its package and without a wildcard's star.
    pub name: FactId,
    /// Holds the name that a Kotlin import gives the declaration in this file.
    pub alias: FactId,
    /// Marks an import of every name of a package or a type.
    pub is_wildcard: bool,
    /// Marks a Java import of a type's static members.
    pub is_static: bool,
    /// Holds the import's line.
    pub line: u32,
}

/// Holds one declared type.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct JvmType {
    /// Holds the type's own name, or nothing for an anonymous class.
    pub name: FactId,
    /// Marks the type that contains this type.
    pub container: FactId,
    /// Lists the written types that this type extends or implements.
    pub supertypes: Vec<FactId>,
    /// Lists the type's annotations.
    pub annotations: Vec<JvmAnnotation>,
    /// Marks a type that only its own file can use.
    pub is_private: bool,
    /// Marks a Kotlin companion object. Callers reach its members through the containing class.
    pub is_companion: bool,
}

/// Holds one annotation of a declaration.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct JvmAnnotation {
    /// Marks the annotation's name as written.
    pub name: FactId,
    /// Holds the annotation's line.
    pub line: u32,
    /// Marks the first literal text among the annotation's arguments.
    pub literal_id: FactId,
    /// Says how a relation annotation fetches.
    pub fetch_mode: FetchMode,
    /// Marks a query text that fetches a relation with the rows.
    pub has_join_fetch: bool,
}

/// Says how a relation annotation fetches.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum FetchMode {
    /// Leaves the fetch to the annotation's default.
    Unset,
    /// Reads the relation when code first uses it.
    Lazy,
    /// Reads the relation with its owner.
    Eager,
}

/// Holds one method, constructor or top-level function.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct JvmFunction {
    /// Holds the function's name. A constructor has its type's name.
    pub name: FactId,
    /// Marks the type that declares the function, or nothing for a Kotlin top-level function.
    pub owner: FactId,
    /// Marks the written type that a Kotlin extension function extends.
    pub extension_receiver: FactId,
    /// Marks the declared return type.
    pub return_type: FactId,
    /// Lists the declared parameter types.
    pub parameters: Vec<FactId>,
    /// Lists the function's annotations.
    pub annotations: Vec<JvmAnnotation>,
    /// Holds the declaration's line.
    pub line: u32,
    /// Marks a function that only its own file or type can use.
    pub is_private: bool,
    /// Marks a Kotlin suspending function.
    pub is_suspend: bool,
}

/// Holds one field, property or record component.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct JvmField {
    /// Holds the field's name.
    pub name: FactId,
    /// Marks the type that declares the field, or nothing for a Kotlin top-level property.
    pub owner: FactId,
    /// Marks the declared type.
    pub written_type: FactId,
    /// Marks the written type that a Kotlin extension property extends.
    pub extension_receiver: FactId,
    /// Lists the field's annotations.
    pub annotations: Vec<JvmAnnotation>,
    /// Marks a field that only its own file or type can use.
    pub is_private: bool,
    /// Marks a compile-time constant. A Java `static final` field or a Kotlin `const val` with a literal value is one.
    pub is_constant: bool,
}

/// Holds one Kotlin type alias.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct JvmTypeAlias {
    /// Holds the alias.
    pub name: FactId,
    /// Marks the written type that the alias stands for.
    pub written_type: FactId,
    /// Marks an alias that only its own file can use.
    pub is_private: bool,
}

/// Holds a type as a file writes it.
#[derive(Clone, Debug, Eq, Hash, PartialEq)]
pub struct WrittenType {
    /// Marks the type's name as written, with any qualifying names. An array has the name `[]`.
    pub name: FactId,
    /// Lists the written types between the angle brackets, or an array's element type.
    pub arguments: Vec<FactId>,
}

/// Holds what the file's syntax says about one value.
#[derive(Clone, Copy, Debug, Eq, Hash, PartialEq)]
pub enum JvmExpression {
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
    /// Holds the instance of a declared type of the file, or the file's top level.
    Own(FactId),
}

/// Says what a loop or a lambda is.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum JvmContextKind {
    /// Marks a loop statement.
    Loop,
    /// Marks a lambda that a call takes.
    Lambda,
}

/// Holds a loop or a lambda that uses sit in.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct JvmContext {
    /// Marks the loop or lambda around this one, inside the same function.
    pub parent: FactId,
    /// Says what the context is.
    pub kind: JvmContextKind,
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

/// Says what a use does.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum JvmUseKind {
    /// Calls a member of a receiver.
    Call,
    /// Calls a name with no receiver.
    BareCall,
    /// Reads a member of a receiver.
    Read,
    /// Constructs a written type.
    Construct,
}

impl JvmUseKind {
    /// Returns the expression of what a use of this kind yields. The file alone knows no type for a construction.
    pub fn to_expression(self, receiver_id: FactId, member_name: FactId) -> JvmExpression {
        match self {
            Self::Call | Self::BareCall => JvmExpression::Result {
                receiver_id,
                member_name,
            },
            Self::Read => JvmExpression::Member {
                receiver_id,
                member_name,
            },
            Self::Construct => JvmExpression::Unknown,
        }
    }
}

/// Holds one call, read or construction.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct JvmUse {
    /// Holds the line of the called or read name.
    pub line: u32,
    /// Marks the called or read name, or a constructed type's written name.
    pub name: FactId,
    /// Marks the receiver's expression.
    pub receiver: FactId,
    /// Marks the function around the use.
    pub function: FactId,
    /// Marks the innermost loop or lambda around the use, inside the same function.
    pub context: FactId,
    /// Marks the first of the use's arguments.
    pub first_argument: FactId,
    /// Counts the use's kept arguments.
    pub argument_count: u8,
    /// Says what the use does.
    pub kind: JvmUseKind,
    /// Marks a use whose result only gives its id.
    pub is_id_read: bool,
    /// Marks a use that the code gives more arguments than the use keeps.
    pub has_more_arguments: bool,
}

/// Holds a name with the first line that writes it.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct NameUse {
    /// Marks the name.
    pub name: FactId,
    /// Holds the line.
    pub line: u32,
}
