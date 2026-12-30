//! Packs a file's facts into one run of bytes. A read keeps the facts of every Java, Kotlin, C# and Swift file until it
//! links the files, and the packed facts take a fraction of the lists' memory.

// what a file declares, then what its code uses
mod packed_declarations;
mod packed_operations;

use crate::language::SyntaxLanguage;
use crate::packed_numbers::{FactReader, FactWriter};
use crate::typed_languages::facts::FileFacts;
use crate::typed_languages::packed_facts::packed_declarations::{
    read_field, read_function, read_import, read_type, read_type_alias, read_written_type, write_field, write_function,
    write_import, write_type, write_type_alias, write_written_type,
};
use crate::typed_languages::packed_facts::packed_operations::{
    read_context, read_expression, read_name_use, read_named_value, read_operation, write_context, write_expression,
    write_name_use, write_named_value, write_operation,
};

/// Says how much of a file's packed facts a caller needs.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum FactScope {
    /// Reads the file's package, imports, types, members and written types.
    Declarations,
    /// Reads the declarations and what the file's code uses.
    Everything,
}

/// Packs a file's facts.
pub fn pack_facts(file_facts: &FileFacts) -> Box<[u8]> {
    let mut fact_writer = FactWriter::default();
    fact_writer.write_number(match file_facts.language {
        SyntaxLanguage::Kotlin => 1,
        SyntaxLanguage::CSharp if file_facts.has_declared_names_only => 3,
        SyntaxLanguage::CSharp => 2,
        SyntaxLanguage::Swift => 4,
        _ => 0,
    });
    fact_writer.write_id(file_facts.package_name);
    fact_writer.write_id(file_facts.facade_name);

    // write what the file declares
    fact_writer.write_list(&file_facts.imports, write_import);
    fact_writer.write_list(&file_facts.type_aliases, write_type_alias);
    fact_writer.write_list(&file_facts.types, |fact_writer, type_fact| {
        write_type(fact_writer, type_fact, file_facts.package_name)
    });
    fact_writer.write_list(&file_facts.fields, write_field);
    fact_writer.write_list(&file_facts.functions, write_function);
    fact_writer.write_list(&file_facts.written_types, write_written_type);

    // write what the file's code uses. the first expression is always the unknown one
    fact_writer.write_list(file_facts.expressions.get(1..).unwrap_or_default(), write_expression);
    fact_writer.write_rising_ids(&file_facts.constants);
    fact_writer.write_list(&file_facts.named_values, write_named_value);
    fact_writer.write_list(&file_facts.contexts, write_context);
    fact_writer.write_list(&file_facts.operations, |fact_writer, operation_fact| {
        write_operation(fact_writer, operation_fact, file_facts)
    });

    // write the names that the code reads as a type or as a value
    fact_writer.write_list(&file_facts.type_uses, write_name_use);
    fact_writer.write_list(&file_facts.value_uses, write_name_use);
    fact_writer.write_rising_ids(&file_facts.names_without_dot);
    fact_writer.packed_bytes.into_boxed_slice()
}

