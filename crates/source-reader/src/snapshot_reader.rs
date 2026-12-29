//! Reads a whole snapshot on several threads, one file at a time on each.
//!
//! The stream waits for the threads. The source reader holds only the files being read and never the whole snapshot.

use std::collections::{BTreeSet, HashMap};
use std::io::Read;
use std::panic::{self, AssertUnwindSafe};
use std::sync::mpsc::{Receiver, SyncSender, sync_channel};
use std::sync::{Arc, Mutex, PoisonError};
use std::thread;

use thiserror::Error;

use crate::content_hash::ContentHash;
use crate::file_reader::FileReader;
use crate::file_reading::FileReading;
use crate::import_resolver::{ImportResolver, is_resolver_manifest};
use crate::name_table::SharedNames;
use crate::packed_readings::{PackedReading, PackedReadings};
use crate::read_request::{InspectionKind, ReadRequest};
use crate::read_result::{ReadResult, SourceCandidate, UnreadPath, UnreadReason};
use crate::repository_map::go_references::add_go_references;
use crate::repository_map::linked_results::remove_failed_readings;
use crate::rules::RuleError;
use crate::rust_syntax::batch_links::link_rust_files;
use crate::shared_text::TextPool;
use crate::snapshot_stream::{SnapshotFile, SnapshotFrame, SnapshotStream, SnapshotStreamError};

/// Sets the stack of a thread to the usual size of the main thread's stack. A spawned thread gets 2 MiB by default, and
/// the deepest TOML file that the parser accepts takes more than half of that.
pub const THREAD_STACK_BYTES: usize = 8 * 1024 * 1024;

