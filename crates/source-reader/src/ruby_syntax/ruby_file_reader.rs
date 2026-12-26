//! Reads the Ruby files and the templates of a selection one by one, and links them once every file is read.

use std::rc::Rc;

use tree_sitter::Node;

use crate::file_reading::{FileReading, LinkGroup};
use crate::import_resolver::ruby_projects::RubyProjects;
use crate::language::SyntaxLanguage;
use crate::name_table::SharedNames;
use crate::packed_readings::PackedReadings;
use crate::packed_rows::RowList;
use crate::read_request::InspectionKind;
use crate::read_result::UnreadReason;
use crate::repository_map::untyped_references::{UntypedLinkInput, add_untyped_references};
use crate::ruby_syntax::ruby_language::RubyLanguage;
use crate::ruby_syntax::ruby_reader::{RubyCode, RubyReading, RubySource, read_ruby};
use crate::ruby_syntax::template_code::TemplateCode;
use crate::ruby_syntax::template_paths::{ROW_TEMPLATE_ENDING, is_template_path};
use crate::rules::RuleError;
use crate::syntax_tree::{PARSE_TIME_LIMIT, parse_source, to_tree};
use crate::untyped_languages::packed_facts::pack_file_facts;
use crate::untyped_languages::rule_files::RuleFiles;

/// Holds what the Ruby files of one read share.
pub struct RubyFileReader {
    /// Holds the names of every file once.
    ruby_names: SharedNames,
    /// Holds the rule files that the link reads.
    rule_files: RuleFiles,
    /// Says whether the inspection kind reads the uses of packages.
    should_read_packages: bool,
    /// Says whether the inspection kind is Security, which reads what a template prints and trusts a checked value.
    is_security: bool,
    /// Says whether the inspection kind is Performance, which asks which line runs a query.
    is_performance: bool,
}

impl RubyFileReader {
    /// Loads the Ruby rules of an inspection kind.
    pub fn load(inspection_kind: InspectionKind) -> Result<Self, RuleError> {
        Ok(Self {
            ruby_names: SharedNames::default(),
            rule_files: RuleFiles::load(inspection_kind, "ruby")?,
            should_read_packages: inspection_kind == InspectionKind::Upgrades,
            is_security: inspection_kind == InspectionKind::Security,
            is_performance: inspection_kind == InspectionKind::Performance,
        })
    }

    /// Reads a Ruby file's symbols and keeps its facts for the link. A template such as `index.json.jbuilder` is a Ruby
    /// file with nothing around its code. A file that does more than its facts can hold stays unread.
    pub fn read_file(
        &self,
        root_node: Node<'_>,
        source_text: &str,
        file_reading: &mut FileReading,
    ) -> Result<(), UnreadReason> {
        let file_path = &file_reading.source_file.path;
        let ruby_source = match is_template_path(file_path) {
            true if file_path.ends_with(ROW_TEMPLATE_ENDING) => RubySource::RowTemplate,
            true => RubySource::Template { printed_values: &[] },
            false => RubySource::Program,
        };
        let ruby_code = RubyCode {
            source_text,
            ruby_source,
            trusts_checks: self.is_security,
            keeps_macros: self.should_read_packages,
            loads_arrays: self.is_performance,
        };

        // keep the symbols and the facts
        let ruby_reading = read_ruby(root_node, ruby_code);
        file_reading.source_file.symbols = RowList::pack(&ruby_reading.symbols);
        self.keep_packed_facts(&ruby_reading, file_reading)
    }

    /// Reads the code of a template.
    pub fn read_template(
        &self,
        template_code: &TemplateCode,
        file_reading: &mut FileReading,
    ) -> Result<(), UnreadReason> {
        let source_text = &template_code.code_text;
        let syntax_root = parse_source(source_text, SyntaxLanguage::Ruby, PARSE_TIME_LIMIT)?;
        let printed_values = match self.is_security {
            true => &template_code.printed_values[..],
            false => &[],
        };

        // read the code with the places of its printed values
        let ruby_code = RubyCode {
            source_text,
            ruby_source: RubySource::Template { printed_values },
            trusts_checks: self.is_security,
            keeps_macros: self.should_read_packages,
            loads_arrays: self.is_performance,
        };
        let template_reading = read_ruby(to_tree(&syntax_root).root_node(), ruby_code);
        self.keep_packed_facts(&template_reading, file_reading)
    }

    /// Links the files to each other once every file is read. Returns the indexes of the readings whose link failed, in
    /// rising order.
    pub fn add_references(
        &self,
        request_paths: &[String],
        ruby_projects: &RubyProjects,
        thread_count: usize,
        packed_readings: &mut PackedReadings,
    ) -> Vec<usize> {
        let link_input = UntypedLinkInput {
            request_paths,
            name_table: self.ruby_names.take_name_table(),
            rule_files: &self.rule_files,
            linked_projects: &ruby_projects.linked_projects,
            linked_language: Rc::new(RubyLanguage::new(ruby_projects)),
            link_group: LinkGroup::Ruby,
            should_read_packages: self.should_read_packages,
            thread_count,
        };
        add_untyped_references(link_input, packed_readings)
    }

    /// Packs the facts of a file. The names of every file go into one table.
    fn keep_packed_facts(
        &self,
        ruby_reading: &RubyReading<'_>,
        file_reading: &mut FileReading,
    ) -> Result<(), UnreadReason> {
        if ruby_reading.file_facts.has_left_out_facts {
            return Err(UnreadReason::ParseFailure);
        }

        // keep them with the file
        let packed_facts = pack_file_facts(&ruby_reading.file_facts, &ruby_reading.name_texts, &self.ruby_names);
        file_reading.keep_packed_facts(LinkGroup::Ruby, packed_facts);
        Ok(())
    }
}
