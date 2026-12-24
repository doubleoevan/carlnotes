//! Links the readings of the PHP, Java and Kotlin files to each other once every file is read.

use crate::file_reading::FileReading;
use crate::import_resolver::composer_projects::ComposerProjects;
use crate::import_resolver::jvm_builds::JvmBuilds;
use crate::jvm_syntax::rule_files::JvmRuleFiles;
use crate::name_table::SharedNames;
use crate::php_syntax::php_file_reader::PhpFileReader;
use crate::repository_map::jvm_references::{JvmLinkInput, add_jvm_references};

/// Holds what the links read. The rest of the file reader is dropped first to free its memory, because a link holds
/// the declarations of every file.
pub struct ReadingLinker {
    /// Holds what the PHP files and the templates share.
    pub php_file_reader: PhpFileReader,
    /// Holds the Composer projects.
    pub composer_projects: ComposerProjects,
    /// Holds each name of the Java and Kotlin files once.
    pub jvm_names: SharedNames,
    /// Holds the rule files that the link of the Java and Kotlin files reads.
    pub jvm_rule_files: JvmRuleFiles,
    /// Holds the Maven modules and Gradle projects.
    pub jvm_builds: JvmBuilds,
    /// Says whether the inspection kind reads the uses of packages in Java and Kotlin files.
    pub should_read_packages: bool,
}

impl ReadingLinker {
    /// Links the PHP files and then the Java and Kotlin files. Returns the indexes of the readings whose link failed.
    pub fn link_readings(self, request_paths: &[String], file_readings: &mut [Box<FileReading>]) -> Vec<usize> {
        let mut failed_indexes =
            self.php_file_reader
                .add_references(request_paths, &self.composer_projects, file_readings);

        // free the memory of the PHP link before the next link starts
        drop(self.php_file_reader);
        drop(self.composer_projects);
        let link_input = JvmLinkInput {
            request_paths,
            name_table: self.jvm_names.take_name_table(),
            rule_files: &self.jvm_rule_files,
            jvm_builds: &self.jvm_builds,
            should_read_packages: self.should_read_packages,
        };
        failed_indexes.extend(add_jvm_references(link_input, file_readings));
        failed_indexes
    }
}
