//! Joins and splits repository paths. A repository path uses forward slashes and never leaves the repository.

/// Returns the folder of a path. The folder is empty for a file at the repository's root.
pub fn to_folder(path: &str) -> &str {
    path.rsplit_once('/').map_or("", |(folder, _)| folder)
}

/// Returns the last segment of a path.
pub fn to_file_name(path: &str) -> &str {
    path.rsplit('/').next().unwrap_or(path)
}

/// Joins a relative path to a folder, or returns nothing if the joined path leaves the repository.
pub fn join_path(folder: &str, relative_path: &str) -> Option<String> {
    let mut segments: Vec<&str> = folder.split('/').filter(|segment| !segment.is_empty()).collect();
    for segment in relative_path.split('/') {
        match segment {
            "" | "." => {}
            ".." => {
                segments.pop()?;
            }
            _ => segments.push(segment),
        }
    }
    Some(segments.join("/"))
}

/// Lists a folder and then each parent folder up to the repository's root.
pub fn to_folder_chain(folder: &str) -> impl Iterator<Item = &str> {
    std::iter::successors(Some(folder), |current_folder| {
        (!current_folder.is_empty()).then(|| to_folder(current_folder))
    })
}

/// Returns the part of a path inside a folder, or nothing if the path is outside the folder.
pub fn strip_folder<'path>(path: &'path str, folder: &str) -> Option<&'path str> {
    if folder.is_empty() || path == folder {
        return Some(if path == folder {
            ""
        } else {
            path
        });
    }

    // a folder whose name only starts the same way is another folder
    path.strip_prefix(folder)?.strip_prefix('/')
}

/// Finds the folder around the first place where a part of a path starts, such as `engines/fleet/` for the part `app/`
/// of `engines/fleet/app/models/bike.rb`.
pub fn find_outer_folder<'file_path>(file_path: &'file_path str, path_part: &str) -> Option<&'file_path str> {
    // look at the start of the path and after each folder
    let folder_ends = file_path.match_indices('/').map(|(sign_offset, _)| sign_offset + 1);
    let mut folder_starts = std::iter::once(0).chain(folder_ends);
    let part_start = folder_starts.find(|part_start| file_path[*part_start..].starts_with(path_part))?;
    Some(&file_path[..part_start])
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn joins_inside_the_repository() {
        assert_eq!(
            join_path("apps/api", "../web/./index").as_deref(),
            Some("apps/web/index")
        );
        assert_eq!(join_path("", "index").as_deref(), Some("index"));
        assert_eq!(join_path("apps", "../../outside"), None);
    }

    #[test]
    fn lists_folders_up_to_the_root() {
        assert_eq!(
            to_folder_chain("apps/api/src").collect::<Vec<_>>(),
            ["apps/api/src", "apps/api", "apps", ""]
        );
        assert_eq!(to_folder_chain("").collect::<Vec<_>>(), [""]);
    }

    #[test]
    fn strips_only_a_whole_folder() {
        assert_eq!(strip_folder("apps/api/index.ts", "apps/api"), Some("index.ts"));
        assert_eq!(strip_folder("apps/api-gateway/index.ts", "apps/api"), None);
        assert_eq!(strip_folder("index.ts", ""), Some("index.ts"));
    }

    #[test]
    fn finds_the_folder_around_a_part_of_a_path() {
        assert_eq!(
            find_outer_folder("engines/fleet/app/models/bike.rb", "app/"),
            Some("engines/fleet/")
        );
        assert_eq!(find_outer_folder("app/models/bike.rb", "app/"), Some(""));
        assert_eq!(find_outer_folder("lib/myapp/bike.rb", "app/"), None);
    }
}
