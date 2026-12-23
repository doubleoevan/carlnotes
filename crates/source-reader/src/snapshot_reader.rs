//! Reads a whole snapshot on several threads, one file at a time on each.
//!
//! The stream waits for the threads. The source reader holds only the files being read and never the whole snapshot.

use std::collections::BTreeSet;
use std::io::Read;
use std::panic::{self, AssertUnwindSafe};
use std::sync::mpsc::{Receiver, SyncSender, sync_channel};
use std::sync::{Arc, Mutex, PoisonError};
use std::thread;

use thiserror::Error;

use crate::file_reader::FileReader;
use crate::file_reading::FileReading;
use crate::import_resolver::{ImportResolver, is_resolver_manifest};
use crate::read_request::ReadRequest;
use crate::read_result::{ReadResult, UnreadPath, UnreadReason};
use crate::repository_map::go_references::add_go_references;
use crate::rules::RuleError;
use crate::rust_syntax::batch_links::link_rust_files;
use crate::shared_text::TextPool;
use crate::snapshot_stream::{SnapshotFile, SnapshotFrame, SnapshotStream, SnapshotStreamError};

/// Sets the stack of a reading thread to the usual size of the main thread's stack. A spawned thread gets 2 MiB by
/// default, and the deepest TOML file that the parser accepts takes more than half of that.
const READING_THREAD_STACK_BYTES: usize = 8 * 1024 * 1024;

