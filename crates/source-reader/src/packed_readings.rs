//! Keeps the readings of the files that wait for their link. A read holds tens of thousands of files until it writes
//! its result, so each of these readings is one run of bytes.

use std::array;
use std::collections::BTreeSet;
use std::sync::Arc;

use crate::file_reading::{FileReading, LinkFacts};
use crate::name_table::{NO_FACT, NameTable, SharedNames};
use crate::package_call_sites::FileCallSites;
use crate::packed_numbers::{FactReader, FactWriter};
use crate::packed_rows::{PackedRow, RowList};
use crate::read_result::{
    IncompletePackage, JobsByKey, PackageManifest, QueryLocation, SharedControls, SourceCall, SourceCandidate,
    SourceFile, to_line_number,
};
use crate::shared_text::SharedText;

/// Holds the packed readings of one read.
#[derive(Debug, Default)]
pub struct PackedReadings {
    /// Lists the readings, in path order once every file is read.
    pub reading_list: Vec<PackedReading>,
    /// Holds each text that the readings name once.
    pub shared_texts: SharedNames,
}

/// Holds what one file says in one run of bytes.
#[derive(Debug)]
pub struct PackedReading {
    /// Holds what links the file to other files until its link takes it.
    pub link_facts: Option<LinkFacts>,
    /// Holds the path and then the parts that most files have.
    packed_parts: Box<[u8]>,
    /// Holds the parts that few files have.
    rare_parts: Option<Box<RareParts>>,
}

/// Holds the parts of a reading that few files have.
#[derive(Clone, Debug, Default)]
struct RareParts {
    /// Preserve Swift module names for entry reviews.
    swift_imports: Option<Box<[String]>>,
    /// Carry script evidence through the linking pass.
    script_uses: Option<Box<crate::read_result::ScriptUses>>,
    /// Holds the jobs that the file starts or handles by a key.
    jobs_by_key: Option<Box<JobsByKey>>,
    /// Holds what the file sets for the whole repository.
    shared_controls: Option<Box<SharedControls>>,
    /// Holds the file's own declarations if it is a manifest.
    package_manifest: Option<Arc<PackageManifest>>,
    /// Lists packages whose calls cannot all be listed.
    incomplete_packages: BTreeSet<IncompletePackage>,
}

impl PackedReading {
    /// Packs a reading. Only the links of Go, Rust and component files read the parts that are left out.
    pub fn pack(file_reading: FileReading, shared_texts: &mut NameTable) -> Self {
        let source_file = &file_reading.source_file;
        let mut fact_writer = FactWriter::default();

        // write the path first, because the readings are sorted by it
        fact_writer.write_count(source_file.path.len());
        fact_writer.packed_bytes.extend_from_slice(source_file.path.as_bytes());
        fact_writer.write_flags(&[
            file_reading.has_declared_names_only,
            source_file.has_unknown_package_use,
        ]);

        // write what the file is
        fact_writer.packed_bytes.extend_from_slice(source_file.hash.as_bytes());
        fact_writer.write_count(source_file.bytes);
        fact_writer.write_count(source_file.lines);
        fact_writer.write_id(shared_texts.intern_shared(&source_file.language));

        // write the imports
        for text_list in [
            &source_file.references,
            &source_file.unresolved,
            &source_file.resolved_packages,
        ] {
            fact_writer.write_list(text_list, |fact_writer, shared_text| {
                fact_writer.write_id(shared_texts.intern_shared(shared_text));
            });
        }

        // write the lines of the routes, the jobs and the queries
        for line_list in [&source_file.routes, &source_file.jobs, &source_file.queries] {
            fact_writer.write_list(line_list, |fact_writer, source_line| {
                fact_writer.write_line(to_line_number(*source_line));
            });
        }

        // write the calls and the candidates
        fact_writer.write_list(&source_file.calls, |fact_writer, source_call| {
            write_source_call(fact_writer, source_call, shared_texts);
        });
        fact_writer.write_list(&file_reading.candidates, |fact_writer, source_candidate| {
            write_source_candidate(fact_writer, source_candidate, shared_texts);
        });

        // write the lists that are packed already
        let FileCallSites {
            package_call_sites,
            incomplete_packages,
        } = file_reading.call_sites;
        for packed_rows in [
            file_reading.source_file.symbols.into_packed_rows(),
            package_call_sites.into_packed_rows(),
        ] {
            fact_writer.write_count(packed_rows.len());
            fact_writer.packed_bytes.extend_from_slice(&packed_rows);
        }

        // keep the other parts as they are
        let rare_parts = RareParts {
            swift_imports: file_reading.source_file.swift_imports,
            script_uses: file_reading.source_file.script_uses,
            jobs_by_key: file_reading.source_file.jobs_by_key,
            shared_controls: file_reading.source_file.shared_controls,
            package_manifest: file_reading.package_manifest,
            incomplete_packages,
        };
        Self {
            link_facts: file_reading.link_facts,
            packed_parts: fact_writer.packed_bytes.into_boxed_slice(),
            rare_parts: rare_parts.has_rare_parts().then(|| Box::new(rare_parts)),
        }
    }

