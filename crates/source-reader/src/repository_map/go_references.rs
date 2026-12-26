//! Finds the files that a Go file uses, once every file's declarations are known.
//!
//! A Go import names a folder. The files of one folder use each other's names with no import at all.
//! The edge to a file comes from the names that the file declares.

use std::collections::{BTreeSet, HashMap};

use crate::file_reading::FileReading;
use crate::go_syntax::go_imports::{GoImportName, to_assumed_package_name};
use crate::import_resolver::go_modules::is_go_test_path;
use crate::read_result::SourceCall;
use crate::repository_map::file_imports::MAXIMUM_CALLS;
use crate::repository_map::go_file_names::{GoFileNames, GoFolderImport};
use crate::repository_path::to_folder;
use crate::shared_text::{SharedText, TextPool};

/// Adds each Go file's references and calls to the other files of the repository. The readings are in path order.
pub fn add_go_references(file_readings: &mut [Box<FileReading>]) {
    let file_links: Vec<_> = {
        let go_packages = GoPackages::read(file_readings);

        // a file in another language has no names to link
        file_readings
            .iter()
            .map(|file_reading| {
                let file_names = file_reading.go_names.as_ref()?;
                Some(go_packages.link_file(&file_reading.source_file.path, file_names))
            })
            .collect()
    };

    // write the edges once the packages are gone. the packages borrow the readings
    let mut text_pool = TextPool::default();
    for (file_reading, file_link) in file_readings.iter_mut().zip(file_links) {
        // drop the names that the edges replace. the link of the Java and Kotlin files needs the memory
        file_reading.go_names = None;
        if let Some((references, calls)) = file_link {
            let source_file = &mut file_reading.source_file;
            source_file.references = references;
            source_file.calls = calls;

            // the edges repeat the same paths
            source_file.share_texts(&mut text_pool);
        }
    }
}

/// Holds the files that declare each name of a package. Two files can declare one name for two platforms.
type DeclaringFilesByName<'readings> = HashMap<&'readings str, Vec<&'readings str>>;

/// Holds what each package of the read files declares.
struct GoPackages<'readings> {
    /// Holds each folder of Go files.
    folders: HashMap<&'readings str, GoFolder<'readings>>,
}

/// Holds the packages of one folder. Tests can be a package of their own beside the package under test.
#[derive(Default)]
struct GoFolder<'readings> {
    /// Names the package that the folder gives its importers. A folder with tests alone gives no package.
    package_name: Option<&'readings str>,
    /// Holds what each package declares, by the package's name.
    declarations: HashMap<&'readings str, DeclaringFilesByName<'readings>>,
}

impl<'readings> GoPackages<'readings> {
    /// Indexes the declarations of every Go file.
    fn read(file_readings: &'readings [Box<FileReading>]) -> Self {
        let mut go_folders: HashMap<&str, GoFolder<'_>> = HashMap::new();
        for file_reading in file_readings {
            let Some(file_names) = &file_reading.go_names else {
                continue;
            };
            let file_path = file_reading.source_file.path.as_str();

            // find the file's package and folder. a folder can hold more than one package
            let package_name = file_names.package_name.as_str();
            let go_folder = go_folders.entry(to_folder(file_path)).or_default();

            // a library's folder can hold a generator. the generator is a `main` package of its own
            if !is_go_test_path(file_path) && matches!(go_folder.package_name, None | Some("main")) {
                go_folder.package_name = Some(package_name);
            }

            // index the names declared at the package's level. a method is reached through its type
            let declaring_files_by_name = go_folder.declarations.entry(package_name).or_default();
            for source_symbol in &file_reading.source_file.symbols.unpacked_rows {
                if source_symbol.container.is_none() {
                    let declaring_files = declaring_files_by_name.entry(&source_symbol.name).or_default();
                    declaring_files.push(file_path);
                }
            }
        }

        // hold the packages by folder. an import names a folder
        Self { folders: go_folders }
    }