/// Says why a whole read failed.
#[derive(Debug, Error)]
pub enum SnapshotReadError {
    /// Reports a stream that the source reader cannot follow.
    #[error(transparent)]
    Stream(#[from] SnapshotStreamError),
    /// Reports a rule file that the source reader cannot load.
    #[error(transparent)]
    Rule(#[from] RuleError),
    /// Reports a reading thread that ended early.
    #[error("a reading thread ended early")]
    LostThread,
}

/// Holds what one thread read.
#[derive(Default)]
struct ThreadReadings {
    /// Lists the files that the thread read.
    file_readings: Vec<Box<FileReading>>,
    /// Lists the files that the thread could not read.
    unread_paths: Vec<UnreadPath>,
}

/// Reads every file of a snapshot stream.
pub fn read_snapshot(read_request: &ReadRequest, snapshot_input: impl Read) -> Result<ReadResult, SnapshotReadError> {
    let mut snapshot_stream = SnapshotStream::new(snapshot_input);
    let mut waiting_files = Vec::new();
    let mut unread_paths = Vec::new();

    // collect the manifests that lead the stream. every import resolves against these manifests
    let mut first_source_frame = None;
    for snapshot_frame in &mut snapshot_stream {
        match snapshot_frame? {
            SnapshotFrame::File(manifest_file) if is_resolver_manifest(&manifest_file.path) => {
                waiting_files.push(manifest_file);
            }
            // stop at the first source file and keep its frame
            source_frame => {
                first_source_frame = Some(source_frame);
                break;
            }
        }
    }

    // read the manifests as text
    let manifest_texts: Vec<_> = waiting_files
        .iter()
        .map(|snapshot_file| {
            (
                snapshot_file.path.clone(),
                String::from_utf8_lossy(&snapshot_file.content).into_owned(),
            )
        })
        .collect();

    // build the resolver without the manifests if they make it panic
    let request_paths = &read_request.paths;
    let import_resolver = panic::catch_unwind(|| ImportResolver::new(request_paths, &manifest_texts))
        .unwrap_or_else(|_| ImportResolver::new(request_paths, &[]));
    drop(manifest_texts);

    // build the file reader and the channel of waiting files. every thread takes the next waiting file
    let file_reader = FileReader::new(read_request.inspection_kind, import_resolver)?;
    let thread_count = read_request.limits.threads;
    let (file_sender, file_receiver) = sync_channel(thread_count);
    let file_receiver = Arc::new(Mutex::new(file_receiver));

    // start the threads. a thread ends once the sender is gone and the channel is empty
    let thread_readings = thread::scope(|scope| {
        let start_thread = |_| {
            let file_receiver = Arc::clone(&file_receiver);
            let file_reader = &file_reader;
            let thread_builder = thread::Builder::new().stack_size(READING_THREAD_STACK_BYTES);
            thread_builder.spawn_scoped(scope, move || read_waiting_files(file_reader, &file_receiver))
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

    // join the threads' readings in path order
    Ok(to_read_result(
        file_reader,
        request_paths,
        thread_readings,
        unread_paths,
    ))
}

/// Gives every file to the threads and returns the file that a truncated stream ends in.
fn send_files(
    file_sender: &SyncSender<SnapshotFile>,
    waiting_files: Vec<SnapshotFile>,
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

/// Reads files until none is left.
fn read_waiting_files(file_reader: &FileReader, file_receiver: &Mutex<Receiver<SnapshotFile>>) -> ThreadReadings {
    let mut thread_readings = ThreadReadings::default();
    let mut text_pool = TextPool::default();
    loop {
        // take the next waiting file. the lock is held only while this thread waits for the file
        let waiting_file = file_receiver.lock().unwrap_or_else(PoisonError::into_inner).recv();
        let Ok(SnapshotFile { path, content }) = waiting_file else {
            return thread_readings;
        };
        let Ok(source_text) = String::from_utf8(content) else {
            thread_readings.unread_paths.push(UnreadPath {
                path,
                reason: UnreadReason::InvalidText,
            });
            continue;
        };

        // read the file and count a panic as a parse failure of that file alone
        let caught_reading = panic::catch_unwind(AssertUnwindSafe(|| file_reader.read(path.clone(), &source_text)));
        match caught_reading.unwrap_or(Err(UnreadReason::ParseFailure)) {
            Ok(mut file_reading) => {
                file_reading.share_texts(&mut text_pool);
                thread_readings.file_readings.push(Box::new(file_reading));
            }
            Err(reason) => thread_readings.unread_paths.push(UnreadPath { path, reason }),
        }
    }
}

/// Joins what the threads read, in path order, and links the files that need each other's declarations.
fn to_read_result(
    file_reader: FileReader,
    request_paths: &[String],
    all_thread_readings: Vec<ThreadReadings>,
    mut unread_paths: Vec<UnreadPath>,
) -> ReadResult {
    // count the readings so that the list of readings is allocated once
    let file_count = all_thread_readings
        .iter()
        .map(|thread_readings| thread_readings.file_readings.len())
        .sum();

    // gather every thread's readings into one list
    let mut file_readings = Vec::with_capacity(file_count);
    for thread_readings in all_thread_readings {
        file_readings.extend(thread_readings.file_readings);
        unread_paths.extend(thread_readings.unread_paths);
    }

    // sort the readings by path. link each Go file to the files that declare its names
    file_readings.sort_by(|first, second| first.source_file.path.cmp(&second.source_file.path));
    add_go_references(&mut file_readings);
    link_rust_files(&mut file_readings);

    // link each Java and Kotlin file. a file whose link failed counts as a file that could not be parsed
    let failed_places = file_reader.add_jvm_references(request_paths, &mut file_readings);
    for failed_place in failed_places.into_iter().rev() {
        let failed_reading = file_readings.remove(failed_place);
        unread_paths.push(UnreadPath {
            path: failed_reading.source_file.path.clone(),
            reason: UnreadReason::ParseFailure,
        });
    }
    unread_paths.sort_by(|first, second| first.path.cmp(&second.path));

    // gather each file's incomplete packages once and in order
    let mut incomplete_packages = BTreeSet::new();
    for file_reading in &mut file_readings {
        incomplete_packages.append(&mut file_reading.call_sites.incomplete_packages);
    }
    ReadResult {
        file_readings,
        incomplete_packages: incomplete_packages.into_iter().collect(),
        unread_paths,
        peak_resident_bytes: 0,
    }
}
