//! Packs a file's facts into one run of bytes. A read keeps the facts of every Java and Kotlin file until it links
//! the files, and the packed facts take a fraction of the lists' memory.

// the number writer and reader, then what a file declares and what its code uses
mod packed_declarations;
mod packed_numbers;
mod packed_uses;

use crate::jvm_syntax::facts::JvmFileFacts;
use crate::jvm_syntax::packed_facts::packed_declarations::{
    read_field, read_function, read_import, read_type, read_type_alias, read_written_type, write_field, write_function,
    write_import, write_type, write_type_alias, write_written_type,
};
use crate::jvm_syntax::packed_facts::packed_numbers::{FactReader, FactWriter};
use crate::jvm_syntax::packed_facts::packed_uses::{
    read_context, read_expression, read_name_use, read_use, write_context, write_expression, write_name_use, write_use,
};
use crate::language::SyntaxLanguage;

/// Says how much of a file's packed facts a caller needs.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum FactScope {
    /// Reads the file's package, imports, types, members and written types.
    Declarations,
    /// Reads the declarations and what the file's code uses.
    Everything,
}

/// Packs a file's facts.
pub fn pack_facts(file_facts: &JvmFileFacts) -> Box<[u8]> {
    let mut fact_writer = FactWriter::default();
    fact_writer.write_number(u32::from(file_facts.is_kotlin()));
    fact_writer.write_id(file_facts.package_name);
    fact_writer.write_id(file_facts.facade_name);

    // write what the file declares
    fact_writer.write_list(&file_facts.imports, write_import);
    fact_writer.write_list(&file_facts.type_aliases, write_type_alias);
    fact_writer.write_list(&file_facts.types, write_type);
    fact_writer.write_list(&file_facts.fields, write_field);
    fact_writer.write_list(&file_facts.functions, write_function);
    fact_writer.write_list(&file_facts.written_types, write_written_type);

    // write what the file's code uses. the first expression is always the unknown one
    fact_writer.write_list(file_facts.expressions.get(1..).unwrap_or_default(), write_expression);
    fact_writer.write_rising_ids(&file_facts.constants);
    fact_writer.write_list(&file_facts.contexts, write_context);
    fact_writer.write_list(&file_facts.uses, |fact_writer, jvm_use| {
        write_use(fact_writer, jvm_use, file_facts)
    });

    // write the names that the code reads as a type or as a value
    fact_writer.write_list(&file_facts.type_uses, write_name_use);
    fact_writer.write_list(&file_facts.value_uses, write_name_use);
    fact_writer.packed_bytes.into_boxed_slice()
}

