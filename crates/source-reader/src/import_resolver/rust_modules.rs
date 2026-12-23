//! Finds the module that a Rust file is, its crate root and the files of the modules around it.
//! Reads paths and manifests only, never another file's text.

use crate::import_resolver::ImportResolver;
use crate::import_resolver::cargo_packages::{CargoPackage, CrateRoot};
use crate::repository_path::{join_path, to_file_name, to_folder, to_folder_chain};

/// Holds a module: the file with its items and the folder with the files of its child modules.
#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub struct RustModule {
    /// Holds the file that declares the module's items. A folder with several crate roots has no one file.
    pub file_path: Option<String>,
    /// Holds the folder that `mod name;` in this module looks in.
    pub folder: String,
}

impl RustModule {
    /// Returns the folder that the child module of a name looks in for its own child modules.
    pub fn to_child_folder(&self, module_name: &str) -> String {
        // `mod r#type;` keeps its items in `type.rs`
        let file_name = module_name.strip_prefix("r#").unwrap_or(module_name);
        if self.folder.is_empty() {
            return file_name.to_owned();
        }
        format!("{}/{file_name}", self.folder)
    }
}

/// Holds where the paths of one Rust file start.
pub struct RustFile<'packages> {
    /// Holds the package that owns the file.
    pub package: Option<&'packages CargoPackage>,
    /// Holds the module that `crate` stands for.
    pub crate_root: Option<RustModule>,
    /// Holds the file's own module.
    pub module: RustModule,
    /// Marks a file that the package's library compiles. Any other file reaches the library by its name.
    pub is_library_file: bool,
}

impl RustFile<'_> {
    /// Says whether a `use` path starts at the crate root, as it does before the 2018 edition.
    pub fn is_2015_edition(&self) -> bool {
        self.package.is_some_and(|package| package.is_2015_edition)
    }
}

impl ImportResolver {
    /// Finds a Rust file's package, crate root and own module.
    pub fn rust_file(&self, file_path: &str) -> RustFile<'_> {
        let package = self.cargo_packages.package_of_file(file_path);
        let file_name = to_file_name(file_path);
        let is_root = match package {
            Some(package) => package.is_root(file_path),
            None => matches!(file_name, "lib.rs" | "main.rs"),
        };

        // a crate root and a `mod.rs` look for their modules beside themselves. any other file looks one folder down
        let module_folder = if is_root || file_name == "mod.rs" {
            to_folder(file_path).to_owned()
        } else {
            file_path.strip_suffix(".rs").unwrap_or(file_path).to_owned()
        };

        // take the crate root from the package, or find it by its file name if no package holds the file
        let crate_root = match package {
            Some(package) => self
                .cargo_packages
                .crate_root_of(package, file_path)
                .map(to_root_module),
            None if is_root => Some(to_root_module(CrateRoot::File(file_path))),
            None => self.find_root_by_name(file_path),
        };

        // the library compiles a file whose crate root is the library's root
        let library_root = package.and_then(|package| package.library_root.as_deref());
        let is_library_file = crate_root
            .as_ref()
            .is_some_and(|crate_root| crate_root.file_path.as_deref() == library_root && library_root.is_some());
        RustFile {
            package,
            crate_root,
            module: RustModule {
                file_path: Some(file_path.to_owned()),
                folder: module_folder,
            },
            is_library_file,
        }
    }

    /// Finds the child module that `mod name;` declares in a module.
    pub fn rust_child_module(&self, module: &RustModule, module_name: &str) -> Option<RustModule> {
        let module_folder = module.to_child_folder(module_name);
        let module_file = self.find_rust_module_file(&module_folder)?;
        Some(RustModule {
            file_path: Some(module_file),
            folder: module_folder,
        })
    }

    /// Finds the module that `super` stands for in a file's own module. A crate root has none.
    pub fn rust_parent_module(&self, rust_file: &RustFile<'_>, module: &RustModule) -> Option<RustModule> {
        if rust_file.crate_root.as_ref() == Some(module) || module.folder.is_empty() {
            return None;
        }

        // the parent holds this module's file among its child modules
        let parent_folder = to_folder(&module.folder).to_owned();
        if let Some(crate_root) = rust_file
            .crate_root
            .as_ref()
            .filter(|root| root.folder == parent_folder)
        {
            return Some(crate_root.clone());
        }

        // any other parent is the module file one folder up
        let parent_file = self.find_rust_module_file(&parent_folder);
        Some(RustModule {
            file_path: parent_file,
            folder: parent_folder,
        })
    }

    /// Finds the file of the module that keeps its child modules in a folder: `name.rs` or `name/mod.rs`.
    fn find_rust_module_file(&self, module_folder: &str) -> Option<String> {
        [format!("{module_folder}.rs"), format!("{module_folder}/mod.rs")]
            .into_iter()
            .find(|path| self.selected_paths.contains(path))
    }

    /// Says whether the selection holds a path.
    pub fn is_selected(&self, path: &str) -> bool {
        self.selected_paths.contains(path)
    }

    /// Finds the crate root of a file that no manifest owns: the nearest `lib.rs`, else the nearest `main.rs`.
    fn find_root_by_name(&self, file_path: &str) -> Option<RustModule> {
        to_folder_chain(to_folder(file_path)).find_map(|folder| {
            // look for a root file directly in the folder
            let root_path = ["lib.rs", "main.rs"]
                .into_iter()
                .filter_map(|root_name| join_path(folder, root_name))
                .find(|root_path| self.selected_paths.contains(root_path))?;
            Some(RustModule {
                file_path: Some(root_path),
                folder: folder.to_owned(),
            })
        })
    }
}

/// Returns the module that a crate root stands for.
pub fn to_root_module(crate_root: CrateRoot<'_>) -> RustModule {
    match crate_root {
        CrateRoot::File(root_path) => RustModule {
            file_path: Some(root_path.to_owned()),
            folder: to_folder(root_path).to_owned(),
        },
        CrateRoot::Folder(folder) => RustModule {
            file_path: None,
            folder: folder.to_owned(),
        },
    }
}
