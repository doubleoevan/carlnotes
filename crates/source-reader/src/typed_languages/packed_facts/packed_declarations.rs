//! Writes and reads the imports, type aliases, types, fields, functions and written types of a file.

use crate::packed_numbers::{FactReader, FactWriter};
use crate::typed_languages::facts::{
    AnnotationFact, FactId, FetchMode, FieldFact, FunctionFact, ImportFact, NO_FACT, TypeAliasFact, TypeFact,
    WrittenType,
};

/// Writes an import.
pub(super) fn write_import(fact_writer: &mut FactWriter, import_fact: &ImportFact) {
    fact_writer.write_id(import_fact.name);
    fact_writer.write_id(import_fact.alias);
    fact_writer.write_flags(&[
        import_fact.is_wildcard,
        import_fact.is_static,
        import_fact.is_global,
        import_fact.is_inside_namespace,
    ]);
    fact_writer.write_line(import_fact.line);
}

/// Reads an import.
pub(super) fn read_import(fact_reader: &mut FactReader<'_>) -> ImportFact {
    let (import_name, alias_name) = (fact_reader.read_id(), fact_reader.read_id());
    let [is_wildcard, is_static, is_global, is_inside_namespace] = fact_reader.read_flags();
    ImportFact {
        name: import_name,
        alias: alias_name,
        is_wildcard,
        is_static,
        is_global,
        is_inside_namespace,
        line: fact_reader.read_line(),
    }
}

/// Writes a type alias.
pub(super) fn write_type_alias(fact_writer: &mut FactWriter, type_alias: &TypeAliasFact) {
    fact_writer.write_id(type_alias.name);
    fact_writer.write_id(type_alias.written_type);
    fact_writer.write_flags(&[type_alias.is_private, type_alias.is_inside_namespace]);
}

/// Reads a type alias.
pub(super) fn read_type_alias(fact_reader: &mut FactReader<'_>) -> TypeAliasFact {
    let (alias_name, written_type) = (fact_reader.read_id(), fact_reader.read_id());
    let [is_private, is_inside_namespace] = fact_reader.read_flags();
    TypeAliasFact {
        name: alias_name,
        written_type,
        is_private,
        is_inside_namespace,
    }
}

/// Writes a declared type. Only a type outside the file's package takes the bytes of a package of its own.
pub(super) fn write_type(fact_writer: &mut FactWriter, type_fact: &TypeFact, file_package: FactId) {
    fact_writer.write_id(type_fact.name);
    fact_writer.write_id(type_fact.container);
    fact_writer.write_ids(&type_fact.supertypes);
    write_annotations(fact_writer, &type_fact.annotations);

    // write how the type is marked and the package that differs from the file's
    let has_own_package = type_fact.package_name != file_package;
    fact_writer.write_flags(&[
        type_fact.is_private,
        type_fact.is_companion,
        type_fact.is_partial,
        type_fact.is_constrained,
        has_own_package,
    ]);
    if has_own_package {
        fact_writer.write_id(type_fact.package_name);
    }
}

/// Reads a declared type.
pub(super) fn read_type(fact_reader: &mut FactReader<'_>, file_package: FactId) -> TypeFact {
    let (type_name, container_id) = (fact_reader.read_id(), fact_reader.read_id());
    let supertype_ids = fact_reader.read_ids();
    let annotation_facts = read_annotations(fact_reader);
    let [is_private, is_companion, is_partial, is_constrained, has_own_package] = fact_reader.read_flags();
    TypeFact {
        name: type_name,
        container: container_id,
        package_name: if has_own_package {
            fact_reader.read_id()
        } else {
            file_package
        },
        supertypes: supertype_ids,
        annotations: annotation_facts,
        is_private,
        is_companion,
        is_partial,
        is_constrained,
    }
}

/// Writes a declaration's annotations. Their lines start over at each declaration.
fn write_annotations(fact_writer: &mut FactWriter, annotation_facts: &[AnnotationFact]) {
    let declaration_line = fact_writer.previous_line;
    fact_writer.write_count(annotation_facts.len());
    for annotation_fact in annotation_facts {
        fact_writer.write_id(annotation_fact.name);
        fact_writer.write_line(annotation_fact.line);
        fact_writer.write_id(annotation_fact.literal_id);

        // write the fetch mode in the two lowest bits
        let fetch_bits = match annotation_fact.fetch_mode {
            FetchMode::Unset => [false, false],
            FetchMode::Lazy => [true, false],
            FetchMode::Eager => [false, true],
        };
        fact_writer.write_flags(&[fetch_bits[0], fetch_bits[1], annotation_fact.has_join_fetch]);
    }
    fact_writer.previous_line = declaration_line;
}