/// Reads a file's packed facts back into their lists.
pub fn unpack_facts(packed_facts: &[u8], fact_scope: FactScope) -> FileFacts {
    let mut fact_reader = FactReader::new(packed_facts);
    let language_number = fact_reader.read_number();
    let language = match language_number {
        1 => SyntaxLanguage::Kotlin,
        2 | 3 => SyntaxLanguage::CSharp,
        4 => SyntaxLanguage::Swift,
        _ => SyntaxLanguage::Java,
    };

    // start the facts with the file's package and its facade name
    let mut file_facts = FileFacts::new(language);
    file_facts.has_declared_names_only = language_number == 3;
    file_facts.package_name = fact_reader.read_id();
    file_facts.facade_name = fact_reader.read_id();

    // read what the file declares
    file_facts.imports = fact_reader.read_list(read_import);
    file_facts.type_aliases = fact_reader.read_list(read_type_alias);
    file_facts.types = fact_reader.read_list(|fact_reader| read_type(fact_reader, file_facts.package_name));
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
    file_facts.named_values = fact_reader.read_list(read_named_value);
    file_facts.contexts = fact_reader.read_list(read_context);

    // read each operation and move its arguments to the file's one list of arguments
    let operation_count = fact_reader.read_count();
    for _ in 0..operation_count {
        let operation_fact = read_operation(&mut fact_reader, &mut file_facts.arguments);
        file_facts.operations.push(operation_fact);
    }

    // read the names that the file's code reads as types and as values
    file_facts.type_uses = fact_reader.read_list(read_name_use);
    file_facts.value_uses = fact_reader.read_list(read_name_use);
    file_facts.names_without_dot = fact_reader.read_rising_ids();
    file_facts
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::csharp_syntax::csharp_reader::{CSharpReaderInput, read_csharp};
    use crate::csharp_syntax::name_roles::NameRoles;
    use crate::jvm_syntax::read_jvm_facts;
    use crate::name_table::SharedNames;
    use crate::read_request::InspectionKind;
    use crate::syntax_tree::{PARSE_TIME_LIMIT, parse_source, to_tree};

    /// Holds a Java class with each kind of declaration and operation that the facts keep.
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

    /// Holds a Kotlin file with each kind of declaration and operation that the facts keep.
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

    /// Holds a C# file with each kind of declaration and operation that the facts keep.
    const CSHARP_TEXT: &str = r#"global using Acme.Shared;
using static System.Math;
using Orders = System.Collections.Generic.List<Acme.Order>;

namespace Acme
{
    using Acme.Inner;

    [ApiController]
    public partial class OrdersController(StoreContext context, HttpClient client) : ControllerBase
    {
        const string AllOrders = "select id from orders";
        static readonly string[] Regions = ["north", "south"];
        [BindProperty] public virtual Orders? Items { get; set; }

        [HttpGet]
        public async Task<Orders> List(string name, int page)
        {
            var task = client.GetStringAsync("https://acme.example/" + name);
            await Task.WhenAll(task, context.SaveAsync(1, 2, 3, 4, 5));
            foreach (var order in context.Orders) { order.Customer.Load(); }
            var start = new ProcessStartInfo { Arguments = task.Result };
            Regions.ToList().ForEach(async region => await connection.QueryAsync<Order>(AllOrders));
            var sort = page > 1 ? "select id" : "https://" + name;
            Show(sort, name, page, 1, 2, 3, 4, 5, 6, 7, 8, 9);
            return [];
            int Twice(int value) => value * 2;
        }
    }
}

namespace Acme.Billing
{
    file class Invoice { }
    static class Orders { extension(Order order) { public void Close() { } } }
}
"#;

    /// Lists a source of each language.
    const SOURCES: [(&str, SyntaxLanguage); 3] = [
        (JAVA_TEXT, SyntaxLanguage::Java),
        (KOTLIN_TEXT, SyntaxLanguage::Kotlin),
        (CSHARP_TEXT, SyntaxLanguage::CSharp),
    ];

    /// Reads a source's facts as a read of an inspection kind does.
    fn read_facts(source_text: &str, language: SyntaxLanguage, inspection_kind: InspectionKind) -> FileFacts {
        let syntax_root = parse_source(source_text, language, PARSE_TIME_LIMIT).ok().unwrap();
        let root_node = to_tree(&syntax_root).root_node();
        let shared_names = SharedNames::default();
        if language != SyntaxLanguage::CSharp {
            return read_jvm_facts(root_node, source_text, language, &shared_names);
        }

        // the facts of a C# source depend on the kind
        let reader_input = CSharpReaderInput {
            csharp_names: &shared_names,
            name_roles: &NameRoles::load(&shared_names).unwrap(),
            inspection_kind,
        };
        read_csharp(root_node, source_text, reader_input).file_facts
    }

    #[test]
    fn unpacks_the_facts_that_it_packed() {
        for (source_text, language) in SOURCES {
            for inspection_kind in [
                InspectionKind::Performance,
                InspectionKind::Security,
                InspectionKind::Upgrades,
            ] {
                let file_facts = read_facts(source_text, language, inspection_kind);
                assert!(
                    !file_facts.operations.is_empty()
                        && !file_facts.contexts.is_empty()
                        && !file_facts.functions.is_empty()
                );
                assert_eq!(
                    unpack_facts(&pack_facts(&file_facts), FactScope::Everything),
                    file_facts
                );
            }
        }
    }

    #[test]
    fn unpacks_the_declarations_alone() {
        for (source_text, language) in SOURCES {
            let file_facts = read_facts(source_text, language, InspectionKind::Performance);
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
            assert!(declared_facts.operations.is_empty() && declared_facts.contexts.is_empty());
        }
    }
}
