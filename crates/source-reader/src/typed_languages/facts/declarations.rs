//! Holds what a Java, Kotlin or C# file declares: its imports, its types with their members, and the types as the file
//! writes them.

use crate::name_table::FactId;

/// Holds one import.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct ImportFact {
    /// Names what the import brings in, with its package and without a wildcard's star.
    pub name: FactId,
    /// Holds the name that a Kotlin import gives the declaration in this file.
    pub alias: FactId,
    /// Marks an import of every name of a package or a type.
    pub is_wildcard: bool,
    /// Marks an import of a type's static members in Java or C#.
    pub is_static: bool,
    /// Marks a C# using that counts in every file of the project.
    pub is_global: bool,
    /// Marks a C# using inside a namespace. Its names come before those of the namespaces around it.
    pub is_inside_namespace: bool,
    /// Holds the import's line.
    pub line: u32,
}

/// Holds one declared type.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct TypeFact {
    /// Holds the type's own name, or nothing for an anonymous class.
    pub name: FactId,
    /// Marks the type that contains this type.
    pub container: FactId,
    /// Names the package or the namespace of the type, or nothing for the root package.
    pub package_name: FactId,
    /// Lists the written types that this type extends or implements.
    pub supertypes: Vec<FactId>,
    /// Lists the type's annotations.
    pub annotations: Vec<AnnotationFact>,
    /// Marks a type that only its own file can use.
    pub is_private: bool,
    /// Marks a Kotlin companion object. Callers reach its members through the containing class.
    pub is_companion: bool,
    /// Marks one part of a C# type that other files can continue.
    pub is_partial: bool,
    /// Marks a Swift extension that only some values of its type have, as `extension Array where Element == Order`
    /// does.
    pub is_constrained: bool,
}

/// Holds one annotation of a declaration.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct AnnotationFact {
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
pub struct FunctionFact {
    /// Holds the function's name. A constructor has its type's name.
    pub name: FactId,
    /// Marks the type that declares the function, or nothing for a Kotlin top-level function.
    pub owner: FactId,
    /// Marks the written type that a Kotlin or C# extension function extends.
    pub extension_receiver: FactId,
    /// Marks the declared return type.
    pub return_type: FactId,
    /// Lists the declared parameter types.
    pub parameters: Vec<FactId>,
    /// Lists the function's annotations.
    pub annotations: Vec<AnnotationFact>,
    /// Holds the declaration's line.
    pub line: u32,
    /// Marks a function that only its own file or type can use.
    pub is_private: bool,
    /// Marks a Kotlin suspending function or an async one of C# or Swift.
    pub is_suspend: bool,
    /// Marks a C# local function. Only the function around it can call it.
    pub is_local: bool,
    /// Counts the parameters that every call of a C# function gives a value.
    pub required_count: u8,
    /// Marks a C# function whose last parameter takes any number of arguments.
    pub has_variable_arguments: bool,
    /// Marks a C# method that is declared with no code, such as one of an interface.
    pub has_no_code: bool,
    /// Marks a C# function that any other code can call.
    pub is_public: bool,
    /// Marks a C# function that returns only values that its code writes. Only a Security read marks one.
    pub has_fixed_result: bool,
    /// Marks a Swift function of the type itself and not of its values.
    pub is_static: bool,
    /// Holds the parameters of a Swift function as a call writes them, such as `id:limit=:`, or nothing.
    pub labels: FactId,
}

/// Holds one field, property or record component.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct FieldFact {
    /// Holds the field's name.
    pub name: FactId,
    /// Marks the type that declares the field, or nothing for a Kotlin top-level property.
    pub owner: FactId,
    /// Marks the declared type.
    pub written_type: FactId,
    /// Marks the written type that a Kotlin or C# extension property extends.
    pub extension_receiver: FactId,
    /// Lists the field's annotations.
    pub annotations: Vec<AnnotationFact>,
    /// Marks a field that only its own file or type can use.
    pub is_private: bool,
    /// Marks a compile-time constant, such as a Java `static final` field, a Kotlin `const val` or a C# `static
    /// readonly` field with a literal value.
    pub is_constant: bool,
    /// Marks a C# property that a subclass can replace. Entity Framework loads such a relation on its first read.
    pub is_virtual: bool,
    /// Marks a C# `static readonly` list that holds as many items as the code writes.
    pub is_fixed_size_list: bool,
    /// Marks a constant C# text with a query that reads every row.
    pub is_unlimited_select: bool,
    /// Marks a C# property whose own code loads a relation on its first read.
    pub is_loaded_on_read: bool,
    /// Marks a Swift property of the type itself and not of its values.
    pub is_static: bool,
    /// Marks a Swift property with code of its own.
    pub has_code: bool,
}

/// Holds one Kotlin type alias or the alias of a C# using.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct TypeAliasFact {
    /// Holds the alias.
    pub name: FactId,
    /// Marks the written type that the alias stands for.
    pub written_type: FactId,
    /// Marks an alias that only its own file can use.
    pub is_private: bool,
    /// Marks the alias of a C# using that stands inside a namespace. It comes before the types of the outer namespaces.
    pub is_inside_namespace: bool,
}

/// Holds a type as a file writes it.
#[derive(Clone, Debug, Eq, Hash, PartialEq)]
pub struct WrittenType {
    /// Marks the type's name as written, with any qualifying names. An array has the name `[]`.
    pub name: FactId,
    /// Lists the written types between the angle brackets, or an array's element type.
    pub arguments: Vec<FactId>,
}