    /// Lists the files that one file uses and the file's calls into those files.
    fn link_file(&self, file_path: &str, file_names: &GoFileNames) -> (Vec<SharedText>, Vec<SourceCall>) {
        let imports_by_name: HashMap<&str, &GoFolderImport> = file_names
            .folder_imports
            .iter()
            .filter_map(|folder_import| Some((self.to_local_name(folder_import)?, folder_import)))
            .collect();

        // collect the files that declare each used name
        let mut references = BTreeSet::new();
        for (qualifier, names) in &file_names.names_by_qualifier {
            if let Some(folder_import) = imports_by_name.get(&**qualifier) {
                let declaring_files = names
                    .iter()
                    .flat_map(|name| self.list_imported_files(folder_import, name));
                references.extend(declaring_files);

            // find a bare name in the file's own package
            } else if qualifier.is_empty() {
                let declaring_files = names
                    .iter()
                    .flat_map(|name| self.list_package_files(file_path, file_names, name));
                references.extend(declaring_files);
            } else {
                // the name before the dot is a value that another file of the package declares
                references.extend(self.list_package_files(file_path, file_names, qualifier));
            }
        }

        // add the first file of an imported folder if no reference is in the folder. every import needs an edge
        for GoFolderImport { package_folder, .. } in &file_names.folder_imports {
            let is_linked = references
                .iter()
                .any(|reference_path| to_folder(reference_path) == package_folder.path);
            if !is_linked {
                references.insert(package_folder.first_file_path.as_str());
            }
        }

        // link each call to the first file that declares its name
        let source_calls = file_names.calls.iter().filter_map(|call| {
            let called_path = match imports_by_name.get(&*call.qualifier) {
                Some(folder_import) => self.list_imported_files(folder_import, &call.name).first().copied(),
                None if call.qualifier.is_empty() => self
                    .list_package_files(file_path, file_names, &call.name)
                    .first()
                    .copied(),
                None => None,
            };
            Some(SourceCall {
                name: call.name.clone(),
                path: called_path?.into(),
                line: call.line,
            })
        });
        let source_calls = source_calls.take(MAXIMUM_CALLS).collect();

        // remove the file from its own references
        references.remove(file_path);
        (references.into_iter().map(SharedText::from).collect(), source_calls)
    }

    /// Returns the name that a file uses for an import, or nothing if the file uses none.
    fn to_local_name<'import>(&'import self, folder_import: &'import GoFolderImport) -> Option<&'import str> {
        match &folder_import.import.name {
            GoImportName::Alias(alias) => Some(alias),
            GoImportName::Package => Some(
                self.folders
                    .get(folder_import.package_folder.path.as_str())
                    .and_then(|go_folder| go_folder.package_name)
                    .unwrap_or_else(|| to_assumed_package_name(&folder_import.import.import_path)),
            ),
            GoImportName::Dot | GoImportName::Blank => None,
        }
    }

