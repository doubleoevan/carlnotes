//! Reads the C# files of a repository and the pages that name their types one by one, and links them once every file is
//! read.

use tree_sitter::Node;

use crate::csharp_syntax::csharp_reader::{CSharpReaderInput, read_csharp};
use crate::csharp_syntax::declaration_scanner::scan_declarations;
use crate::csharp_syntax::name_roles::NameRoles;
use crate::csharp_syntax::page_types::PageTypes;
use crate::csharp_syntax::rule_files::CSharpRuleFiles;
use crate::file_reading::{FileReading, LinkGroup};
use crate::import_resolver::dotnet_projects::DotnetProjects;
use crate::language::PageLanguage;
use crate::name_table::SharedNames;
use crate::packed_numbers::FactWriter;
use crate::packed_readings::PackedReadings;
use crate::packed_rows::RowList;
use crate::read_request::InspectionKind;
use crate::repository_map::typed_references::{LinkedPlatform, TypedLinkInput, add_typed_references};
use crate::rules::RuleError;
use crate::text_rules::text_patterns::TextPatterns;
use crate::typed_languages::packed_facts::pack_facts;

/// Holds what the C# files of one read share.
pub struct CSharpFileReader {
    /// Holds the names of every file once.
    csharp_names: SharedNames,
    /// Holds the names that the walk of a file acts on.
    name_roles: NameRoles,
    /// Holds the rule files that the link reads.
    rule_files: CSharpRuleFiles,
    /// Finds the types that a page names.
    page_types: PageTypes,
    /// Says what the read is for. The walk of a file keeps only what a check of the kind asks for.
    inspection_kind: InspectionKind,
}

impl CSharpFileReader {
    /// Loads the C# rules of an inspection kind.
    pub fn load(inspection_kind: InspectionKind, text_patterns: &TextPatterns) -> Result<Self, RuleError> {
        let csharp_names = SharedNames::default();
        let name_roles = NameRoles::load(&csharp_names)?;
        Ok(Self {
            csharp_names,
            name_roles,
            rule_files: CSharpRuleFiles::load(inspection_kind)?,
            page_types: PageTypes::load(text_patterns)?,
            inspection_kind,
        })
    }

    /// Returns what the walks of all files share.
    fn to_reader_input(&self) -> CSharpReaderInput<'_> {
        CSharpReaderInput {
            csharp_names: &self.csharp_names,
            name_roles: &self.name_roles,
            inspection_kind: self.inspection_kind,
        }
    }

    /// Reads a file's symbols and map lines and keeps its facts for the link.
    pub fn read_file(&self, root_node: Node<'_>, source_text: &str, file_reading: &mut FileReading) {
        let csharp_reading = read_csharp(root_node, source_text, self.to_reader_input());

        // fill the file's map entry and pack the facts that the link reads once every file is read
        let source_file = &mut file_reading.source_file;
        source_file.symbols = RowList::pack(&csharp_reading.symbols);
        source_file.routes = csharp_reading.map_lines.routes;
        source_file.jobs = csharp_reading.map_lines.jobs;
        source_file.queries = csharp_reading.map_lines.queries;
        file_reading.keep_packed_facts(LinkGroup::CSharp, pack_facts(&csharp_reading.file_facts));
    }

    /// Keeps the names of the types and the extension methods of a file that belongs to another part of a split read.
    pub fn read_declarations(&self, source_text: &str, file_reading: &mut FileReading) {
        let setting_names = self.rule_files.list_setting_names();
        let file_facts = scan_declarations(source_text, self.to_reader_input(), &setting_names);
        file_reading.keep_packed_facts(LinkGroup::CSharp, pack_facts(&file_facts));
    }

    /// Keeps the types that a page names. The link connects the page with the files that declare them.
    pub fn read_page(&self, page_language: PageLanguage, source_text: &str, file_reading: &mut FileReading) {
        let type_names = self
            .page_types
            .list_names(page_language, source_text, self.to_reader_input());
        let mut fact_writer = FactWriter::default();
        fact_writer.write_ids(&type_names);
        file_reading.keep_packed_facts(LinkGroup::CSharpPage, fact_writer.packed_bytes.into_boxed_slice());
    }

    /// Links the files to each other once every file is read. Returns the indexes of the readings whose link failed, in
    /// rising order.
    pub fn add_references(
        &self,
        request_paths: &[String],
        dotnet_projects: &DotnetProjects,
        packed_readings: &mut PackedReadings,
    ) -> Vec<usize> {
        let link_input = TypedLinkInput {
            request_paths,
            name_table: self.csharp_names.take_name_table(),
            linked_platform: LinkedPlatform::Dotnet {
                rule_files: &self.rule_files,
                dotnet_projects,
            },
            workspace_builds: &dotnet_projects.workspace_builds,
            should_read_packages: self.inspection_kind == InspectionKind::Upgrades,
        };
        add_typed_references(link_input, packed_readings)
    }
}