    /// Returns the reading as it was packed. Its link facts stay here, because the link reads them on their own.
    pub fn unpack(&self, shared_texts: &NameTable) -> FileReading {
        let mut fact_reader = FactReader::new(&self.packed_parts);
        let file_path = read_file_path(&mut fact_reader).to_owned();
        let [has_declared_names_only, has_unknown_package_use] = fact_reader.read_flags();

        // read what the file is
        let digest_bytes: [u8; 32] = fact_reader.read_bytes(32).try_into().unwrap_or_default();
        let byte_count = fact_reader.read_number() as usize;
        let line_count = fact_reader.read_number() as usize;
        let language_name = read_shared_text(&mut fact_reader, shared_texts);

        // read the lists in the order in which they were written
        let [reference_paths, unresolved_imports, resolved_packages] =
            array::from_fn(|_| fact_reader.read_list(|fact_reader| read_shared_text(fact_reader, shared_texts)));
        let [route_lines, job_lines, query_lines] =
            array::from_fn(|_| fact_reader.read_list(|fact_reader| fact_reader.read_line() as usize));
        let source_calls = fact_reader.read_list(|fact_reader| read_source_call(fact_reader, shared_texts));
        let source_candidates = fact_reader.read_list(|fact_reader| read_source_candidate(fact_reader, shared_texts));
        let source_symbols = read_rows(&mut fact_reader);
        let package_call_sites = read_rows(&mut fact_reader);

        // add the parts that few files have
        let RareParts {
            swift_imports,
            script_uses,
            jobs_by_key,
            shared_controls,
            package_manifest,
            incomplete_packages,
        } = self.rare_parts.as_deref().cloned().unwrap_or_default();
        FileReading {
            source_file: SourceFile {
                path: file_path,
                hash: digest_bytes.into(),
                bytes: byte_count,
                lines: line_count,
                language: language_name,
                symbols: source_symbols,
                references: reference_paths,
                unresolved: unresolved_imports,
                resolved_packages,
                swift_imports,
                script_uses,
                has_unknown_package_use,
                calls: source_calls,
                jobs_by_key,
                routes: route_lines,
                jobs: job_lines,
                queries: query_lines,
                shared_controls,
            },
            candidates: source_candidates,
            call_sites: FileCallSites {
                package_call_sites,
                incomplete_packages,
            },
            has_declared_names_only,
            package_manifest,
            ..FileReading::default()
        }
    }

    /// Unpacks the reading for a function that changes it, and packs it again. The reading stays as it was if the function
    /// panics.
    pub fn change_reading(&mut self, shared_texts: &SharedNames, apply_change: impl FnOnce(&mut FileReading)) {
        let mut file_reading = self.unpack(&shared_texts.lock_names());
        apply_change(&mut file_reading);
        let changed_reading = Self::pack(file_reading, &mut shared_texts.lock_names());
        self.packed_parts = changed_reading.packed_parts;
        self.rare_parts = changed_reading.rare_parts;
    }

    /// Returns the file's repository path.
    pub fn file_path(&self) -> &str {
        read_file_path(&mut FactReader::new(&self.packed_parts))
    }

    /// Says whether the reading holds only the declared names of a file of another part of a split read.
    pub fn has_declared_names_only(&self) -> bool {
        let mut fact_reader = FactReader::new(&self.packed_parts);
        read_file_path(&mut fact_reader);
        let [has_declared_names_only] = fact_reader.read_flags();
        has_declared_names_only
    }

