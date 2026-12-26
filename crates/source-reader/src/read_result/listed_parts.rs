//! Writes each list of the result straight from the files' readings, in path order.

use serde::ser::SerializeSeq;
use serde::{Serialize, Serializer};

use super::ReadResult;
use crate::file_reading::FileReading;

/// Names a part of a reading that the result lists for all files together.
#[derive(Clone, Copy)]
pub enum ReadingPart {
    /// Marks the map entry.
    SourceFile,
    /// Marks the candidates.
    Candidates,
    /// Marks the uses of packages.
    PackageCallSites,
    /// Marks the declarations of a manifest.
    PackageManifest,
}

/// Writes one part of every reading as one list.
pub struct ListedReadingPart<'result> {
    /// Holds the readings.
    pub read_result: &'result ReadResult,
    /// Names the part.
    pub reading_part: ReadingPart,
}

impl Serialize for ListedReadingPart<'_> {
    fn serialize<Output: Serializer>(&self, serializer: Output) -> Result<Output::Ok, Output::Error> {
        let mut part_list = serializer.serialize_seq(None)?;

        // write the part of each file
        self.read_result
            .visit_readings(|file_reading| match self.reading_part {
                ReadingPart::SourceFile => part_list.serialize_element(&file_reading.source_file),
                ReadingPart::Candidates => {
                    let mut source_candidates = file_reading.candidates.iter();
                    source_candidates.try_for_each(|source_candidate| part_list.serialize_element(source_candidate))
                }
                ReadingPart::PackageCallSites => {
                    // open one packed row at a time
                    let mut package_call_sites = file_reading.call_sites.package_call_sites.iter();
                    package_call_sites.try_for_each(|package_call_site| part_list.serialize_element(&package_call_site))
                }
                ReadingPart::PackageManifest => {
                    // write no more than the one manifest that a file is
                    let mut package_manifest = file_reading.package_manifest.iter();
                    package_manifest.try_for_each(|package_manifest| part_list.serialize_element(&**package_manifest))
                }
            })?;
        part_list.end()
    }
}

impl ReadResult {
    /// Gives each reading to a function in path order. A packed reading is open only for its call.
    fn visit_readings<WriteError>(
        &self,
        mut visit_reading: impl FnMut(&FileReading) -> Result<(), WriteError>,
    ) -> Result<(), WriteError> {
        let shared_texts = self.packed_readings.shared_texts.lock_names();
        let mut file_readings = self.file_readings.iter().peekable();
        for packed_reading in &self.packed_readings.reading_list {
            // visit the unpacked readings before the packed one
            while let Some(file_reading) =
                file_readings.next_if(|file_reading| *file_reading.source_file.path < *packed_reading.file_path())
            {
                visit_reading(file_reading)?;
            }

            // open the packed one
            visit_reading(&packed_reading.unpack(&shared_texts))?;
        }

        // visit the unpacked readings after the last packed one
        file_readings.try_for_each(|file_reading| visit_reading(file_reading))
    }
}
