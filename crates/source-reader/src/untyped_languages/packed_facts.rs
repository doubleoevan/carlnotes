//! Packs a file's facts into one run of bytes. A read keeps the facts of every file until it links the files, and the
//! packed facts take a fraction of the lists' memory.
//!
//! A file uses most of its names several times. So the facts write the index that every file shares for a name once, and
//! then the name's short index among the names of the file. The facts that only the code uses are deflated too, which
//! halves them. The declarations are not, because every round over the files reads them again.

// the values that something reads, then what a file declares and what its code uses
mod kept_values;
mod packed_declarations;
mod packed_operations;
mod packed_values;

use std::borrow::Cow;

use miniz_oxide::{deflate, inflate};

use crate::name_table::SharedNames;
use crate::packed_numbers::{FactReader, FactWriter};
use crate::untyped_languages::facts::{FactId, FileFacts, NO_FACT};
use kept_values::KeptValues;
use packed_declarations::read_declarations;
use packed_operations::{read_context, read_operations};
use packed_values::read_values;

/// Asks for the fastest deflate. The better ones save little on a few hundred bytes.
const DEFLATE_LEVEL: u8 = 1;

/// Says how much of a file's packed facts a caller needs.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum FactScope {
    /// Reads what the file declares and the values that a declaration holds.
    Declarations,
    /// Reads the declarations and what the file's code uses.
    Everything,
}

/// Packs the facts of one file.
struct FactPacker<'facts> {
    /// Holds the file's facts.
    file_facts: &'facts FileFacts,
    /// Finds the values and the contexts that something reads.
    kept_values: KeptValues,
    /// Lists the file's own names.
    name_texts: &'facts [Cow<'facts, str>],
    /// Holds the index of each name among the written ones, once the packer wrote it.
    written_name_indexes: Vec<FactId>,
    /// Counts the written names.
    written_name_count: FactId,
    /// Lists the shared indexes of the names that the current part of the facts wrote first.
    new_name_ids: Vec<FactId>,
    /// Holds the names of every file of the language.
    shared_names: &'facts SharedNames,
    /// Holds the last written namespace.
    previous_namespace: FactId,
    /// Holds the bytes of the current part.
    fact_writer: FactWriter,
}