    /// Takes the packages whose calls in the file cannot all be listed.
    pub fn take_incomplete_packages(&mut self) -> BTreeSet<IncompletePackage> {
        let rare_parts = self.rare_parts.as_deref_mut();
        rare_parts.map_or_else(BTreeSet::new, |rare_parts| {
            std::mem::take(&mut rare_parts.incomplete_packages)
        })
    }
}

impl RareParts {
    /// Says whether the file has any of the parts.
    fn has_rare_parts(&self) -> bool {
        self.swift_imports.is_some()
            || self.script_uses.is_some()
            // Retain job links, repository controls and package metadata.
            || self.jobs_by_key.is_some()
            || self.shared_controls.is_some()
            || self.package_manifest.is_some()
            || !self.incomplete_packages.is_empty()
    }
}

/// Reads the path that leads a reading.
fn read_file_path<'bytes>(fact_reader: &mut FactReader<'bytes>) -> &'bytes str {
    let path_length = fact_reader.read_count();
    str::from_utf8(fact_reader.read_bytes(path_length)).unwrap_or_default()
}

/// Reads a text from its place in the table.
fn read_shared_text(fact_reader: &mut FactReader<'_>, shared_texts: &NameTable) -> SharedText {
    shared_texts.shared_text(fact_reader.read_id()).unwrap_or_default()
}

/// Reads a list whose rows were packed before the reading was.
fn read_rows<Row: PackedRow>(fact_reader: &mut FactReader<'_>) -> RowList<Row> {
    let byte_count = fact_reader.read_count();
    RowList::from_packed_rows(fact_reader.read_bytes(byte_count))
}

/// Writes a call to a symbol of another file.
fn write_source_call(fact_writer: &mut FactWriter, source_call: &SourceCall, shared_texts: &mut NameTable) {
    fact_writer.write_id(shared_texts.intern_shared(&source_call.name));
    fact_writer.write_id(shared_texts.intern_shared(&source_call.path));
    fact_writer.write_line(to_line_number(source_call.line));
}

/// Reads what `write_source_call` wrote.
fn read_source_call(fact_reader: &mut FactReader<'_>, shared_texts: &NameTable) -> SourceCall {
    SourceCall {
        name: read_shared_text(fact_reader, shared_texts),
        path: read_shared_text(fact_reader, shared_texts),
        line: fact_reader.read_line() as usize,
    }
}

/// Writes a line that a rule matched. A text that the candidate does not have takes one byte.
fn write_source_candidate(
    fact_writer: &mut FactWriter,
    source_candidate: &SourceCandidate,
    shared_texts: &mut NameTable,
) {
    let query_location = source_candidate.query_location.as_ref();
    let candidate_texts = [
        Some(&source_candidate.path),
        Some(&source_candidate.check_name),
        Some(&source_candidate.subject),
        source_candidate.check_observation.as_ref(),
        query_location.map(|query_location| &query_location.query_path),
    ];
    for candidate_text in candidate_texts {
        fact_writer.write_id(candidate_text.map_or(NO_FACT, |shared_text| shared_texts.intern_shared(shared_text)));
    }

    // write the lines after the texts
    fact_writer.write_flags(&[source_candidate.has_request_data]);
    fact_writer.write_line(to_line_number(source_candidate.line));
    if let Some(query_location) = query_location {
        fact_writer.write_count(query_location.query_line);
    }
}

/// Reads what `write_source_candidate` wrote.
fn read_source_candidate(fact_reader: &mut FactReader<'_>, shared_texts: &NameTable) -> SourceCandidate {
    let [file_path, check_name, check_subject] = array::from_fn(|_| read_shared_text(fact_reader, shared_texts));
    let check_observation = shared_texts.shared_text(fact_reader.read_id());
    let query_path = shared_texts.shared_text(fact_reader.read_id());

    // read the lines after the texts
    let [has_request_data] = fact_reader.read_flags();
    let candidate_line = fact_reader.read_line() as usize;
    let query_location = query_path.map(|query_path| QueryLocation {
        query_path,
        query_line: fact_reader.read_number() as usize,
    });
    SourceCandidate {
        path: file_path,
        line: candidate_line,
        check_name,
        check_observation,
        subject: check_subject,
        query_location,
        has_request_data,
    }
}

#[cfg(test)]
mod tests;
