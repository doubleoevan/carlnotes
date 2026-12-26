//! Links the files of one language on several threads.
//!
//! Each thread links the files of one part of the read in path order. The first thread then adds what the others leave
//! for the later checks, part by part. So the result is the one of a single thread.

use std::panic::{self, AssertUnwindSafe};
use std::thread;

use crate::name_table::SharedNames;
use crate::packed_readings::PackedReading;
use crate::repository_map::file_linker::{FileLinker, LinkScope, WaitingChecks};
use crate::snapshot_reader::THREAD_STACK_BYTES;
use crate::untyped_languages::declared_names::FileId;
use crate::untyped_languages::link_index::{LinkIndex, SharedIndex};
use crate::untyped_languages::loaded_relations::LoadedRelations;

/// Holds files that wait for their link, in path order.
pub struct WaitingFiles<'files> {
    /// Marks the first file.
    first_file_id: FileId,
    /// Lists the packed facts of the files.
    packed_files: &'files mut [Option<Box<[u8]>>],
    /// Lists the index of each file's reading among all readings, with the file's path.
    linked_readings: &'files [(usize, &'files str)],
    /// Counts the readings before the listed ones.
    first_reading_index: usize,
    /// Lists the readings of these files and the ones between them.
    packed_readings: &'files mut [PackedReading],
    /// Holds each text that the readings name.
    shared_texts: &'files SharedNames,
}

/// Holds what a thread leaves for the first one.
struct ThreadResult {
    /// Lists the indexes of the readings whose link failed.
    failed_indexes: Vec<usize>,
    /// Holds the checks that need every file.
    waiting_checks: WaitingChecks,
    /// Holds the relations that these checks name.
    loaded_relations: LoadedRelations,
}

impl<'files> WaitingFiles<'files> {
    /// Takes every file of a language with its packed facts.
    pub fn new(
        packed_files: &'files mut [Option<Box<[u8]>>],
        linked_readings: &'files [(usize, &'files str)],
        packed_readings: &'files mut [PackedReading],
        shared_texts: &'files SharedNames,
    ) -> Self {
        Self {
            first_file_id: 0,
            packed_files,
            linked_readings,
            first_reading_index: 0,
            packed_readings,
            shared_texts,
        }
    }

    /// Splits the files into one part for each thread. The packed facts of each part have about the same size.
    fn split_for_threads(self, thread_count: usize) -> Vec<Self> {
        let mut remaining_bytes: usize = self.packed_files.iter().map(count_packed_bytes).sum();
        let mut files_by_thread = Vec::new();
        let mut waiting_files = self;
        for later_thread_count in (1..thread_count).rev() {
            let bytes_per_thread = remaining_bytes / (later_thread_count + 1);

            // end the part with the file that fills it
            let mut counted_bytes = 0;
            let is_last_file = |packed_facts: &Option<Box<[u8]>>| {
                counted_bytes += count_packed_bytes(packed_facts);
                counted_bytes >= bytes_per_thread
            };
            let last_file_index = waiting_files.packed_files.iter().position(is_last_file);
            let file_count = last_file_index.map_or(waiting_files.packed_files.len(), |file_index| file_index + 1);
            let (thread_files, remaining_files) = waiting_files.split_at(file_count);

            // go on with the files after it
            files_by_thread.push(thread_files);
            waiting_files = remaining_files;
            remaining_bytes -= counted_bytes;
        }
        files_by_thread.push(waiting_files);
        files_by_thread.retain(|thread_files| !thread_files.packed_files.is_empty());
        files_by_thread
    }

    /// Splits the files into the first `file_count` ones and the rest.
    fn split_at(self, file_count: usize) -> (Self, Self) {
        let (packed_files, later_packed_files) = self.packed_files.split_at_mut(file_count);
        let (linked_readings, later_linked_readings) = self.linked_readings.split_at(file_count);

        // split the readings right before the reading of the next file
        let end_reading_index = self.first_reading_index + self.packed_readings.len();
        let next_reading_index = later_linked_readings
            .first()
            .map_or(end_reading_index, |(reading_index, _)| *reading_index);
        let reading_count = next_reading_index - self.first_reading_index;
        let (packed_readings, later_packed_readings) = self.packed_readings.split_at_mut(reading_count);
        let first_files = Self {
            packed_files,
            linked_readings,
            packed_readings,
            ..self
        };
        let later_files = Self {
            first_file_id: self.first_file_id + file_count as FileId,
            packed_files: later_packed_files,
            linked_readings: later_linked_readings,
            first_reading_index: next_reading_index,
            packed_readings: later_packed_readings,
            shared_texts: self.shared_texts,
        };
        (first_files, later_files)
    }

    /// Links one file after another. A panic counts as a failure of that file alone. Returns the indexes of the readings
    /// whose link failed.
    fn link_each_file(self, file_linker: &mut FileLinker<'_, '_>) -> Vec<usize> {
        let mut failed_indexes = Vec::new();
        let file_facts = self.linked_readings.iter().zip(self.packed_files);
        for (file_id, ((reading_index, _), packed_facts)) in (self.first_file_id..).zip(file_facts) {
            let packed_reading = &mut self.packed_readings[*reading_index - self.first_reading_index];

            // take the facts of the file out of the list. the linker keeps them only for a file that gets rows
            let packed_facts = packed_facts.take().unwrap_or_default();
            let caught_link = panic::catch_unwind(AssertUnwindSafe(|| {
                packed_reading.change_reading(self.shared_texts, |file_reading| {
                    file_linker.link_file(file_id, packed_facts, file_reading);
                });
            }));

            // go on with the other files after a failure
            if caught_link.is_err() {
                failed_indexes.push(*reading_index);
            }
        }
        failed_indexes
    }
}

