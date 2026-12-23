//! Holds the names that a Go file uses and that another file of the repository can declare.
//! The names are picked when the file is read.

use std::collections::{BTreeMap, BTreeSet, HashSet};
use std::mem;

use crate::go_syntax::go_imports::GoImportSpec;
use crate::go_syntax::go_names::{GoNameRole, GoNames};
use crate::import_resolver::go_modules::GoPackageFolder;
use crate::read_result::SourceSymbol;
use crate::shared_text::{SharedText, TextPool};

/// Holds the names that a Go file uses and that another file of the repository can declare.
#[derive(Debug)]
pub struct GoFileNames {
    /// Names the package that the file belongs to.
    pub package_name: String,
    /// Lists the imports of packages in the selection.
    pub folder_imports: Vec<GoFolderImport>,
    /// Holds the used names by the name before their dot. A name without a dot is under the empty text.
    pub names_by_qualifier: BTreeMap<SharedText, BTreeSet<SharedText>>,
    /// Lists the calls in source order.
    pub calls: Vec<GoCall>,
}

/// Holds one import of a package in the selection.
#[derive(Clone, Debug)]
pub struct GoFolderImport {
    /// Holds the import as written in the file.
    pub import: GoImportSpec,
    /// Holds the package's folder.
    pub package_folder: GoPackageFolder,
}

/// Holds one call.
#[derive(Debug)]
pub struct GoCall {
    /// Holds the name before the dot or an empty text.
    pub qualifier: SharedText,
    /// Holds the called name.
    pub name: SharedText,
    /// Holds the call's line.
    pub line: usize,
}

impl GoFileNames {
    /// Picks the names that another file can declare, out of every name that a file uses.
    pub fn new(
        package_name: String,
        go_names: &GoNames<'_>,
        symbols: &[SourceSymbol],
        folder_imports: Vec<GoFolderImport>,
    ) -> Self {
        let declared_names: HashSet<&str> = symbols.iter().map(|source_symbol| &*source_symbol.name).collect();
        let mut file_names = Self {
            package_name,
            folder_imports,
            names_by_qualifier: BTreeMap::new(),
            calls: Vec::new(),
        };
        for name_use in &go_names.uses {
            // skip a use if the file itself declares the bare name or the value before the dot
            if declared_names.contains(name_use.qualifier.unwrap_or(name_use.name)) {
                continue;
            }

            // list any other name under its qualifier
            let qualifier = SharedText::from(name_use.qualifier.unwrap_or_default());
            let name = SharedText::from(name_use.name);
            file_names
                .names_by_qualifier
                .entry(qualifier.clone())
                .or_default()
                .insert(name.clone());

            // list a call with its line
            if name_use.role == GoNameRole::Call {
                file_names.calls.push(GoCall {
                    qualifier,
                    name,
                    line: name_use.line,
                });
            }
        }
        file_names
    }

    /// Shares the names that the other files of the thread repeat.
    pub fn share_texts(&mut self, text_pool: &mut TextPool) {
        // fill each set again. a set's members cannot change in place
        for (mut qualifier, names) in mem::take(&mut self.names_by_qualifier) {
            text_pool.share(&mut qualifier);
            let shared_names = self.names_by_qualifier.entry(qualifier).or_default();
            for mut name in names {
                text_pool.share(&mut name);
                shared_names.insert(name);
            }
        }

        // share the names that the calls repeat
        self.calls.shrink_to_fit();
        for go_call in &mut self.calls {
            text_pool.share(&mut go_call.qualifier);
            text_pool.share(&mut go_call.name);
        }
    }
}