    /// Lists the files that declare a name of an imported package, or the folder's first file for an unknown name.
    fn list_imported_files<'import>(
        &'import self,
        folder_import: &'import GoFolderImport,
        name: &str,
    ) -> Vec<&'import str> {
        let package_folder = &folder_import.package_folder;
        self.list_declaring_files(&package_folder.path, name)
            .map_or_else(|| vec![package_folder.first_file_path.as_str()], <[_]>::to_vec)
    }

    /// Lists the files of the file's own package or of a dot import that declare a name used without an import.
    fn list_package_files(&self, file_path: &str, file_names: &GoFileNames, name: &str) -> Vec<&'readings str> {
        let own_files = self
            .folders
            .get(to_folder(file_path))
            .and_then(|go_folder| go_folder.declarations.get(file_names.package_name.as_str())?.get(name));
        if let Some(own_files) = own_files {
            return own_files.clone();
        }

        // a dot import puts another package's names among the file's own
        file_names
            .folder_imports
            .iter()
            .filter(|folder_import| folder_import.import.name == GoImportName::Dot)
            .find_map(|folder_import| self.list_declaring_files(&folder_import.package_folder.path, name))
            .map_or_else(Vec::new, <[_]>::to_vec)
    }

    /// Lists the files that declare a name of the package that a folder gives its importers.
    fn list_declaring_files(&self, folder: &str, name: &str) -> Option<&[&'readings str]> {
        let go_folder = self.folders.get(folder)?;
        let declaring_files_by_name = go_folder.declarations.get(go_folder.package_name?)?;
        declaring_files_by_name.get(name).map(Vec::as_slice)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::file_reader::FileReader;
    use crate::import_resolver::{ImportResolver, is_resolver_manifest, to_selection};
    use crate::read_request::InspectionKind;
    use crate::read_result::SourceFile;

    /// Reads the files with a text and links the files. A file without a text is selected but outside the read.
    fn read_files(files: &[(&str, Option<&str>)]) -> Vec<SourceFile> {
        // select every file. a manifest without a text is empty
        let file_texts: Vec<(&str, &str)> = files
            .iter()
            .map(|(path, text)| (*path, text.unwrap_or_default()))
            .collect();
        let (paths, manifest_texts) = to_selection(&file_texts, is_resolver_manifest);
        let import_resolver = ImportResolver::new(&paths, &manifest_texts);

        // one reader serves every file
        let file_reader = FileReader::new(InspectionKind::Performance, import_resolver).unwrap();

        // read each file and then link the files
        let mut file_readings: Vec<_> = files
            .iter()
            .filter_map(|(path, text)| Some(Box::new(file_reader.read((*path).to_owned(), (*text)?).unwrap())))
            .collect();
        add_go_references(&mut file_readings);

        // return each file's map entry
        file_readings
            .into_iter()
            .map(|file_reading| file_reading.source_file)
            .collect()
    }

    /// Finds one file of a read.
    fn find_file<'files>(source_files: &'files [SourceFile], path: &str) -> &'files SourceFile {
        source_files
            .iter()
            .find(|source_file| source_file.path == path)
            .unwrap()
    }

    #[test]
    fn links_an_import_to_the_files_that_declare_its_names() {
        let source_files = read_files(&[
            (
                "go.mod",
                Some("module example.com/freight\nrequire github.com/go-chi/chi/v5 v5.1.0\n"),
            ),
            (
                "main.go",
                Some(
                    "package main\nimport (\n\t\"net/http\"\n\t\"example.com/freight/store\"\n\t\"github.com/go-chi/chi/v5\"\n\
                     \t\"example.com/freight/missing\"\n)\nfunc main() {\n\tstore.Open()\n\tvar row store.Row\n\tchi.NewRouter()\n}\n",
                ),
            ),
            ("store/cache.go", Some("package store\nfunc Cached() {}\n")),
            ("store/gen.go", Some("package main\nfunc Open() {}\n")),
            ("store/open.go", Some("package store\nfunc Open() {}\n")),
            ("store/rows.go", Some("package store\ntype Row struct{}\n")),
        ]);
        let main_file = find_file(&source_files, "main.go");
        assert_eq!(main_file.references, ["store/open.go", "store/rows.go"]);
        assert_eq!(main_file.resolved_packages, ["github.com/go-chi/chi/v5", "net/http"]);
        assert_eq!(main_file.unresolved, ["example.com/freight/missing"]);
        assert_eq!(
            main_file.calls,
            [SourceCall {
                name: "Open".into(),
                path: "store/open.go".into(),
                line: 9
            }]
        );
    }

    #[test]
    fn links_the_modules_of_a_workspace() {
        let source_files = read_files(&[
            ("go.work", Some("use (\n\t./api\n\t./shared\n)\n")),
            ("api/go.mod", Some("module example.com/api\n")),
            (
                "api/main.go",
                Some("package main\nimport db \"example.com/shared/store\"\nvar rows = db.List()\n"),
            ),
            ("shared/go.mod", Some("module example.com/shared\n")),
            ("shared/store/list.go", Some("package store\nfunc List() {}\n")),
            ("shared/store/open.go", Some("package store\nfunc Open() {}\n")),
        ]);
        let main_file = find_file(&source_files, "api/main.go");
        assert_eq!(main_file.references, ["shared/store/list.go"]);
        assert_eq!(main_file.resolved_packages, ["example.com/shared/store"]);
    }

    #[test]
    fn falls_back_to_the_first_file_of_a_package() {
        let source_files = read_files(&[
            ("go.mod", Some("module example.com/freight\n")),
            (
                "main.go",
                Some(
                    "package main\nimport (\n\t\"example.com/freight/store\"\n\t_ \"example.com/freight/units\"\n)\n\
                     var rows = store.List()\n",
                ),
            ),
            ("store/a_test.go", None),
            ("store/list.go", None),
            ("store/open.go", Some("package store\nfunc Open() {}\n")),
            ("units/units.go", Some("package units\nfunc init() {}\n")),
        ]);
        let main_file = find_file(&source_files, "main.go");
        assert_eq!(main_file.references, ["store/list.go", "units/units.go"]);
        assert_eq!(main_file.calls[0].path, "store/list.go");
    }

    #[test]
    fn links_the_files_of_one_package() {
        let source_files = read_files(&[
            ("go.mod", Some("module example.com/freight\n")),
            (
                "main.go",
                Some("package main\nfunc main() {\n\tlistRates(settings.Port)\n\thelp()\n}\nfunc help() {}\n"),
            ),
            (
                "rates.go",
                Some("package main\nfunc listRates(port int) { port := port; main.Run() }\n"),
            ),
            ("settings.go", Some("package main\nvar settings = read()\n")),
            (
                "settings_test.go",
                Some("package main_test\nvar port = settings.Port\n"),
            ),
        ]);
        assert_eq!(
            find_file(&source_files, "main.go").references,
            ["rates.go", "settings.go"]
        );
        // the tests are a package of their own. the tests see the other package's names through an import alone
        assert!(find_file(&source_files, "settings_test.go").references.is_empty());
    }

    #[test]
    fn follows_a_dot_import() {
        let source_files = read_files(&[
            ("go.mod", Some("module example.com/freight\n")),
            (
                "main.go",
                Some("package main\nimport . \"example.com/freight/units\"\nvar two = Two()\n"),
            ),
            ("units/one.go", Some("package units\nfunc One() {}\n")),
            ("units/two.go", Some("package units\nfunc Two() {}\n")),
        ]);
        let main_file = find_file(&source_files, "main.go");
        assert_eq!(main_file.calls[0].path, "units/two.go");
        assert_eq!(main_file.references, ["units/two.go"]);
    }
}
