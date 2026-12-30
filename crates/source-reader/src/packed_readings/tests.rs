//! Checks that a packed reading comes back as it was.

use std::panic::{self, AssertUnwindSafe};

use super::*;
use crate::content_hash::ContentHash;
use crate::read_result::{JobHandler, PackageCallSite, PackageCallSiteOptions, PackageEcosystem};

/// Returns a reading with something in each part that a packed reading keeps.
fn to_full_reading() -> FileReading {
    let to_texts = |plain_texts: &[&str]| {
        plain_texts
            .iter()
            .map(|plain_text| SharedText::from(*plain_text))
            .collect()
    };
    let to_candidate = |candidate_line, check_observation: Option<&str>, query_location| SourceCandidate {
        path: "lib/tea.rb".into(),
        line: candidate_line,
        check_name: "loopQuery".into(),
        check_observation: check_observation.map(SharedText::from),
        subject: "databaseQueries".into(),
        query_location,
        has_request_data: candidate_line == 300,
    };

    // use one gem, and leave the uses of another one out
    let package_call_sites = [PackageCallSite::new(&PackageCallSiteOptions {
        ecosystem: PackageEcosystem::Rubygems,
        package_name: "kettle",
        file_path: "lib/tea.rb",
        symbol_name: "Kettle",
        line: 12,
        api: "Kettle.boil",
    })];
    let incomplete_package = IncompletePackage {
        ecosystem: PackageEcosystem::Rubygems,
        package_name: "teapot".to_owned(),
        file_path: "lib/tea.rb".to_owned(),
    };
    FileReading {
        source_file: SourceFile {
            path: "lib/größe/tea.rb".to_owned(),
            hash: ContentHash::new("tea"),
            bytes: 100_000,
            lines: 3_000,
            language: "ruby".into(),
            symbols: RowList::from_packed_rows(&[7, 8, 9]),
            references: to_texts(&["app/cup.rb", "app/pot.rb"]),
            unresolved: to_texts(&["Missing"]),
            resolved_packages: to_texts(&["kettle"]),
            swift_imports: None,
            script_uses: None,
            has_unknown_package_use: true,
            calls: vec![
                SourceCall {
                    name: "pour".into(),
                    path: "app/pot.rb".into(),
                    line: 90,
                },
                SourceCall {
                    name: "fill".into(),
                    path: "app/cup.rb".into(),
                    line: 4,
                },
            ],
            jobs_by_key: Some(Box::new(JobsByKey {
                job_handlers: vec![JobHandler {
                    key: "key".to_owned(),
                    path: "jobs/tea.py".to_owned(),
                    exclusive: true,
                }],
                submitted_jobs: vec!["job".to_owned()],
            })),
            routes: vec![1, 70_000],
            jobs: vec![2],
            queries: vec![3, 4],
            shared_controls: Some(Box::new(SharedControls {
                watched_queues: Some(vec!["queue".to_owned()]),
                performance_controls: None,
            })),
        },
        candidates: vec![
            to_candidate(300, Some("Ruby Tea.all"), None),
            to_candidate(
                20,
                None,
                Some(QueryLocation {
                    query_path: "app/pot.rb".into(),
                    query_line: 5,
                }),
            ),
        ],
        call_sites: FileCallSites {
            package_call_sites: RowList::pack(&package_call_sites),
            incomplete_packages: BTreeSet::from([incomplete_package]),
        },
        has_declared_names_only: true,
        package_manifest: Some(Arc::new(PackageManifest::PackageJson {
            path: "package.json".to_owned(),
            requires: Vec::new(),
        })),
        ..FileReading::default()
    }
}

#[test]
fn returns_each_reading_as_it_was() {
    let shared_texts = SharedNames::default();
    for to_reading in [to_full_reading, FileReading::default] {
        let packed_reading = PackedReading::pack(to_reading(), &mut shared_texts.lock_names());
        let unpacked_reading = packed_reading.unpack(&shared_texts.lock_names());
        assert_eq!(format!("{unpacked_reading:?}"), format!("{:?}", to_reading()));

        // read two parts without the other ones
        assert_eq!(packed_reading.file_path(), unpacked_reading.source_file.path);
        assert_eq!(
            packed_reading.has_declared_names_only(),
            unpacked_reading.has_declared_names_only
        );
    }
}

#[test]
fn packs_a_change_and_drops_the_one_of_a_function_that_panics() {
    let shared_texts = SharedNames::default();
    let mut packed_reading = PackedReading::pack(to_full_reading(), &mut shared_texts.lock_names());
    packed_reading.change_reading(&shared_texts, |file_reading| file_reading.source_file.jobs.push(9));

    // stop in the middle of the second change
    let stopped_change = panic::catch_unwind(AssertUnwindSafe(|| {
        packed_reading.change_reading(&shared_texts, |file_reading| {
            file_reading.source_file.jobs.clear();
            panic!("the link of the file stops");
        });
    }));

    // expect the first change alone
    assert!(stopped_change.is_err());
    assert_eq!(
        packed_reading.unpack(&shared_texts.lock_names()).source_file.jobs,
        [2, 9]
    );
    assert_eq!(packed_reading.take_incomplete_packages().len(), 1);
    assert!(packed_reading.take_incomplete_packages().is_empty());
}