/// Packs a file's facts and gives their names the indexes that every file of the language shares.
pub fn pack_file_facts(file_facts: &FileFacts, name_texts: &[Cow<'_, str>], shared_names: &SharedNames) -> Box<[u8]> {
    let mut fact_packer = FactPacker {
        file_facts,
        kept_values: KeptValues::find(file_facts),
        name_texts,
        written_name_indexes: vec![NO_FACT; name_texts.len()],
        written_name_count: 0,
        new_name_ids: Vec::new(),
        shared_names,
        previous_namespace: NO_FACT,
        fact_writer: FactWriter::default(),
    };

    // write the declarations with the values and the closures that they hold
    fact_packer.write_declarations();
    let declared_value_count = fact_packer.kept_values.values.declared_count;
    let declared_context_count = fact_packer.kept_values.contexts.declared_count;
    fact_packer.write_values(0..declared_value_count);
    fact_packer.write_contexts(0..declared_context_count);
    let mut packed_facts = FactWriter::default();
    fact_packer.finish_part(&mut packed_facts);

    // write what only the code uses
    let value_count = fact_packer.kept_values.values.old_indexes.len();
    let context_count = fact_packer.kept_values.contexts.old_indexes.len();
    fact_packer.write_values(declared_value_count..value_count);
    fact_packer.write_contexts(declared_context_count..context_count);
    fact_packer.write_names(&file_facts.class_names);
    fact_packer.write_operations();
    let mut code_facts = FactWriter::default();
    fact_packer.finish_part(&mut code_facts);

    // deflate this part. only the link of the file itself reads it
    let mut packed_bytes = packed_facts.packed_bytes;
    packed_bytes.extend(deflate::compress_to_vec(&code_facts.packed_bytes, DEFLATE_LEVEL));
    packed_bytes.into_boxed_slice()
}

impl<'facts> FactPacker<'facts> {
    /// Writes how many items a list has and then each item.
    fn write_items<Item>(&mut self, list_items: &'facts [Item], write_item: impl Fn(&mut Self, &'facts Item)) {
        self.fact_writer.write_count(list_items.len());
        for list_item in list_items {
            write_item(self, list_item);
        }
    }

    /// Writes the values of a range of new indexes.
    fn write_values(&mut self, new_indexes: std::ops::Range<usize>) {
        self.fact_writer.write_count(new_indexes.len());
        for new_index in new_indexes {
            self.write_value(self.kept_values.values.old_indexes[new_index]);
        }
    }

    /// Writes the contexts of a range of new indexes.
    fn write_contexts(&mut self, new_indexes: std::ops::Range<usize>) {
        self.fact_writer.write_count(new_indexes.len());
        for new_index in new_indexes {
            self.write_context(self.kept_values.contexts.old_indexes[new_index]);
        }
    }

    /// Writes the new index of a value that a declaration holds.
    fn write_value_index(&mut self, fact_id: FactId) {
        self.fact_writer.write_id(self.kept_values.values.new_index(fact_id));
    }

    /// Writes a list of names.
    fn write_names(&mut self, name_ids: &'facts [FactId]) {
        self.write_items(name_ids, |fact_packer, name_id| fact_packer.write_name(*name_id));
    }

    /// Writes a name by its index among the written names of the file.
    fn write_name(&mut self, name_id: FactId) {
        let Some(name_text) = self.name_texts.get(name_id as usize) else {
            self.fact_writer.write_id(NO_FACT);
            return;
        };

        // ask for the shared index once for each name of the file
        let written_name_index = &mut self.written_name_indexes[name_id as usize];
        if *written_name_index == NO_FACT {
            *written_name_index = self.written_name_count;
            self.written_name_count += 1;
            self.new_name_ids.push(self.shared_names.intern(name_text));
        }
        self.fact_writer.write_id(*written_name_index);
    }

    /// Adds the current part to the packed facts, after the names that it wrote first.
    fn finish_part(&mut self, packed_facts: &mut FactWriter) {
        packed_facts.write_ids(&self.new_name_ids);
        packed_facts.packed_bytes.append(&mut self.fact_writer.packed_bytes);
        self.new_name_ids.clear();
    }
}

