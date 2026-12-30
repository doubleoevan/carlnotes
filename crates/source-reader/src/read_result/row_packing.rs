//! Packs the symbols of a file and its uses of packages.

use std::num::NonZeroU32;

use super::{PackageCallSite, PackageEcosystem, SourceSymbol, SymbolKind, to_line_number};
use crate::packed_rows::{PackedRow, RowReader, RowWriter};

/// Lists the kinds of a symbol in the order of their declaration. A packed symbol names its kind by the index in this
/// list.
const SYMBOL_KINDS: [SymbolKind; 11] = [
    SymbolKind::Function,
    SymbolKind::Method,
    SymbolKind::Class,
    SymbolKind::Interface,
    SymbolKind::Type,
    SymbolKind::Enum,
    SymbolKind::Variable,
    SymbolKind::Struct,
    SymbolKind::Trait,
    SymbolKind::Impl,
    SymbolKind::Module,
];

/// Lists the registries in the order of their declaration. A packed use of a package names its registry by the index in
/// this list.
const PACKAGE_ECOSYSTEMS: [PackageEcosystem; 9] = [
    PackageEcosystem::Npm,
    PackageEcosystem::Go,
    PackageEcosystem::Pypi,
    PackageEcosystem::Cargo,
    PackageEcosystem::Maven,
    PackageEcosystem::Composer,
    PackageEcosystem::NuGet,
    PackageEcosystem::Rubygems,
    PackageEcosystem::Swift,
];

impl PackedRow for SourceSymbol {
    fn write_row(&self, row_writer: &mut RowWriter) {
        // write what the symbol is and which of its parts follow
        let symbol_flags = [self.exported, self.container.is_some(), self.start_line.is_some()];
        row_writer.fact_writer.write_number(self.kind as u32);
        row_writer.fact_writer.write_flags(&symbol_flags);

        // write its names
        row_writer.write_text(&self.name);
        if let Some(container_name) = &self.container {
            row_writer.write_text(container_name);
        }

        // write each line as its distance from the one before it
        let start_line = self.start_line.map(u32::from);
        for symbol_line in start_line.into_iter().chain([self.line, self.end_line]) {
            row_writer.fact_writer.write_line(symbol_line);
        }
    }

    fn read_row(row_reader: &mut RowReader<'_>) -> Self {
        let symbol_kind_index = row_reader.fact_reader.read_number() as usize;
        let [is_exported, has_container, has_start_line] = row_reader.fact_reader.read_flags();
        Self {
            // read the parts in the order in which they were written
            kind: SYMBOL_KINDS
                .get(symbol_kind_index)
                .copied()
                .unwrap_or(SymbolKind::Function),
            exported: is_exported,
            name: row_reader.read_text(),
            container: has_container.then(|| row_reader.read_text()),
            start_line: has_start_line
                .then(|| NonZeroU32::new(row_reader.fact_reader.read_line()))
                .flatten(),
            line: row_reader.fact_reader.read_line(),
            end_line: row_reader.fact_reader.read_line(),
        }
    }
}

impl PackedRow for PackageCallSite {
    fn write_row(&self, row_writer: &mut RowWriter) {
        // write the registry, whether the call is a simple fetch and whether a subpath follows
        let call_site_flags = [self.simple_fetch, self.subpath.is_some()];
        row_writer.fact_writer.write_number(self.ecosystem as u32);
        row_writer.fact_writer.write_flags(&call_site_flags);

        // write the names. an optional one comes last
        for call_text in [&self.package_name, &self.file_path, &self.symbol_name, &self.api] {
            row_writer.write_text(call_text);
        }
        if let Some(package_subpath) = &self.subpath {
            row_writer.write_text(package_subpath);
        }

        // write the first use with the calls on its line, and count the later uses
        let fact_writer = &mut row_writer.fact_writer;
        fact_writer.write_count(self.calls_on_line);
        fact_writer.write_line(to_line_number(self.line));
        fact_writer.write_count(self.additional_lines.len());

        // write how far each later use is from the one before it
        let mut previous_call_offset = 0;
        for (call_offset, call_line) in &self.additional_lines {
            fact_writer.write_count(call_offset - previous_call_offset);
            fact_writer.write_line(to_line_number(*call_line));
            previous_call_offset = *call_offset;
        }
    }

