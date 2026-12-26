//! Checks that the number of threads changes nothing that a read finds, for the languages whose files are linked on
//! several threads.

use crate::support::read_on_threads;

/// Asserts that each inspection kind finds the same on one thread and on several ones.
pub fn assert_same_on_threads(source_files: &[(&str, &str)]) {
    let selected_paths: Vec<&str> = source_files.iter().map(|(file_path, _)| *file_path).collect();
    for inspection_kind in ["performance", "security", "quality", "upgrades"] {
        let read_text = |thread_count| {
            let read_result = read_on_threads(thread_count, inspection_kind, source_files, &selected_paths, &[]);
            serde_json::to_string(&read_result).unwrap()
        };

        // split the files into two parts and into several ones
        let first_text = read_text(1);
        for thread_count in [2, 5] {
            assert_eq!(
                read_text(thread_count),
                first_text,
                "{inspection_kind} on {thread_count} threads"
            );
        }
    }
}