/// Links every file on at most the given number of threads. The checks that need every file wait in the linker. Returns
/// the indexes of the readings whose link failed.
pub fn link_files(
    file_linker: &mut FileLinker<'_, '_>,
    waiting_files: WaitingFiles<'_>,
    thread_count: usize,
) -> Vec<usize> {
    let mut files_by_thread = waiting_files.split_for_threads(thread_count).into_iter();
    let Some(first_files) = files_by_thread.next() else {
        return Vec::new();
    };

    // start a thread for each later part
    let (link_index, link_scope) = (file_linker.link_index, file_linker.link_scope);
    thread::scope(|thread_scope| {
        let start_thread = |later_files| {
            let shared_index = link_index.share_index();

            // use the stack size of the threads that read the files
            let thread_builder = thread::Builder::new().stack_size(THREAD_STACK_BYTES);
            thread_builder.spawn_scoped(thread_scope, move || {
                link_on_own_thread(shared_index, link_scope, later_files)
            })
        };
        let linking_threads: Vec<_> = files_by_thread.map(start_thread).collect();

        // link the first part here, and then add what the other threads found in the order of their files
        let mut failed_indexes = first_files.link_each_file(file_linker);
        for linking_thread in linking_threads {
            // stop this thread too if the other thread panicked. the result needs every part
            let linking_thread =
                linking_thread.unwrap_or_else(|start_error| panic::resume_unwind(Box::new(start_error)));
            let thread_result = linking_thread
                .join()
                .unwrap_or_else(|thread_panic| panic::resume_unwind(thread_panic));

            // keep what waits for every file with this thread's own checks
            failed_indexes.extend(thread_result.failed_indexes);
            file_linker.add_waiting_checks(thread_result.waiting_checks, thread_result.loaded_relations);
        }
        failed_indexes
    })
}

/// Links one part of the files on its own thread.
fn link_on_own_thread(
    shared_index: SharedIndex<'_>,
    link_scope: LinkScope,
    waiting_files: WaitingFiles<'_>,
) -> ThreadResult {
    let link_index = LinkIndex::from(shared_index);
    let mut file_linker = FileLinker::new(&link_index, link_scope);
    ThreadResult {
        failed_indexes: waiting_files.link_each_file(&mut file_linker),
        waiting_checks: file_linker.into_waiting_checks(),
        loaded_relations: link_index.loaded_relations,
    }
}

/// Returns the size of a file's packed facts.
fn count_packed_bytes(packed_facts: &Option<Box<[u8]>>) -> usize {
    packed_facts.as_deref().map_or(0, <[u8]>::len)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::file_reading::FileReading;

    /// Lists the first file and the readings of each part for files with the given sizes. Another language's reading
    /// comes before each file's one.
    fn list_thread_files(file_sizes: &[usize], thread_count: usize) -> Vec<(FileId, Vec<String>)> {
        let mut packed_files: Vec<Option<Box<[u8]>>> = file_sizes
            .iter()
            .map(|file_size| Some(vec![0; *file_size].into()))
            .collect();
        let linked_readings: Vec<(usize, &str)> = (0..file_sizes.len())
            .map(|file_index| (file_index * 2 + 1, ""))
            .collect();

        // write each reading's index as its path
        let shared_texts = SharedNames::default();
        let mut packed_readings = Vec::new();
        for reading_index in 0..file_sizes.len() * 2 {
            let mut file_reading = FileReading::default();
            file_reading.source_file.path = reading_index.to_string();
            packed_readings.push(PackedReading::pack(file_reading, &mut shared_texts.lock_names()));
        }

        // split the files
        let waiting_files = WaitingFiles::new(&mut packed_files, &linked_readings, &mut packed_readings, &shared_texts);
        let files_by_thread = waiting_files.split_for_threads(thread_count).into_iter();

        // name the reading that each file of a part finds
        let to_thread_files = |thread_files: WaitingFiles<'_>| {
            assert_eq!(thread_files.packed_files.len(), thread_files.linked_readings.len());

            // look the reading up as the link does
            let reading_paths = thread_files.linked_readings.iter().map(|(reading_index, _)| {
                let packed_reading = &thread_files.packed_readings[*reading_index - thread_files.first_reading_index];
                packed_reading.file_path().to_owned()
            });
            (thread_files.first_file_id, reading_paths.collect())
        };
        files_by_thread.map(to_thread_files).collect()
    }

    #[test]
    fn splits_the_files_by_their_size() {
        let to_thread_files = |first_file_id: FileId, reading_indexes: &[usize]| {
            (
                first_file_id,
                reading_indexes.iter().map(usize::to_string).collect::<Vec<String>>(),
            )
        };
        assert_eq!(list_thread_files(&[5, 5, 5, 5], 1), [to_thread_files(0, &[1, 3, 5, 7])]);
        assert_eq!(
            list_thread_files(&[5, 5, 5, 5], 2),
            [to_thread_files(0, &[1, 3]), to_thread_files(2, &[5, 7])]
        );
        assert_eq!(list_thread_files(&[1, 1, 1, 9], 2), [to_thread_files(0, &[1, 3, 5, 7])]);
        assert_eq!(
            list_thread_files(&[9, 1, 1, 1], 2),
            [to_thread_files(0, &[1]), to_thread_files(1, &[3, 5, 7])]
        );

        // leave out the parts that get no file
        assert_eq!(
            list_thread_files(&[5, 5], 4),
            [to_thread_files(0, &[1]), to_thread_files(1, &[3])]
        );
        assert_eq!(list_thread_files(&[], 2), []);
    }
}