    fn read_row(row_reader: &mut RowReader<'_>) -> Self {
        let ecosystem_index = row_reader.fact_reader.read_number() as usize;
        let [simple_fetch, has_subpath] = row_reader.fact_reader.read_flags();
        let mut call_site = Self {
            // read the parts in the order in which they were written
            ecosystem: PACKAGE_ECOSYSTEMS
                .get(ecosystem_index)
                .copied()
                .unwrap_or(PackageEcosystem::Npm),
            simple_fetch,
            package_name: row_reader.read_text(),
            file_path: row_reader.read_text(),
            symbol_name: row_reader.read_text(),
            api: row_reader.read_text(),
            subpath: has_subpath.then(|| row_reader.read_text()),
            calls_on_line: row_reader.fact_reader.read_number() as usize,
            line: row_reader.fact_reader.read_line() as usize,
            additional_lines: Vec::new(),
        };

        // add the later uses
        let fact_reader = &mut row_reader.fact_reader;
        let mut call_offset = 0;
        for _ in 0..fact_reader.read_count() {
            call_offset += fact_reader.read_number() as usize;

            // read the line of the use
            call_site
                .additional_lines
                .push((call_offset, fact_reader.read_line() as usize));
        }
        call_site
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::packed_rows::RowList;
    use crate::read_result::PackageCallSiteOptions;

    #[test]
    fn returns_each_symbol_as_it_was() {
        // give every kind a symbol. the second half has a class around it and a comment in front of it
        let source_symbols: Vec<SourceSymbol> = (1..)
            .zip(SYMBOL_KINDS)
            .map(|(symbol_number, symbol_kind)| {
                let is_member = symbol_number > 5;
                SourceSymbol {
                    name: ["Rental", "total", "größe"][symbol_number as usize % 3].into(),
                    kind: symbol_kind,
                    container: is_member.then(|| "Rental".into()),
                    start_line: NonZeroU32::new(symbol_number * 100 - 2).filter(|_| is_member),
                    line: symbol_number * 100,
                    end_line: symbol_number * 100 + 40,
                    exported: symbol_number % 2 == 0,
                }
            })
            .collect();

        // compare the rows and the text of the result
        let packed_symbols = RowList::pack(&source_symbols);
        assert!(packed_symbols.unpacked_rows.is_empty());
        let read_symbols: Vec<SourceSymbol> = packed_symbols
            .iter()
            .map(|packed_symbol| packed_symbol.into_owned())
            .collect();
        assert_eq!(read_symbols, source_symbols);
        assert_eq!(
            serde_json::to_string(&packed_symbols).unwrap(),
            serde_json::to_string(&source_symbols).unwrap()
        );
    }

    #[test]
    fn returns_each_package_use_as_it_was() {
        // give every registry a use. the later uses of one name can stand on earlier lines
        let mut call_sites: Vec<PackageCallSite> = (1..)
            .zip(PACKAGE_ECOSYSTEMS)
            .map(|(call_line, package_ecosystem)| {
                PackageCallSite::new(&PackageCallSiteOptions {
                    ecosystem: package_ecosystem,
                    package_name: "kettle",
                    file_path: "lib/tea.rb",
                    symbol_name: "Kettle",
                    line: call_line,
                    api: "Kettle.boil",
                })
            })
            .collect();

        // give four of the uses a rare part each
        call_sites[1].subpath = Some("server".into());
        call_sites[2].simple_fetch = true;
        call_sites[3].calls_on_line = 3;
        call_sites[4].additional_lines = vec![(5, 90), (180, 12), (199, 70_000)];

        // expect the same uses back
        let packed_call_sites = RowList::pack(&call_sites);
        let read_call_sites: Vec<PackageCallSite> = packed_call_sites
            .iter()
            .map(|call_site| call_site.into_owned())
            .collect();
        assert_eq!(read_call_sites, call_sites);
    }
}