/// Reads a declaration's annotations.
fn read_annotations(fact_reader: &mut FactReader<'_>) -> Vec<AnnotationFact> {
    let declaration_line = fact_reader.previous_line;
    let annotation_count = fact_reader.read_count();
    let mut annotation_facts = Vec::with_capacity(annotation_count);
    for _ in 0..annotation_count {
        let annotation_name = fact_reader.read_id();
        let line = fact_reader.read_line();
        let literal_id = fact_reader.read_id();

        // read the fetch mode from the two lowest bits
        let [is_lazy, is_eager, has_join_fetch] = fact_reader.read_flags();
        let fetch_mode = match (is_lazy, is_eager) {
            (true, _) => FetchMode::Lazy,
            (false, true) => FetchMode::Eager,
            (false, false) => FetchMode::Unset,
        };
        annotation_facts.push(AnnotationFact {
            name: annotation_name,
            line,
            literal_id,
            fetch_mode,
            has_join_fetch,
        });
    }
    fact_reader.previous_line = declaration_line;
    annotation_facts
}

/// Writes a field.
pub(super) fn write_field(fact_writer: &mut FactWriter, field_fact: &FieldFact) {
    fact_writer.write_id(field_fact.name);
    fact_writer.write_id(field_fact.owner);
    fact_writer.write_id(field_fact.written_type);
    fact_writer.write_id(field_fact.extension_receiver);
    write_annotations(fact_writer, &field_fact.annotations);
    fact_writer.write_flags(&[
        field_fact.is_private,
        field_fact.is_constant,
        field_fact.is_virtual,
        field_fact.is_fixed_size_list,
        field_fact.is_unlimited_select,
        field_fact.is_loaded_on_read,
        field_fact.is_static,
        field_fact.has_code,
    ]);
}

/// Reads a field.
pub(super) fn read_field(fact_reader: &mut FactReader<'_>) -> FieldFact {
    let (field_name, owner_id, written_type, extension_receiver) = (
        fact_reader.read_id(),
        fact_reader.read_id(),
        fact_reader.read_id(),
        fact_reader.read_id(),
    );
    let annotation_facts = read_annotations(fact_reader);
    let [
        is_private,
        is_constant,
        is_virtual,
        is_fixed_size_list,
        is_unlimited_select,
        is_loaded_on_read,
        is_static,
        has_code,
    ] = fact_reader.read_flags();
    FieldFact {
        name: field_name,
        owner: owner_id,
        written_type,
        extension_receiver,
        annotations: annotation_facts,
        is_private,
        is_constant,
        is_virtual,
        is_fixed_size_list,
        is_unlimited_select,
        is_loaded_on_read,
        is_static,
        has_code,
    }
}

/// Writes a function.
pub(super) fn write_function(fact_writer: &mut FactWriter, function_fact: &FunctionFact) {
    // write the names that the function's signature gives
    fact_writer.write_id(function_fact.name);
    fact_writer.write_id(function_fact.owner);
    fact_writer.write_id(function_fact.extension_receiver);
    fact_writer.write_id(function_fact.return_type);
    fact_writer.write_ids(&function_fact.parameters);

    // write where the function sits and how it is marked
    fact_writer.write_line(function_fact.line);
    write_annotations(fact_writer, &function_fact.annotations);
    let has_labels = function_fact.labels != NO_FACT;
    fact_writer.write_flags(&[
        function_fact.is_private,
        function_fact.is_suspend,
        function_fact.is_local,
        function_fact.has_variable_arguments,
        function_fact.has_no_code,
        function_fact.is_public,
        function_fact.has_fixed_result,
        function_fact.is_static,
        has_labels,
    ]);
    if has_labels {
        fact_writer.write_id(function_fact.labels);
    }
    fact_writer.write_count(usize::from(function_fact.required_count));
}

/// Reads a function.
pub(super) fn read_function(fact_reader: &mut FactReader<'_>) -> FunctionFact {
    let (function_name, owner_id, extension_receiver, return_type) = (
        fact_reader.read_id(),
        fact_reader.read_id(),
        fact_reader.read_id(),
        fact_reader.read_id(),
    );
    let parameter_types = fact_reader.read_ids();
    let line = fact_reader.read_line();
    let annotation_facts = read_annotations(fact_reader);
    let [
        is_private,
        is_suspend,
        is_local,
        has_variable_arguments,
        has_no_code,
        is_public,
        has_fixed_result,
        is_static,
        has_labels,
    ] = fact_reader.read_flags();
    let labels = if has_labels {
        fact_reader.read_id()
    } else {
        NO_FACT
    };
    let required_count = u8::try_from(fact_reader.read_count()).unwrap_or(u8::MAX);
    FunctionFact {
        name: function_name,
        owner: owner_id,
        extension_receiver,
        return_type,
        parameters: parameter_types,
        annotations: annotation_facts,
        line,
        is_private,
        is_suspend,
        is_local,
        required_count,
        has_variable_arguments,
        has_no_code,
        is_public,
        has_fixed_result,
        is_static,
        labels,
    }
}

/// Writes a written type.
pub(super) fn write_written_type(fact_writer: &mut FactWriter, written_type: &WrittenType) {
    fact_writer.write_id(written_type.name);
    fact_writer.write_ids(&written_type.arguments);
}

/// Reads a written type.
pub(super) fn read_written_type(fact_reader: &mut FactReader<'_>) -> WrittenType {
    WrittenType {
        name: fact_reader.read_id(),
        arguments: fact_reader.read_ids(),
    }
}