/// Says why a whole read failed.
#[derive(Debug, Error)]
pub enum SnapshotReadError {
    /// Reports a stream that the source reader cannot follow.
    #[error(transparent)]
    Stream(#[from] SnapshotStreamError),
    /// Reports a rule file that the source reader cannot load.
    #[error(transparent)]
    Rule(#[from] RuleError),
    /// Reports a thread that ended early.
    #[error("a thread of the read ended early")]
    LostThread,
}

/// Holds what one thread read.
#[derive(Default)]
struct ThreadReadings {
    /// Collect the hints computed from each file in isolation before linking its neighbors.
    local_hints: Vec<(InspectionKind, SourceCandidate)>,
    /// Lists the files that the thread read.
    file_readings: Vec<Box<FileReading>>,
    /// Lists the files that the thread read and packed for their link.
    packed_readings: Vec<PackedReading>,
    /// Lists the files that the thread could not read.
    unread_paths: Vec<UnreadPath>,
}

/// Reads every file of a snapshot stream.
pub fn read_snapshot(read_request: &ReadRequest, snapshot_input: impl Read) -> Result<ReadResult, SnapshotReadError> {
    let mut snapshot_stream = SnapshotStream::new(snapshot_input);
    let mut manifest_texts = Vec::new();
    let mut unread_paths = Vec::new();

    // collect the manifests that lead the stream as text. every import resolves against these manifests
    let mut first_source_frame = None;
    for snapshot_frame in &mut snapshot_stream {
        match snapshot_frame? {
            SnapshotFrame::File(manifest_file) if is_resolver_manifest(&manifest_file.path) => {
                match String::from_utf8(manifest_file.content) {
                    Ok(manifest_text) => manifest_texts.push((manifest_file.path, manifest_text)),
                    Err(_) => unread_paths.push(to_invalid_path(manifest_file.path)),
                }
            }
            // stop at the first source file and keep its frame
            source_frame => {
                first_source_frame = Some(source_frame);
                break;
            }
        }
    }

    // build the resolver without the manifests if they make it panic
    let request_paths = &read_request.paths;
    let import_resolver = panic::catch_unwind(|| ImportResolver::new(request_paths, &manifest_texts))
        .unwrap_or_else(|_| ImportResolver::new(request_paths, &[]));

    // give the texts to the threads as files again
    let waiting_files = manifest_texts.into_iter().map(|(path, manifest_text)| SnapshotFile {
        path,
        content: manifest_text.into_bytes(),
    });

    // build the file reader and the channel of waiting files. every thread takes the next waiting file
    let mut file_reader = FileReader::new(read_request.inspection_kind, import_resolver)?;
    file_reader.declaration_paths = read_request.declaration_paths.iter().cloned().collect();
    // Compile each requested kind once with no routes, siblings, aliases or manifests.
    let mut hint_readers = Vec::new();
    for &kind in &read_request.hint_kinds {
        if !hint_readers.iter().any(|(seen, _)| *seen == kind) {
            let reader = FileReader::new(kind, ImportResolver::new(&[], &[]))?;
            hint_readers.push((kind, reader));
        }
    }

    // Bind every worker to the same immutable rules.
    let hint_readers = hint_readers.as_slice();
    let thread_count = read_request.limits.threads;
    let (file_sender, file_receiver) = sync_channel(thread_count);
    let file_receiver = Arc::new(Mutex::new(file_receiver));

    // start the threads. a thread ends once the sender is gone and the channel is empty
    let packed_readings = PackedReadings::default();
    let thread_readings = thread::scope(|scope| {
        let start_thread = |_| {
            let file_receiver = Arc::clone(&file_receiver);
            let file_reader = &file_reader;
            let shared_texts = &packed_readings.shared_texts;

            // read on a stack of the main thread's size
            let thread_builder = thread::Builder::new().stack_size(THREAD_STACK_BYTES);
            thread_builder.spawn_scoped(scope, move || {
                read_waiting_files(file_reader, hint_readers, shared_texts, &file_receiver)
            })
        };
        let reading_threads: Vec<_> = (0..thread_count).map(start_thread).collect();

        // leave the receiver to the threads and send every file. a send fails once all the threads are gone
        drop(file_receiver);
        let source_frames = first_source_frame.map(Ok).into_iter().chain(snapshot_stream);
        let truncated_path = send_files(&file_sender, waiting_files, source_frames);
        drop(file_sender);

        // collect what each thread read. a thread that never started is lost too
        let thread_readings: Option<Vec<_>> = reading_threads
            .into_iter()
            .map(|reading_thread| reading_thread.ok()?.join().ok())
            .collect();
        unread_paths.extend(truncated_path?);
        thread_readings.ok_or(SnapshotReadError::LostThread)
    })?;

    // join and link the readings on a new thread. on Linux it gets the memory that a reading thread has freed, which
    // the main thread can't use
    thread::scope(|scope| {
        let linking_thread = thread::Builder::new()
            .stack_size(THREAD_STACK_BYTES)
            .spawn_scoped(scope, || {
                to_read_result(
                    file_reader,
                    request_paths,
                    thread_readings,
                    packed_readings,
                    unread_paths,
                )
            });

        // wait for the result. a thread that never started or that panicked is lost
        let read_result = linking_thread
            .ok()
            .and_then(|linking_thread| linking_thread.join().ok());
        read_result.ok_or(SnapshotReadError::LostThread)
    })
}

/// Gives every file to the threads and returns the file that a truncated stream ends in.
fn send_files(
    file_sender: &SyncSender<SnapshotFile>,
    waiting_files: impl Iterator<Item = SnapshotFile>,
    source_frames: impl Iterator<Item = Result<SnapshotFrame, SnapshotStreamError>>,
) -> Result<Option<UnreadPath>, SnapshotReadError> {
    for waiting_file in waiting_files {
        file_sender
            .send(waiting_file)
            .map_err(|_| SnapshotReadError::LostThread)?;
    }

    // send the files that remain in the stream one at a time
    for snapshot_frame in source_frames {
        match snapshot_frame? {
            SnapshotFrame::File(snapshot_file) => file_sender
                .send(snapshot_file)
                .map_err(|_| SnapshotReadError::LostThread)?,
            SnapshotFrame::Truncated { path } => {
                return Ok(Some(UnreadPath {
                    path,
                    reason: UnreadReason::TruncatedStream,
                }));
            }
        }
    }
    Ok(None)
}

/// Reads files until none is left. The packed readings of every thread share their texts.
fn read_waiting_files(
    file_reader: &FileReader,
    hint_readers: &[(InspectionKind, FileReader)],
    shared_texts: &SharedNames,
    file_receiver: &Mutex<Receiver<SnapshotFile>>,
) -> ThreadReadings {
    let mut thread_readings = ThreadReadings::default();
    let mut text_pool = TextPool::default();
    let mut component_indexes = HashMap::<ContentHash, usize>::new();
    loop {
        // take the next waiting file. the lock is held only while this thread waits for the file
        let waiting_file = file_receiver.lock().unwrap_or_else(PoisonError::into_inner).recv();
        let Ok(SnapshotFile { path, content }) = waiting_file else {
            return thread_readings;
        };
        let Ok(source_text) = String::from_utf8(content) else {
            thread_readings.unread_paths.push(to_invalid_path(path));
            continue;
        };

        // read the file and count a panic as a parse failure of that file alone
        let caught_reading = panic::catch_unwind(AssertUnwindSafe(|| {
            let reading = file_reader.read(path.clone(), &source_text)?;
            if !reading.has_declared_names_only {
                // Keep only checks decided without linking. Discard observations containing source.
                let mut hints = Vec::new();
                for (kind, reader) in hint_readers {
                    let local = reader.read(path.clone(), &source_text)?;
                    for mut candidate in local.candidates {
                        // Pass only the local check location to the read.
                        candidate.check_observation = None;
                        candidate.query_location = None;
                        hints.push((*kind, candidate));
                    }
                }
                // Commit hints only after every requested parser succeeds.
                thread_readings.local_hints.extend(hints);
            }
            Ok(reading)
        }));
        match caught_reading.unwrap_or(Err(UnreadReason::ParseFailure)) {
            // pack a file that waits for its link
            Ok(file_reading) if file_reading.link_facts.is_some() => {
                let packed_reading = PackedReading::pack(file_reading, &mut shared_texts.lock_names());
                thread_readings.packed_readings.push(packed_reading);
            }
            Ok(mut file_reading) => {
                file_reading.share_texts(&mut text_pool);
                // Use the content hash only to locate a possible match, then compare the actual facts.
                if file_reading.framework_links.is_some() || file_reading.page_requests.is_some() {
                    let content_hash = file_reading.source_file.hash;
                    if let Some(&component_index) = component_indexes.get(&content_hash) {
                        file_reading.share_component_facts(&thread_readings.file_readings[component_index]);
                    } else if component_indexes.len() < 1024 {
                        // Bound the index independently of the number of distinct files.
                        component_indexes.insert(content_hash, thread_readings.file_readings.len());
                    }
                }
                thread_readings.file_readings.push(Box::new(file_reading));
            }
            Err(reason) => thread_readings.unread_paths.push(UnreadPath { path, reason }),
        }
    }
}

/// Names a file that is no text.
fn to_invalid_path(path: String) -> UnreadPath {
    UnreadPath {
        path,
        reason: UnreadReason::InvalidText,
    }
}

/// Joins what the threads read, in path order, and links the files that need each other's declarations.
fn to_read_result(
    file_reader: FileReader,
    request_paths: &[String],
    all_thread_readings: Vec<ThreadReadings>,
    mut packed_readings: PackedReadings,
    mut unread_paths: Vec<UnreadPath>,
) -> ReadResult {
    // link the files on as many threads as read them
    let thread_count = all_thread_readings.len();

    // gather every thread's readings. a file of another part of a split read is reported by that part
    let mut file_readings = Vec::new();
    let mut local_hints = Vec::new();
    for thread_readings in all_thread_readings {
        local_hints.extend(thread_readings.local_hints);
        file_readings.extend(thread_readings.file_readings);
        packed_readings.reading_list.extend(thread_readings.packed_readings);
        // Keep only failures of files requested in this batch.
        let is_own_path = |unread_path: &UnreadPath| !file_reader.declaration_paths.contains(&unread_path.path);
        unread_paths.extend(thread_readings.unread_paths.into_iter().filter(is_own_path));
    }

    // sort the readings by path. link each Go file to the files that declare its names
    file_readings.sort_by(|first, second| first.source_file.path.cmp(&second.source_file.path));
    packed_readings
        .reading_list
        .sort_by(|first_reading, second_reading| first_reading.file_path().cmp(second_reading.file_path()));
    add_go_references(&mut file_readings);
    link_rust_files(&mut file_readings);

    // link the PHP, Ruby, C#, Java and Kotlin files. a file whose link failed counts as a file that could not be parsed
    let reading_linker = file_reader.into_reading_linker();
    let failed_indexes =
        reading_linker.link_readings(request_paths, thread_count, &mut file_readings, &mut packed_readings);
    unread_paths.extend(remove_failed_readings(
        &mut packed_readings.reading_list,
        failed_indexes,
    ));
    unread_paths.sort_by(|first, second| first.path.cmp(&second.path));

    // drop the files of another part of a split read
    file_readings.retain(|file_reading| !file_reading.has_declared_names_only);
    let is_own_reading = |packed_reading: &PackedReading| !packed_reading.has_declared_names_only();
    packed_readings.reading_list.retain(is_own_reading);

    // gather each file's incomplete packages once and in order
    let mut incomplete_packages = BTreeSet::new();
    for file_reading in &mut file_readings {
        incomplete_packages.append(&mut file_reading.call_sites.incomplete_packages);
    }
    for packed_reading in &mut packed_readings.reading_list {
        incomplete_packages.append(&mut packed_reading.take_incomplete_packages());
    }
    // Make output independent of thread completion order.
    local_hints.sort_by(|left, right| left.1.cmp(&right.1));
    ReadResult {
        local_hints,
        file_readings,
        packed_readings,
        incomplete_packages: incomplete_packages.into_iter().collect(),
        unread_paths,
        peak_resident_bytes: 0,
    }
}
