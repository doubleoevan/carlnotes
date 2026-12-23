//! Writes and reads the imports, type aliases, types, fields, functions and written types of a file.

use crate::jvm_syntax::facts::{
    FetchMode, JvmAnnotation, JvmField, JvmFunction, JvmImport, JvmType, JvmTypeAlias, WrittenType,
};
use crate::jvm_syntax::packed_facts::packed_numbers::{FactReader, FactWriter};

/// Writes an import.
pub(super) fn write_import(fact_writer: &mut FactWriter, jvm_import: &JvmImport) {
    fact_writer.write_id(jvm_import.name);
    fact_writer.write_id(jvm_import.alias);
    fact_writer.write_flags(&[jvm_import.is_wildcard, jvm_import.is_static]);
    fact_writer.write_line(jvm_import.line);
}

/// Reads an import.
pub(super) fn read_import(fact_reader: &mut FactReader<'_>) -> JvmImport {
    let (import_name, alias_name) = (fact_reader.read_id(), fact_reader.read_id());
    let [is_wildcard, is_static] = fact_reader.read_flags();
    JvmImport {
        name: import_name,
        alias: alias_name,
        is_wildcard,
        is_static,
        line: fact_reader.read_line(),
    }
}

/// Writes a type alias.
pub(super) fn write_type_alias(fact_writer: &mut FactWriter, type_alias: &JvmTypeAlias) {
    fact_writer.write_id(type_alias.name);
    fact_writer.write_id(type_alias.written_type);
    fact_writer.write_flags(&[type_alias.is_private]);
}

/// Reads a type alias.
pub(super) fn read_type_alias(fact_reader: &mut FactReader<'_>) -> JvmTypeAlias {
    let (alias_name, written_type) = (fact_reader.read_id(), fact_reader.read_id());
    let [is_private] = fact_reader.read_flags();
    JvmTypeAlias {
        name: alias_name,
        written_type,
        is_private,
    }
}

/// Writes a declared type.
pub(super) fn write_type(fact_writer: &mut FactWriter, jvm_type: &JvmType) {
    fact_writer.write_id(jvm_type.name);
    fact_writer.write_id(jvm_type.container);
    fact_writer.write_ids(&jvm_type.supertypes);
    write_annotations(fact_writer, &jvm_type.annotations);
    fact_writer.write_flags(&[jvm_type.is_private, jvm_type.is_companion]);
}

/// Reads a declared type.
pub(super) fn read_type(fact_reader: &mut FactReader<'_>) -> JvmType {
    let (type_name, container_id) = (fact_reader.read_id(), fact_reader.read_id());
    let supertype_ids = fact_reader.read_ids();
    let jvm_annotations = read_annotations(fact_reader);
    let [is_private, is_companion] = fact_reader.read_flags();
    JvmType {
        name: type_name,
        container: container_id,
        supertypes: supertype_ids,
        annotations: jvm_annotations,
        is_private,
        is_companion,
    }
}

/// Writes a declaration's annotations. Their lines start over at each declaration.
fn write_annotations(fact_writer: &mut FactWriter, jvm_annotations: &[JvmAnnotation]) {
    let declaration_line = fact_writer.previous_line;
    fact_writer.write_count(jvm_annotations.len());
    for jvm_annotation in jvm_annotations {
        fact_writer.write_id(jvm_annotation.name);
        fact_writer.write_line(jvm_annotation.line);
        fact_writer.write_id(jvm_annotation.literal_id);

        // write the fetch mode in the two lowest bits
        let fetch_bits = match jvm_annotation.fetch_mode {
            FetchMode::Unset => [false, false],
            FetchMode::Lazy => [true, false],
            FetchMode::Eager => [false, true],
        };
        fact_writer.write_flags(&[fetch_bits[0], fetch_bits[1], jvm_annotation.has_join_fetch]);
    }
    fact_writer.previous_line = declaration_line;
}

/// Reads a declaration's annotations.
fn read_annotations(fact_reader: &mut FactReader<'_>) -> Vec<JvmAnnotation> {
    let declaration_line = fact_reader.previous_line;
    let annotation_count = fact_reader.read_count();
    let mut jvm_annotations = Vec::with_capacity(annotation_count);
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
        jvm_annotations.push(JvmAnnotation {
            name: annotation_name,
            line,
            literal_id,
            fetch_mode,
            has_join_fetch,
        });
    }
    fact_reader.previous_line = declaration_line;
    jvm_annotations
}

/// Writes a field.
pub(super) fn write_field(fact_writer: &mut FactWriter, jvm_field: &JvmField) {
    fact_writer.write_id(jvm_field.name);
    fact_writer.write_id(jvm_field.owner);
    fact_writer.write_id(jvm_field.written_type);
    fact_writer.write_id(jvm_field.extension_receiver);
    write_annotations(fact_writer, &jvm_field.annotations);
    fact_writer.write_flags(&[jvm_field.is_private, jvm_field.is_constant]);
}

/// Reads a field.
pub(super) fn read_field(fact_reader: &mut FactReader<'_>) -> JvmField {
    let (field_name, owner_id, written_type, extension_receiver) = (
        fact_reader.read_id(),
        fact_reader.read_id(),
        fact_reader.read_id(),
        fact_reader.read_id(),
    );
    let jvm_annotations = read_annotations(fact_reader);
    let [is_private, is_constant] = fact_reader.read_flags();
    JvmField {
        name: field_name,
        owner: owner_id,
        written_type,
        extension_receiver,
        annotations: jvm_annotations,
        is_private,
        is_constant,
    }
}

/// Writes a function.
pub(super) fn write_function(fact_writer: &mut FactWriter, jvm_function: &JvmFunction) {
    // write the names that the function's signature gives
    fact_writer.write_id(jvm_function.name);
    fact_writer.write_id(jvm_function.owner);
    fact_writer.write_id(jvm_function.extension_receiver);
    fact_writer.write_id(jvm_function.return_type);
    fact_writer.write_ids(&jvm_function.parameters);

    // write where the function sits and how it is marked
    fact_writer.write_line(jvm_function.line);
    write_annotations(fact_writer, &jvm_function.annotations);
    fact_writer.write_flags(&[jvm_function.is_private, jvm_function.is_suspend]);
}

/// Reads a function.
pub(super) fn read_function(fact_reader: &mut FactReader<'_>) -> JvmFunction {
    let (function_name, owner_id, extension_receiver, return_type) = (
        fact_reader.read_id(),
        fact_reader.read_id(),
        fact_reader.read_id(),
        fact_reader.read_id(),
    );
    let parameter_types = fact_reader.read_ids();
    let line = fact_reader.read_line();
    let jvm_annotations = read_annotations(fact_reader);
    let [is_private, is_suspend] = fact_reader.read_flags();
    JvmFunction {
        name: function_name,
        owner: owner_id,
        extension_receiver,
        return_type,
        parameters: parameter_types,
        annotations: jvm_annotations,
        line,
        is_private,
        is_suspend,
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