/// Reads a file's packed facts back into their lists. A name is an index among the names of every file.
pub fn unpack_file_facts(packed_facts: &[u8], fact_scope: FactScope) -> FileFacts {
    let mut fact_reader = FactReader::new(packed_facts);
    let mut file_facts = FileFacts::default();
    let mut namespace_name = NO_FACT;
    fact_reader.read_new_names();
    read_declarations(&mut fact_reader, &mut file_facts);
    read_values(&mut fact_reader, &mut file_facts, &mut namespace_name);
    file_facts.contexts = fact_reader.read_list(read_context);

    // stop before the file's code if the caller needs the declarations alone
    if fact_scope == FactScope::Declarations {
        return file_facts;
    }

    // read what only the code uses
    let code_facts = inflate::decompress_to_vec(fact_reader.unread_bytes()).unwrap_or_default();
    let mut fact_reader = fact_reader.continue_with(&code_facts);
    fact_reader.read_new_names();

    // add its values and its contexts after the declared ones
    read_values(&mut fact_reader, &mut file_facts, &mut namespace_name);
    file_facts.contexts.extend(fact_reader.read_list(read_context));
    file_facts.class_names = fact_reader.read_names();
    file_facts.operations = read_operations(&mut fact_reader);
    file_facts
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::php_syntax::php_reader::tests::read_facts;
    use crate::untyped_languages::described_facts::DescribedFacts;

    /// Holds one of each kind of declaration and value that the facts keep.
    const SOURCE_TEXT: &str = r#"<?php
namespace App\Orders;

use App\Models\{Order, Item as Line};
use function App\Support\money;

/** @Entity(repositoryClass="OrderRepository") */
class OrderList extends Listing implements \Countable
{
    use Pages;

    const FIRST = self::PAGE;
    protected $with = ['customer', 'items' => null];
    private Mailer $mailer;

    /** @return Collection<int, Order> */
    #[Route('/orders')]
    public function index(Request $request, $unused = 'text'): Collection
    {
        $unread = 'never';
        foreach (Order::where('open', true)->get() as $id => $order) {
            $order->customer->notify(...$request->all());
            if ($id % 10 === 0) { parent::flush([$id, $order], retries: 3); }
            while ($line = $order->lines()[0]) { $names[] = money($line->total) . "https://{$line->host}/x"; }
        }
        foreach ($request->lines as $line) { $print = function (Line $row) { $row->product->name; }; $print($line); }
        DB::select("select * from orders where name = {$request->name}");
        $query = Line::query();
        $query->limit(5);
        file_get_contents(__DIR__ . '/' . static::FILE . ROOT . $names[0]);
        exec($_GET['x'], __FILE__);
        return $query->get()->map(function (Order $row, $key) use ($order) { return new Row($row, $key, $order ?? 1); });
    }
}
define('ROOT', dirname(__FILE__));
class_alias(Order::class, 'Orders');
return ['aliases' => ['Orders' => Order::class]];
"#;

    /// Packs facts and unpacks them again.
    fn pack_and_unpack_facts(file_facts: &FileFacts, name_texts: &[String], fact_scope: FactScope) -> DescribedFacts {
        let shared_names = SharedNames::default();
        let name_texts: Vec<Cow<'_, str>> = name_texts
            .iter()
            .map(|name_text| Cow::Borrowed(name_text.as_str()))
            .collect();

        // give the read a name of another file, so that an index in the file's own list names something else
        shared_names.intern("another file's name");
        let packed_facts = pack_file_facts(file_facts, &name_texts, &shared_names);

        // read the names of every file by their shared indexes
        let name_table = shared_names.take_name_table();
        let shared_texts = (0_u32..).map_while(|name_id| name_table.shared_text(name_id));
        DescribedFacts {
            file_facts: unpack_file_facts(&packed_facts, fact_scope),
            name_texts: shared_texts.map(|shared_text| shared_text.to_string()).collect(),
        }
    }

    /// Writes facts as sorted lines. Packing gives the operations another order.
    fn describe_facts(read_facts: &DescribedFacts) -> Vec<String> {
        let mut fact_lines = read_facts.list_operations();
        fact_lines.extend(read_facts.list_functions());
        fact_lines.extend(read_facts.list_declared_values());
        fact_lines.sort();
        fact_lines
    }

    #[test]
    fn unpacks_the_facts_that_it_packed() {
        let written_facts = read_facts(SOURCE_TEXT);
        let packed_facts = pack_and_unpack_facts(
            &written_facts.file_facts,
            &written_facts.name_texts,
            FactScope::Everything,
        );
        assert_eq!(describe_facts(&packed_facts), describe_facts(&written_facts));
        assert!(packed_facts.file_facts.expressions.len() < written_facts.file_facts.expressions.len());

        // pack the facts again. those with nothing unread in them pack to the same facts
        let second_packed_facts = pack_and_unpack_facts(
            &packed_facts.file_facts,
            &packed_facts.name_texts,
            FactScope::Everything,
        );
        assert_eq!(describe_facts(&second_packed_facts), describe_facts(&written_facts));
        assert_eq!(
            second_packed_facts.file_facts.expressions.len(),
            packed_facts.file_facts.expressions.len()
        );
    }

    #[test]
    fn unpacks_the_declarations_with_their_values() {
        let written_facts = read_facts(SOURCE_TEXT);
        let declared_facts = pack_and_unpack_facts(
            &written_facts.file_facts,
            &written_facts.name_texts,
            FactScope::Declarations,
        );
        assert_eq!(declared_facts.list_functions(), written_facts.list_functions());
        assert_eq!(
            declared_facts.list_declared_values(),
            written_facts.list_declared_values()
        );
        assert!(declared_facts.file_facts.operations.is_empty() && declared_facts.file_facts.class_names.is_empty());
    }
}
