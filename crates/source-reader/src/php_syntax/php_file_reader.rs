//! Reads the PHP files and the templates of a selection one by one, and links them once every file is read.

use tree_sitter::Node;

use crate::file_reading::FileReading;
use crate::import_resolver::composer_projects::ComposerProjects;
use crate::name_table::SharedNames;
use crate::php_syntax::packed_facts::pack_php_facts;
use crate::php_syntax::php_reader::read_php;
use crate::php_syntax::rule_files::PhpRuleFiles;
use crate::php_syntax::template_reader::read_template;
use crate::read_request::InspectionKind;
use crate::repository_map::php_references::{PhpLinkInput, add_php_references};
use crate::rules::RuleError;

/// Holds what the PHP files of one read share.
pub struct PhpFileReader {
    /// Holds the names of every file once.
    php_names: SharedNames,
    /// Holds the rule files that the link reads.
    rule_files: PhpRuleFiles,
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
            rule_files: PhpRuleFiles::load(inspection_kind)?,
            should_read_relations: inspection_kind == InspectionKind::Performance,
            should_read_packages: inspection_kind == InspectionKind::Upgrades,
        })
    }

    /// Reads a PHP file's symbols and keeps its facts for the link.
    pub fn read_file(&self, root_node: Node<'_>, source_text: &str, file_reading: &mut FileReading) {
        let php_reading = read_php(root_node, source_text, self.should_read_relations);
        file_reading.source_file.symbols = php_reading.symbols;

        // pack the facts. the names of every PHP file go into one table
        let packed_facts = pack_php_facts(&php_reading.file_facts, &php_reading.name_texts, &self.php_names);
        file_reading.php_facts = Some(packed_facts);
    }

    /// Keeps what the loops of a Blade or a Twig template read. The link checks it with the rows that the code around
    /// the template passes to it.
    pub fn read_template(&self, language_name: &str, source_text: &str, file_reading: &mut FileReading) {
        let template_facts = self
            .should_read_relations
            .then(|| read_template(language_name, source_text));

        // pack the facts, because every template waits for the link
        if let Some(fact_builder) = template_facts.flatten() {
            let packed_facts = pack_php_facts(&fact_builder.file_facts, &fact_builder.name_texts, &self.php_names);
            file_reading.php_facts = Some(packed_facts);
        }
    }

    /// Links the files to each other once every file is read. Returns the indexes of the readings whose link failed, in
    /// rising order.
    pub fn add_references(
        &self,
        request_paths: &[String],
        composer_projects: &ComposerProjects,
        file_readings: &mut [Box<FileReading>],
    ) -> Vec<usize> {
        let link_input = PhpLinkInput {
            request_paths,
            name_table: self.php_names.take_name_table(),
            rule_files: &self.rule_files,
            composer_projects,
            should_read_packages: self.should_read_packages,
        };
        add_php_references(link_input, file_readings)
    }
}
