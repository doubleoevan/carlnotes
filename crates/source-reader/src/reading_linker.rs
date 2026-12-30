//! Link framework calls and cross-file PHP, Ruby, C#, Swift, Java and Kotlin references after parsing.

use crate::csharp_syntax::csharp_file_reader::CSharpFileReader;
use crate::file_reading::FileReading;
use crate::import_resolver::composer_projects::ComposerProjects;
use crate::import_resolver::dotnet_projects::DotnetProjects;
use crate::import_resolver::ruby_projects::RubyProjects;
use crate::import_resolver::swift_modules::SwiftModules;
use crate::import_resolver::workspace_builds::WorkspaceBuilds;
use crate::jvm_syntax::rule_files::JvmRuleFiles;
use crate::name_table::SharedNames;
use crate::packed_readings::PackedReadings;
use crate::php_syntax::php_file_reader::PhpFileReader;
use crate::repository_map::typed_references::{LinkedPlatform, TypedLinkInput, add_typed_references};
use crate::ruby_syntax::ruby_file_reader::RubyFileReader;
use crate::swift_syntax::swift_file_reader::SwiftFileReader;

/// Holds what the links read. The rest of the file reader is dropped first to free its memory, because a link holds
/// the declarations of every file.
pub struct ReadingLinker {
    /// Holds what the PHP files and the templates share.
    pub php_file_reader: PhpFileReader,
    /// Holds the Composer projects.
    pub composer_projects: ComposerProjects,
    /// Holds what the Ruby files and their templates share.
    pub ruby_file_reader: RubyFileReader,
    /// Holds the Ruby projects.
    pub ruby_projects: RubyProjects,
    /// Holds what the C# files share.
    pub csharp_file_reader: CSharpFileReader,
    /// Holds the .NET projects with their usings.
    pub dotnet_projects: DotnetProjects,
    /// Holds what the Swift files share.
    pub swift_file_reader: SwiftFileReader,
    /// Holds the modules of the Swift packages and the Xcode projects.
    pub swift_modules: SwiftModules,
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
    /// Links the component files, whose readings are not packed, and then the PHP, Ruby, C#, Swift and JVM
    /// files, whose readings are. The PHP and the Ruby files are linked on several threads. Returns the indexes of the packed
    /// readings whose link failed.
    pub fn link_readings(
        self,
        request_paths: &[String],
        thread_count: usize,
        file_readings: &mut [Box<FileReading>],
        packed_readings: &mut PackedReadings,
    ) -> Vec<usize> {
        crate::component_syntax::framework_links::link_framework_files(file_readings);
        crate::component_syntax::page_requests::link_requests(file_readings);
        let mut failed_indexes =
            self.php_file_reader
                .add_references(request_paths, &self.composer_projects, thread_count, packed_readings);

        // free the memory of the PHP link before the Ruby link starts
        drop(self.php_file_reader);
        drop(self.composer_projects);

        // link the Ruby files, and free the memory of their link too
        let failed_ruby_indexes =
            self.ruby_file_reader
                .add_references(request_paths, &self.ruby_projects, thread_count, packed_readings);
        failed_indexes.extend(failed_ruby_indexes);
        drop(self.ruby_file_reader);
        drop(self.ruby_projects);

        // link the C# files
        let failed_csharp_indexes =
            self.csharp_file_reader
                .add_references(request_paths, &self.dotnet_projects, packed_readings);
        failed_indexes.extend(failed_csharp_indexes);

        // link the Swift files
        let failed_swift_indexes =
            self.swift_file_reader
                .add_references(request_paths, &self.swift_modules, packed_readings);
        failed_indexes.extend(failed_swift_indexes);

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
        failed_indexes.extend(add_typed_references(jvm_link, packed_readings));
        failed_indexes
    }
}
