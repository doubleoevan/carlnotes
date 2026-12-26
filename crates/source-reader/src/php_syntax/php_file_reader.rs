//! Reads the PHP files and the templates of a selection one by one, and links them once every file is read.

use std::rc::Rc;

use tree_sitter::Node;

use crate::file_reading::{FileReading, LinkGroup};
use crate::import_resolver::composer_projects::ComposerProjects;
use crate::name_table::SharedNames;
use crate::packed_readings::PackedReadings;
use crate::packed_rows::RowList;
use crate::php_syntax::php_language::PhpLanguage;
use crate::php_syntax::php_reader::read_php;
use crate::php_syntax::template_reader::read_template;
use crate::read_request::InspectionKind;
use crate::repository_map::untyped_references::{UntypedLinkInput, add_untyped_references};
use crate::rules::RuleError;
use crate::untyped_languages::packed_facts::pack_file_facts;
use crate::untyped_languages::rule_files::RuleFiles;

/// Holds what the PHP files of one read share.
pub struct PhpFileReader {
    /// Holds the names of every file once.
    php_names: SharedNames,
    /// Holds the rule files that the link reads.
    rule_files: RuleFiles,
    /// Says whether the inspection kind checks which relations of a database row the code reads.
    should_read_relations: bool,
    /// Says whether the inspection kind reads the uses of packages.
    should_read_packages: bool,
}

impl PhpFileReader {
    /// Loads the PHP rules of an inspection kind.
    pub fn load(inspection_kind: InspectionKind) -> Result<Self, RuleError> {
        Ok(Self {
            php_names: SharedNames::default(),
            rule_files: RuleFiles::load(inspection_kind, "php")?,
            should_read_relations: inspection_kind == InspectionKind::Performance,
            should_read_packages: inspection_kind == InspectionKind::Upgrades,
        })
    }

    /// Reads a PHP file's symbols and keeps its facts for the link.
    pub fn read_file(&self, root_node: Node<'_>, source_text: &str, file_reading: &mut FileReading) {
        let php_reading = read_php(root_node, source_text, self.should_read_relations);
        file_reading.source_file.symbols = RowList::pack(&php_reading.symbols);

        // pack the facts. the names of every PHP file go into one table
        let packed_facts = pack_file_facts(&php_reading.file_facts, &php_reading.name_texts, &self.php_names);
        file_reading.keep_packed_facts(LinkGroup::Php, packed_facts);
    }

    /// Keeps what the loops of a Blade or a Twig template read. The link checks it with the rows that the code around
    /// the template passes to it.
    pub fn read_template(&self, language_name: &str, source_text: &str, file_reading: &mut FileReading) {
        let template_facts = self
            .should_read_relations
            .then(|| read_template(language_name, source_text));

        // pack the facts, because every template waits for the link
        if let Some(fact_builder) = template_facts.flatten() {
            let packed_facts = pack_file_facts(&fact_builder.file_facts, &fact_builder.name_texts, &self.php_names);
            file_reading.keep_packed_facts(LinkGroup::Php, packed_facts);
        }
    }

    /// Links the files to each other once every file is read. Returns the indexes of the readings whose link failed, in
    /// rising order.
    pub fn add_references(
        &self,
        request_paths: &[String],
        composer_projects: &ComposerProjects,
        thread_count: usize,
        packed_readings: &mut PackedReadings,
    ) -> Vec<usize> {
        let link_input = UntypedLinkInput {
            request_paths,
            name_table: self.php_names.take_name_table(),
            rule_files: &self.rule_files,
            linked_projects: &composer_projects.linked_projects,
            linked_language: Rc::new(PhpLanguage::new(composer_projects)),
            link_group: LinkGroup::Php,
            should_read_packages: self.should_read_packages,
            thread_count,
        };
        add_untyped_references(link_input, packed_readings)
    }
}
