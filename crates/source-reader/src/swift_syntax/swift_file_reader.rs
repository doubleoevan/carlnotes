//! Reads the Swift files of a repository one by one, and links them once every file is read.

use tree_sitter::Node;

use crate::file_reading::{FileReading, LinkGroup};
use crate::import_resolver::swift_modules::SwiftModules;
use crate::import_resolver::workspace_builds::WorkspaceBuilds;
use crate::name_table::SharedNames;
use crate::packed_readings::PackedReadings;
use crate::packed_rows::RowList;
use crate::repository_map::typed_references::{LinkedPlatform, TypedLinkInput, add_typed_references};
use crate::rules::RuleError;
use crate::swift_syntax::swift_reader::read_swift;
use crate::swift_syntax::value_lists::SwiftValueRule;
use crate::typed_languages::packed_facts::pack_facts;

/// Holds what the Swift files of one read share.
pub struct SwiftFileReader {
    /// Holds the names of every file once.
    swift_names: SharedNames,
    /// Says what the members of types outside the repository return.
    value_rule: SwiftValueRule,
}

impl SwiftFileReader {
    /// Loads the Swift rules.
    pub fn load() -> Result<Self, RuleError> {
        Ok(Self {
            swift_names: SharedNames::default(),
            value_rule: SwiftValueRule::load()?,
        })
    }

    /// Reads a file's symbols and keeps its facts for the link.
    pub fn read_file(
        &self,
        root_node: Node<'_>,
        source_text: &str,
        file_reading: &mut FileReading,
        read_packages: bool,
    ) {
        let swift_reading = read_swift(root_node, source_text, &self.swift_names);
        if read_packages {
            super::package_calls::record_calls(root_node, source_text, &self.swift_names, &swift_reading, file_reading);
        }
        // Keep the declarations and typed facts for the whole selection.
        file_reading.source_file.symbols = RowList::pack(&swift_reading.symbols);
        file_reading.keep_packed_facts(LinkGroup::Swift, pack_facts(&swift_reading.file_facts));
    }

    /// Links the files to each other once every file is read. Returns the indexes of the readings whose link failed, in
    /// rising order.
    pub fn add_references(
        &self,
        request_paths: &[String],
        swift_modules: &SwiftModules,
        packed_readings: &mut PackedReadings,
    ) -> Vec<usize> {
        // the modules say what a file sees, so no workspace does
        let no_workspaces = WorkspaceBuilds::default();
        let link_input = TypedLinkInput {
            request_paths,
            name_table: self.swift_names.take_name_table(),
            linked_platform: LinkedPlatform::Swift {
                value_rule: &self.value_rule,
                swift_modules,
            },
            workspace_builds: &no_workspaces,
            should_read_packages: false,
        };
        add_typed_references(link_input, packed_readings)
    }
}
