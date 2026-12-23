//! Finds the selected Java and Kotlin files that a package and a name can stand for.
//!
//! A read can hold only some of the selected files. A name of a selected file outside the read still gets its edge.

use std::cmp::Ordering;

use crate::repository_path::{to_file_name, to_folder};

/// Limits the files that one name with several candidates references.
pub const MAXIMUM_CANDIDATE_FILES: usize = 8;

/// Limits the Kotlin files of a file's own folder outside the read that the file references.
pub const MAXIMUM_FOLDER_FILES: usize = 200;

/// Limits the files of one folder or of one name that a lookup goes through.
const MAXIMUM_VISITED_FILES: usize = 2_000;

/// Limits the folders of one package that a lookup goes through.
const MAXIMUM_PACKAGE_FOLDERS: usize = 256;

/// Holds the selected Java and Kotlin source paths.
#[derive(Debug, Default)]
pub struct SelectedFiles<'paths> {
    /// Lists the paths by folder and then by file name.
    selected_paths: Vec<&'paths str>,
    /// Lists the paths by the file's name without its extension, then by their folders from the last name to the first.
    paths_by_stem: Vec<&'paths str>,
    /// Lists each folder once, by its names from the last to the first. The folders of a package follow each other.
    folders_by_name: Vec<&'paths str>,
}

impl<'paths> SelectedFiles<'paths> {
    /// Collects the Java and Kotlin sources among the selected paths. A Kotlin script declares nothing to import.
    pub fn new(selected_paths: impl Iterator<Item = &'paths str>) -> Self {
        // list the sources by folder and then by file name
        let mut sorted_paths: Vec<&str> = selected_paths
            .filter(|path| path.ends_with(".java") || path.ends_with(".kt"))
            .collect();
        sorted_paths.sort_unstable_by_key(|path| (to_folder(path), to_file_name(path)));

        // list the paths a second time by the name that a type of the file has
        let mut paths_by_stem = sorted_paths.clone();
        paths_by_stem.sort_unstable_by(|first_path, second_path| {
            to_stem(first_path)
                .cmp(to_stem(second_path))
                .then_with(|| compare_folders(to_folder(first_path), to_folder(second_path)))
                .then_with(|| first_path.cmp(second_path))
        });

        // list each folder once by its names from the last to the first. a package's last name is its folder's name
        let mut folders_by_name: Vec<&str> = sorted_paths.iter().map(|path| to_folder(path)).collect();
        folders_by_name.dedup();
        folders_by_name.sort_unstable_by(|first_folder, second_folder| compare_folders(first_folder, second_folder));
        Self {
            selected_paths: sorted_paths,
            paths_by_stem,
            folders_by_name,
        }
    }

    /// Counts the selected Java and Kotlin sources.
    pub fn len(&self) -> usize {
        self.selected_paths.len()
    }

    /// Says whether the selection holds no Java or Kotlin source.
    pub fn is_empty(&self) -> bool {
        self.selected_paths.is_empty()
    }

    /// Lists the files named after a type of a package: `<source root>/<package as folders>/<name>.java` or `.kt`.
    pub fn list_named_files(&self, package_name: &str, type_name: &str) -> impl Iterator<Item = &'paths str> {
        // find the first file with the type's name in a folder of the package
        let first_place = self
            .paths_by_stem
            .partition_point(|path| match to_stem(path).cmp(type_name) {
                Ordering::Equal => is_before_package(to_folder(path), package_name),
                stem_order => stem_order.is_lt(),
            });

        // read the run of files with that name in the package's folders
        list_from(&self.paths_by_stem, first_place)
            .take_while(move |path| to_stem(path) == type_name && is_package_folder(to_folder(path), package_name))
            .take(MAXIMUM_VISITED_FILES)
    }

    /// Lists the Kotlin files directly in a folder, in path order.
    pub fn list_kotlin_files(&self, source_folder: &str) -> impl Iterator<Item = &'paths str> {
        let first_place = self
            .selected_paths
            .partition_point(|path| to_folder(path) < source_folder);

        // read the run of files in the folder and keep the Kotlin files
        list_from(&self.selected_paths, first_place)
            .take_while(move |path| to_folder(path) == source_folder)
            .take(MAXIMUM_VISITED_FILES)
            .filter(|path| path.ends_with(".kt"))
    }

    /// Lists the folders that hold the files of a package.
    pub fn list_package_folders(&self, package_name: &str) -> impl Iterator<Item = &'paths str> {
        // find the first folder whose last names are the names of the package
        let first_place = self
            .folders_by_name
            .partition_point(|source_folder| is_before_package(source_folder, package_name));

        // read the run of the package's folders
        list_from(&self.folders_by_name, first_place)
            .take_while(move |source_folder| is_package_folder(source_folder, package_name))
            .take(MAXIMUM_PACKAGE_FOLDERS)
    }
}

