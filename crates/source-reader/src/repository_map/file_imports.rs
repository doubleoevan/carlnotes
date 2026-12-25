//! Sorts a file's imports into the files, the packages and the names that nothing accounts for.
//! Lists the file's calls to the symbols that it imports from other files.

use std::collections::{BTreeSet, HashMap};

use crate::component_syntax::imported_tags::ImportedTag;
use crate::go_syntax::go_imports::GoImportSpec;
use crate::import_resolver::{GoImport, ImportResolution, ImportResolver};
use crate::package_call_sites::imported_calls::{CalledMember, ImportedCall};
use crate::read_result::{SourceCall, SourceFile};
use crate::repository_map::go_file_names::GoFolderImport;
use crate::script_syntax::script_imports::ImportedExport;
use crate::shared_text::SharedText;

/// Limits the calls that one file lists.
pub const MAXIMUM_CALLS: usize = 200;

/// Says why an import below a selected package or namespace leads to no selected file.
pub const MISSING_TYPE_REASON: &str = " (generated or missing type)";

/// Resolves a file's imports into its map entry and returns the file that each import stands for.
pub fn add_imports(
    source_file: &mut SourceFile,
    import_specifiers: &BTreeSet<String>,
    import_resolver: &ImportResolver,
) -> HashMap<String, String> {
    let mut references = BTreeSet::new();
    let mut imported_files = HashMap::new();
    for specifier in import_specifiers {
        match import_resolver.resolve(&source_file.path, specifier) {
            ImportResolution::File(file_path) => {
                // list an import of a package of the repository as a file and as a package
                if !specifier.starts_with('.') {
                    source_file.resolved_packages.push(specifier.as_str().into());
                }
                references.insert(SharedText::from(file_path.as_str()));
                imported_files.insert(specifier.clone(), file_path);
            }
            ImportResolution::Package => source_file.resolved_packages.push(specifier.as_str().into()),
            ImportResolution::Unresolved => source_file.unresolved.push(specifier.as_str().into()),
        }
    }
    source_file.references = references.into_iter().collect();
    imported_files
}

/// Sorts a Go file's imports into its map entry and returns the imports by what each import stands for.
pub fn add_go_imports(
    source_file: &mut SourceFile,
    imports: &[GoImportSpec],
    import_resolver: &ImportResolver,
) -> GoFileImports {
    let mut go_file_imports = GoFileImports::default();
    let mut resolved_packages = BTreeSet::new();
    let mut unresolved_imports = BTreeSet::new();
    for import in imports {
        let import_path = &import.import_path;
        match import_resolver.resolve_go(&source_file.path, import_path) {
            GoImport::Folder(package_folder) => {
                // list an import of another module of the repository as a package that `go.mod` can require
                if !package_folder.is_own_module {
                    resolved_packages.insert(SharedText::from(import_path.as_str()));
                }
                go_file_imports.folder_imports.push(GoFolderImport {
                    import: import.clone(),
                    package_folder,
                });
            }

            // the platform's own packages need no manifest
            GoImport::StandardLibrary => {
                resolved_packages.insert(import_path.as_str().into());
            }
            GoImport::Module => {
                resolved_packages.insert(import_path.as_str().into());
                go_file_imports.module_imports.push(import.clone());
            }
            // count the uses of a module that another `go.mod` requires. the module is outside this read
            GoImport::Unresolved => {
                unresolved_imports.insert(SharedText::from(import_path.as_str()));
                go_file_imports.module_imports.push(import.clone());
            }
        }
    }

    // write each list in order
    source_file.resolved_packages = resolved_packages.into_iter().collect();
    source_file.unresolved = unresolved_imports.into_iter().collect();
    go_file_imports
}

/// Holds a Go file's imports by what each import stands for.
#[derive(Debug, Default)]
pub struct GoFileImports {
    /// Lists the imports of packages in the selection.
    pub folder_imports: Vec<GoFolderImport>,
    /// Lists the imports of modules outside the selection.
    pub module_imports: Vec<GoImportSpec>,
}

/// Adds the tags of a component that stand for an import as calls to the other component. The calls keep the order of
/// their lines.
pub fn add_tag_calls(
    source_file: &mut SourceFile,
    imported_tags: &[ImportedTag<'_>],
    imported_files: &HashMap<String, String>,
) {
    let tag_calls = imported_tags.iter().filter_map(|imported_tag| {
        let file_path = imported_files.get(&imported_tag.imported_name.specifier)?;
        Some(SourceCall {
            name: imported_tag.to_component_name().into(),
            path: file_path.as_str().into(),
            line: imported_tag.line,
        })
    });

    source_file.calls.extend(tag_calls);
    source_file.calls.sort_by_key(|source_call| source_call.line);
    source_file.calls.truncate(MAXIMUM_CALLS);
}

/// Adds a file's calls to the symbols that the file imports from other files.
pub fn add_calls(
    source_file: &mut SourceFile,
    imported_calls: &[ImportedCall<'_, '_, '_>],
    imported_files: &HashMap<String, String>,
) {
    let source_calls = imported_calls.iter().filter_map(|imported_call| {
        let file_path = imported_files.get(&imported_call.imported_name.specifier)?;
        let called_name = match (imported_call.member, &imported_call.imported_name.export) {
            (CalledMember::Unknown, _) => return None,
            (CalledMember::Named(member_name), _) => member_name,
            (CalledMember::Itself, ImportedExport::Named(export_name)) if export_name != "default" => export_name,
            (CalledMember::Itself, _) => imported_call.symbol_name,
        };
        Some(SourceCall {
            name: called_name.into(),
            path: file_path.as_str().into(),
            line: imported_call.line,
        })
    });
    source_file.calls = source_calls.take(MAXIMUM_CALLS).collect();
}
