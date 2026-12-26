//! Tells a Ruby template by its path, and names it as the code that renders it does.

use crate::repository_path::to_file_name;

/// Ends the path of a template that builds JSON.
pub const JSON_TEMPLATE_ENDING: &str = ".jbuilder";

/// Ends the path of a RABL template, which shows the members of a row.
pub const ROW_TEMPLATE_ENDING: &str = ".rabl";

/// Lists the endings of the files that write a page, a document or a response.
const TEMPLATE_ENDINGS: [&str; 9] = [
    ".erb",
    ".haml",
    ".slim",
    JSON_TEMPLATE_ENDING,
    ROW_TEMPLATE_ENDING,
    ".arb",
    ".builder",
    ".prawn",
    ".axlsx",
];

/// Lists the folders whose templates have a name of the path below them.
const TEMPLATE_FOLDERS: [&str; 2] = ["views/", "templates/"];

/// Says whether a path is one of a template.
pub fn is_template_path(file_path: &str) -> bool {
    TEMPLATE_ENDINGS
        .iter()
        .any(|template_ending| file_path.ends_with(template_ending))
}

/// Returns the name of a template: `rentals/index` for `app/views/rentals/index.html.erb`. A path below no folder of
/// templates keeps its folders, as the one of a view component does.
pub fn to_template_name(template_path: &str) -> &str {
    let is_folder_start = |start_index: usize| start_index == 0 || template_path.as_bytes()[start_index - 1] == b'/';
    let name_starts = TEMPLATE_FOLDERS.iter().filter_map(|template_folder| {
        let mut folder_starts = template_path.match_indices(template_folder);
        let (folder_start, _) = folder_starts.find(|(start_index, _)| is_folder_start(*start_index))?;
        Some(folder_start + template_folder.len())
    });
    let template_name = &template_path[name_starts.min().unwrap_or(0)..];

    // cut the format and the ending of the file
    let file_name = to_file_name(template_name);
    let ending_length = file_name.find('.').map_or(0, |name_end| file_name.len() - name_end);
    &template_name[..template_name.len() - ending_length]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_a_template_by_the_path_below_its_folder() {
        for (template_path, template_name) in [
            ("app/views/rentals/index.html.erb", "rentals/index"),
            (
                "engines/fleet/app/views/fleet/bikes/_bike.html+phone.erb",
                "fleet/bikes/_bike",
            ),
            ("app/templates/bikes/index.html.erb", "bikes/index"),
            ("views/songs.erb", "songs"),
            ("app/overviews/rentals/index.erb", "app/overviews/rentals/index"),
            (
                "app/components/bike_component.html.erb",
                "app/components/bike_component",
            ),
        ] {
            assert_eq!(to_template_name(template_path), template_name);
        }
    }
}