/// Lists the paths of a sorted list from a place on.
fn list_from<'paths>(sorted_paths: &[&'paths str], first_place: usize) -> impl Iterator<Item = &'paths str> {
    sorted_paths.get(first_place..).unwrap_or_default().iter().copied()
}

/// Returns a file's name without its extension.
pub fn to_stem(path: &str) -> &str {
    let file_name = to_file_name(path);
    file_name.rsplit_once('.').map_or(file_name, |(file_stem, _)| file_stem)
}

/// Compares two folders by their names from the last to the first.
fn compare_folders(first_folder: &str, second_folder: &str) -> Ordering {
    first_folder.rsplit('/').cmp(second_folder.rsplit('/'))
}

/// Says whether a folder sorts before the folders of a package.
fn is_before_package(source_folder: &str, package_name: &str) -> bool {
    source_folder.rsplit('/').lt(package_name.rsplit('.'))
}

/// Says whether a folder's last names are the names of a package. The root package maps to no folder.
fn is_package_folder(source_folder: &str, package_name: &str) -> bool {
    let mut folder_names = source_folder.rsplit('/');
    !package_name.is_empty()
        && package_name
            .rsplit('.')
            .all(|package_part| folder_names.next() == Some(package_part))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Lists the selected paths of the tests.
    const PATHS: [&str; 7] = [
        "api/src/main/java/com/acme/orders/Order.java",
        "api/src/main/java/com/acme/orders/OrderService.java",
        "api/src/main/kotlin/com/acme/orders/Mappers.kt",
        "api/src/main/kotlin/com/acme/orders/Planner.kt",
        "core/src/main/java/com/acme/orders/Order.java",
        "core/src/main/java/com/acme/orders/audit/Order.java",
        "build.gradle.kts",
    ];

    #[test]
    fn finds_the_files_named_after_a_type_of_a_package() {
        let selected_files = SelectedFiles::new(PATHS.into_iter());
        let order_files: Vec<_> = selected_files.list_named_files("com.acme.orders", "Order").collect();
        assert_eq!(
            order_files,
            [
                "api/src/main/java/com/acme/orders/Order.java",
                "core/src/main/java/com/acme/orders/Order.java",
            ],
        );

        // find nothing for a package that no folder maps to, and count the sources alone
        assert_eq!(selected_files.list_named_files("com.other", "Order").count(), 0);
        assert_eq!(selected_files.list_named_files("", "Order").count(), 0);
        assert_eq!(selected_files.len(), 6);
    }

    #[test]
    fn lists_the_kotlin_files_of_one_folder() {
        let selected_files = SelectedFiles::new(PATHS.into_iter());
        let kotlin_files: Vec<_> = selected_files
            .list_kotlin_files("api/src/main/kotlin/com/acme/orders")
            .collect();
        assert_eq!(
            kotlin_files,
            [
                "api/src/main/kotlin/com/acme/orders/Mappers.kt",
                "api/src/main/kotlin/com/acme/orders/Planner.kt",
            ],
        );
        assert_eq!(
            selected_files
                .list_kotlin_files("api/src/main/java/com/acme/orders")
                .count(),
            0
        );
    }

    #[test]
    fn lists_the_folders_of_a_package() {
        let selected_files = SelectedFiles::new(PATHS.into_iter());
        let package_folders: Vec<_> = selected_files.list_package_folders("com.acme.orders").collect();
        assert_eq!(
            package_folders,
            [
                "api/src/main/java/com/acme/orders",
                "core/src/main/java/com/acme/orders",
                "api/src/main/kotlin/com/acme/orders",
            ],
        );
        assert_eq!(selected_files.list_package_folders("com.acme.billing").count(), 0);
    }
}
