//! Link framework calls and cross-file PHP, C#, Java and Kotlin references after parsing.

use crate::csharp_syntax::csharp_file_reader::CSharpFileReader;
use crate::file_reading::FileReading;
use crate::import_resolver::composer_projects::ComposerProjects;
use crate::import_resolver::dotnet_projects::DotnetProjects;
use crate::import_resolver::workspace_builds::WorkspaceBuilds;
use crate::jvm_syntax::rule_files::JvmRuleFiles;
use crate::name_table::SharedNames;
use crate::php_syntax::php_file_reader::PhpFileReader;
use crate::repository_map::typed_references::{LinkedPlatform, TypedLinkInput, add_typed_references};

/// Holds what the links read. The rest of the file reader is dropped first to free its memory, because a link holds
/// the declarations of every file.
pub struct ReadingLinker {
    /// Holds what the PHP files and the templates share.
    pub php_file_reader: PhpFileReader,
    /// Holds the Composer projects.
    pub composer_projects: ComposerProjects,
    /// Holds what the C# files share.
    pub csharp_file_reader: CSharpFileReader,
    /// Holds the .NET projects with their usings.
    pub dotnet_projects: DotnetProjects,
    /// Holds each name of the Java and Kotlin files once.
    pub jvm_names: SharedNames,
    /// Holds the rule files that the link of the Java and Kotlin files reads.
    pub jvm_rule_files: JvmRuleFiles,
    /// Holds the Maven modules and Gradle projects.
    pub jvm_workspace_builds: WorkspaceBuilds,
    /// Says whether the inspection kind reads the uses of packages in Java and Kotlin files.
    pub should_read_packages: bool,
}

impl ReadingLinker {
    /// Links the component, PHP, C# and JVM files. Returns the indexes of the readings whose link failed.
    pub fn link_readings(self, request_paths: &[String], file_readings: &mut [Box<FileReading>]) -> Vec<usize> {
        crate::component_syntax::framework_links::link_framework_files(file_readings);
        crate::component_syntax::page_requests::link_requests(file_readings);
        let mut failed_indexes =
            self.php_file_reader
                .add_references(request_paths, &self.composer_projects, file_readings);

        // free the memory of the PHP link before the next link starts
        drop(self.php_file_reader);
        drop(self.composer_projects);
        let failed_csharp_indexes =
            self.csharp_file_reader
                .add_references(request_paths, &self.dotnet_projects, file_readings);
        failed_indexes.extend(failed_csharp_indexes);

        // link the Java and Kotlin files last
        let jvm_link = TypedLinkInput {
            request_paths,
            name_table: self.jvm_names.take_name_table(),
            linked_platform: LinkedPlatform::Jvm {
                rule_files: &self.jvm_rule_files,
            },
            workspace_builds: &self.jvm_workspace_builds,
            should_read_packages: self.should_read_packages,
        };
        failed_indexes.extend(add_typed_references(jvm_link, file_readings));
        failed_indexes
    }
}
