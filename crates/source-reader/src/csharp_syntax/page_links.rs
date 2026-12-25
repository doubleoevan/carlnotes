//! Lists the C# files that a page references: the file beside it that holds its code, and the file of each type that
//! the page names. A page has no usings that the reader follows, so a name leads to a file only if no other file
//! declares it.

use std::collections::BTreeSet;

use crate::typed_languages::declared_names::FileId;
use crate::typed_languages::facts::{FactId, NO_FACT, to_fact_id};
use crate::typed_languages::link_index::LinkIndex;
use crate::typed_languages::project_types::TYPE_PRIVATE;

/// Starts a name that is written in full.
const GLOBAL_PREFIX: &str = "global::";

/// Finds the files of the types that the pages of a read name.
pub(crate) struct PageLinks<'link, 'paths> {
    /// Holds what the C# files of the read declare.
    link_index: &'link LinkIndex<'paths>,
    /// Lists the name and the file of each type that other files can name, in this order.
    declared_types: Vec<(FactId, FileId)>,
}

impl<'link, 'paths> PageLinks<'link, 'paths> {
    /// Sorts the types of the read by their names.
    pub(crate) fn new(link_index: &'link LinkIndex<'paths>) -> Self {
        let project_types = &link_index.project_types;
        let every_type = (0..to_fact_id(project_types.len())).filter_map(|type_id| project_types.get(type_id));

        // a type inside another type and a `file` type have no name that a page can write alone
        let mut declared_types: Vec<(FactId, FileId)> = every_type
            .filter(|project_type| project_type.container_id == NO_FACT && project_type.flags & TYPE_PRIVATE == 0)
            .map(|project_type| (project_type.name, project_type.file_id))
            .collect();
        declared_types.sort_unstable();
        Self {
            link_index,
            declared_types,
        }
    }

    /// Lists the files that a page references. The file beside it with its code always counts.
    pub(crate) fn list_referenced_files(&self, page_path: &str, type_names: &[FactId]) -> BTreeSet<&'paths str> {
        let code_file = self.link_index.find_file(&format!("{page_path}.cs"));
        let declaring_files = type_names
            .iter()
            .filter_map(|type_name| self.find_declaring_file(*type_name));

        // list the paths with no path twice
        declaring_files
            .chain(code_file)
            .map(|file_id| self.link_index.path(file_id))
            .collect()
    }

    /// Finds the only file that declares a type.
    fn find_declaring_file(&self, type_name: FactId) -> Option<FileId> {
        let name_table = &self.link_index.name_table;
        let type_text = name_table.text(type_name);
        let plain_text = type_text.strip_prefix(GLOBAL_PREFIX).unwrap_or(type_text);

        // a name with a dot starts with its namespace
        if let Some((namespace_text, own_text)) = plain_text.rsplit_once('.') {
            let namespace_name = name_table.find(namespace_text)?;
            let declared_names = self
                .link_index
                .declared_names
                .find(namespace_name, name_table.find(own_text)?);
            return find_only_file(declared_names, |declared_name| declared_name.file_id);
        }

        // a bare name can stand for a type of any namespace
        let own_name = name_table.find(plain_text)?;
        let first_index = self
            .declared_types
            .partition_point(|(type_name, _)| *type_name < own_name);

        // the types of one name follow each other
        let named_types = self.declared_types.get(first_index..)?;
        let name_count = named_types.partition_point(|(type_name, _)| *type_name == own_name);
        find_only_file(named_types.get(..name_count)?, |(_, file_id)| *file_id)
    }
}

/// Finds the file of some declarations if one file holds all of them. The declarations are in the order of their files.
fn find_only_file<Declaration>(
    type_declarations: &[Declaration],
    to_file_id: impl Fn(&Declaration) -> FileId,
) -> Option<FileId> {
    let first_file = to_file_id(type_declarations.first()?);
    let last_file = to_file_id(type_declarations.last()?);
    (first_file == last_file).then_some(first_file)
}