/// Reads a file's packed facts back into their lists.
pub fn unpack_facts(packed_facts: &[u8], fact_scope: FactScope) -> JvmFileFacts {
    let mut fact_reader = FactReader::new(packed_facts);
    let language = if fact_reader.read_number() == 0 {
        SyntaxLanguage::Java
    } else {
        SyntaxLanguage::Kotlin
    };

    // start the facts with the file's package and its facade name
    let mut file_facts = JvmFileFacts::new(language);
    file_facts.package_name = fact_reader.read_id();
    file_facts.facade_name = fact_reader.read_id();

    // read what the file declares
    file_facts.imports = fact_reader.read_list(read_import);
    file_facts.type_aliases = fact_reader.read_list(read_type_alias);
    file_facts.types = fact_reader.read_list(read_type);
    file_facts.fields = fact_reader.read_list(read_field);
    file_facts.functions = fact_reader.read_list(read_function);
    file_facts.written_types = fact_reader.read_list(read_written_type);

    // stop before the file's code if the caller needs the declarations alone
    if fact_scope == FactScope::Declarations {
        return file_facts;
    }

    // read what the file's code uses, after the unknown expression that every file starts with
    file_facts.expressions.extend(fact_reader.read_list(read_expression));
    file_facts.constants = fact_reader.read_rising_ids();
    file_facts.contexts = fact_reader.read_list(read_context);

    // read each use and move its arguments to the file's one list of arguments
    let use_count = fact_reader.read_count();
    for _ in 0..use_count {
        let jvm_use = read_use(&mut fact_reader, &mut file_facts.arguments);
        file_facts.uses.push(jvm_use);
    }

    // read the names that the file's code reads as types and as values
    file_facts.type_uses = fact_reader.read_list(read_name_use);
    file_facts.value_uses = fact_reader.read_list(read_name_use);
    file_facts
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::jvm_syntax::names::JvmNames;
    use crate::jvm_syntax::read_jvm_facts;
    use crate::syntax_tree::{PARSE_TIME_LIMIT, parse_source, to_tree};

    /// Holds a Java class with each kind of declaration and use that the facts keep.
    const JAVA_TEXT: &str = r#"package com.acme.orders;

import static java.util.Objects.requireNonNull;
import jakarta.persistence.*;
import java.util.List;

@Entity
@Table(name = "orders")
public class Order extends Record implements Audited {
    static final String TABLE = "orders";
    @OneToMany(mappedBy = "order", fetch = FetchType.LAZY)
    private List<Item> items;

    Order(OrderRepository repository) {
        for (Order order : repository.findAll()) {
            order.items.stream().map(item -> item.getName()).forEach(name -> requireNonNull(name));
        }
        new Thread(() -> repository.save(this)).start();
    }

    <T extends Comparable<T>> String name(T[] values, int... sizes) {
        return TABLE + "-" + values.length;
    }

    enum Status { OPEN }
}
"#;

    /// Holds a Kotlin file with each kind of declaration and use that the facts keep.
    const KOTLIN_TEXT: &str = r#"@file:JvmName("Orders")

package com.acme.orders

import kotlinx.coroutines.Dispatchers
import okhttp3.OkHttpClient as Http

typealias Orders = List<Order>

const val TABLE = "orders"

class OrderService(private val repository: OrderRepository) {
    @get:OneToMany
    val items: List<Item> = emptyList()

    suspend fun load(ids: List<Long>): Orders = withContext(Dispatchers.IO) {
        ids.chunked(10).flatMap { chunk -> chunk.map { id -> repository.findById(id) } }
    }

    companion object {
        fun create(): OrderService = OrderService(OrderRepository())
    }
}

fun Order.toDto(): String = "$TABLE ${this.id}"
"#;

    /// Reads a source's facts.
    fn read_facts(source_text: &str, language: SyntaxLanguage) -> JvmFileFacts {
        let syntax_root = parse_source(source_text, language, PARSE_TIME_LIMIT).ok().unwrap();
        read_jvm_facts(
            to_tree(&syntax_root).root_node(),
            source_text,
            language,
            &JvmNames::default(),
        )
    }

    #[test]
    fn unpacks_the_facts_that_it_packed() {
        for (source_text, language) in [(JAVA_TEXT, SyntaxLanguage::Java), (KOTLIN_TEXT, SyntaxLanguage::Kotlin)] {
            let file_facts = read_facts(source_text, language);
            assert!(!file_facts.uses.is_empty() && !file_facts.contexts.is_empty() && !file_facts.functions.is_empty());
            assert_eq!(
                unpack_facts(&pack_facts(&file_facts), FactScope::Everything),
                file_facts
            );
        }
    }

    #[test]
    fn unpacks_the_declarations_alone() {
        for (source_text, language) in [(JAVA_TEXT, SyntaxLanguage::Java), (KOTLIN_TEXT, SyntaxLanguage::Kotlin)] {
            let file_facts = read_facts(source_text, language);
            let declared_facts = unpack_facts(&pack_facts(&file_facts), FactScope::Declarations);

            // expect the file's package, facade name, imports and type aliases
            assert_eq!(declared_facts.package_name, file_facts.package_name);
            assert_eq!(declared_facts.facade_name, file_facts.facade_name);
            assert_eq!(declared_facts.imports, file_facts.imports);
            assert_eq!(declared_facts.type_aliases, file_facts.type_aliases);

            // expect each declared type and member and nothing of the file's code
            assert_eq!(declared_facts.types, file_facts.types);
            assert_eq!(declared_facts.fields, file_facts.fields);
            assert_eq!(declared_facts.functions, file_facts.functions);
            assert_eq!(declared_facts.written_types, file_facts.written_types);
            assert!(declared_facts.uses.is_empty() && declared_facts.contexts.is_empty());
        }
    }
}
