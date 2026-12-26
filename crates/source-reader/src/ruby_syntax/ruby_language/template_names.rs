//! Finds the file of a template by the name that Rails, Sinatra and Roda give it, such as `rentals/index`.

use std::collections::BTreeSet;

use super::constant_keys::MODULE_SEPARATOR;
use super::paths_by_name::{PathMatch, PathsByName, to_name_key};
use super::{CONTROLLER_END, RubyLanguage};
use crate::import_resolver::ruby_projects::APP_FOLDER;
use crate::name_table::FactId;
use crate::ruby_syntax::relation_names::{to_plural, to_snake_case};
use crate::ruby_syntax::template_paths::{is_template_path, to_template_name};
use crate::type_ref::TypeRef;
use crate::untyped_languages::facts::Expression;
use crate::untyped_languages::link_index::{LinkIndex, LinkedFile};
use crate::untyped_languages::name_roles::ClassRoles;
use crate::untyped_languages::used_operations::UsedOperation;
use crate::untyped_languages::value_typing::FileTyping;

/// Names the folder of the templates that every controller of a Rails app can render.
const SHARED_FOLDER: &str = "application";

/// Starts the file name of a partial, which is a part of a page.
const PARTIAL_START: &str = "_";

/// Lists the calls that render a template by its name.
const RENDER_CALLS: [&str; 9] = [
    "erb",
    "extends",
    "haml",
    "partial",
    "partial!",
    "render",
    "render_to_string",
    "slim",
    "view",
];

/// Limits the pages of one folder that an inherited method can render.
const MAXIMUM_FOLDER_PAGES: usize = 1024;

/// Names the option by which any call can name a part of a page, as `turbo_stream.append` and `json.array!` do.
pub(super) const PARTIAL_OPTION: &str = "partial";

/// Says what a written name leads to.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(super) enum TemplateKind {
    /// Marks a page.
    Page,
    /// Marks a part of a page, whose file name starts with an underscore.
    Partial,
}

/// Finds the templates of the selection by their names.
#[derive(Clone, Debug, Default)]
pub(super) struct TemplateNames {
    /// Holds the path of each template by the key of its name.
    template_paths: PathsByName,
    /// Holds the path of each page by the key of the folder in its name.
    folder_pages: PathsByName,
    /// Lists the names of the calls that render a template.
    render_calls: Vec<FactId>,
    /// Holds the name of the option by which any call can render a part of a page.
    partial_option: Option<FactId>,
}

/// Returns the names under which Rails looks for the partial of a model's row: `rentals/rental` for `Rental`, and first
/// `admin/rentals/rental` if a controller of the namespace `admin` renders it.
pub(super) fn list_row_partials(class_name: &str, search_folders: &[String]) -> Vec<String> {
    let mut class_folders: Vec<String> = class_name.split(MODULE_SEPARATOR).map(to_snake_case).collect();
    let row_name = class_folders.pop().unwrap_or_default();
    let partial_end = format!("{}/{row_name}", to_plural(&row_name));

    // put the folders of the controller's namespace in front up to the first one that the class has too
    let controller_folder = search_folders.first().map_or("", String::as_str);
    let (name_space, _) = controller_folder.rsplit_once('/').unwrap_or_default();

    // keep the folders in front of the first shared one
    let outer_folders: Vec<&str> = (0..)
        .zip(name_space.split('/').filter(|folder_name| !folder_name.is_empty()))
        .take_while(|(folder_index, folder_name)| {
            class_folders.get(*folder_index).map(String::as_str) != Some(*folder_name)
        })
        .map(|(_, folder_name)| folder_name)
        .collect();

    // name the partial with these folders and with the ones of the class alone
    let class_folders: Vec<&str> = class_folders.iter().map(String::as_str).collect();
    let to_partial_name = |outer_folders: &[&str]| {
        [outer_folders, class_folders.as_slice(), &[partial_end.as_str()]]
            .concat()
            .join("/")
    };

    // put the longer name first
    let mut partial_names = vec![to_partial_name(&outer_folders), to_partial_name(&[])];
    partial_names.dedup();
    partial_names
}

impl TemplateNames {
    /// Adds the templates among the selected paths and finds the names of the calls that render one.
    pub(super) fn add_template_paths(&mut self, link_index: &LinkIndex<'_>) {
        let call_names = RENDER_CALLS.iter();
        self.render_calls = call_names
            .filter_map(|call_name| link_index.name_table.find(call_name))
            .collect();
        self.partial_option = link_index.name_table.find(PARTIAL_OPTION);

        // keep each template by its name
        for (path_index, file_path) in (0..).zip(link_index.list_selected_paths()) {
            // leave out a file that is no template
            if is_template_path(file_path) {
                let project_id = link_index.linked_projects.find_project(file_path);
                let template_name = to_template_name(file_path);
                self.template_paths
                    .add_file(to_name_key(template_name), project_id, path_index);

                // keep a page by its folder too
                let (page_folder, page_name) = split_template_name(template_name);
                if !page_name.starts_with(PARTIAL_START) {
                    self.folder_pages
                        .add_file(to_name_key(page_folder), project_id, path_index);
                }
            }
        }

        // sort both for the search
        self.template_paths.sort_paths();
        self.folder_pages.sort_paths();
    }

    /// Lists the names of the pages in a folder, up to a limit. They are the ones of the project, or else those of a
    /// project that it requires.
    pub(super) fn list_page_names<'link>(
        &self,
        link_index: &'link LinkIndex<'_>,
        project_id: u32,
        page_folder: &str,
    ) -> BTreeSet<&'link str> {
        let folder_key = to_name_key(page_folder);
        let folder_pages = self
            .folder_pages
            .list_seen_files(link_index.linked_projects, project_id, folder_key);

        // take the last part of each page's name
        let selected_paths = link_index.list_selected_paths();
        folder_pages
            .take(MAXIMUM_FOLDER_PAGES)
            .filter_map(|path_index| selected_paths.get(path_index as usize))
            .map(|page_path| split_template_name(to_template_name(page_path)).1)
            .collect()
    }

    /// Says whether an operation can render a template.
    pub(super) fn is_render_call(&self, file_typing: &FileTyping<'_, '_>, used_operation: &UsedOperation) -> bool {
        if self.render_calls.contains(&used_operation.operation_name) {
            return true;
        }

        // look for the option of any other call
        let file_facts = file_typing.file_facts;
        let mut argument_values = file_facts.list_values(used_operation.argument_list).iter();
        self.partial_option.is_some_and(|partial_option| {
            argument_values.any(|argument_value| {
                matches!(
                    file_facts.expression(*argument_value),
                    Expression::NamedArgument { argument_name, .. } if argument_name == partial_option
                )
            })
        })
    }

    /// Lists the files of a template's name in the project of a file, or else in the projects that it requires. A page
    /// can have a file for each format.
    pub(super) fn list_template_paths<'link>(
        &self,
        link_index: &'link LinkIndex<'_>,
        project_id: u32,
        template_name: &str,
    ) -> Vec<&'link str> {
        let name_key = to_name_key(template_name);
        let found_paths = self
            .template_paths
            .find_seen_paths(link_index.linked_projects, project_id, name_key);
        let Some(PathMatch::Files(path_indexes)) = found_paths else {
            return Vec::new();
        };

        // return the paths of these files
        let selected_paths = link_index.list_selected_paths();
        path_indexes
            .iter()
            .filter_map(|path_index| selected_paths.get(*path_index as usize).copied())
            .collect()
    }

    /// Lists the files of a name as some code writes it. A name with no folder can stand for a template in each of the
    /// search folders. The first folder and the first kind with a file win.
    pub(super) fn list_written_template_paths<'link>(
        &self,
        link_index: &'link LinkIndex<'_>,
        project_id: u32,
        written_name: &str,
        template_kinds: &[TemplateKind],
        search_folders: &[String],
    ) -> Vec<&'link str> {
        let written_name = written_name.trim_start_matches('/');
        let (name_folder, own_name) = split_template_name(written_name);
        let written_folder = [name_folder.to_owned()];

        // look in the written folder or in each folder of the controller
        let folder_names = if name_folder.is_empty() {
            search_folders
        } else {
            &written_folder
        };

        // look for each kind in one folder before the next folder. every name is built in the same text
        let mut template_name = String::new();
        for folder_name in folder_names {
            for template_kind in template_kinds {
                template_name.clear();
                template_name.push_str(folder_name);
                if !folder_name.is_empty() {
                    template_name.push('/');
                }

                // put the sign of a partial before the template's own name
                if *template_kind == TemplateKind::Partial {
                    template_name.push_str(PARTIAL_START);
                }
                template_name.push_str(own_name);

                // stop at the first name with a file
                let template_paths = self.list_template_paths(link_index, project_id, &template_name);
                if !template_paths.is_empty() {
                    return template_paths;
                }
            }
        }

        // no file has any of the names
        Vec::new()
    }
}

impl RubyLanguage<'_> {
    /// Lists the folders in which a class looks for a template: its own one, the ones of its parents, the one that every
    /// controller shares and the root. A class that renders nothing by itself has only the root.
    pub(super) fn list_class_folders(&self, link_index: &LinkIndex<'_>, type_id: u32) -> Vec<String> {
        if !renders_templates(link_index, TypeRef::project(type_id)) {
            return vec![String::new()];
        }

        // name the folder of the class and the ones of its parents
        let mut search_folders = Vec::new();
        link_index.visit_type_and_ancestors(type_id, |visited_type_id, linked_type| {
            if renders_templates(link_index, TypeRef::project(visited_type_id)) {
                search_folders.push(to_template_folder(link_index.name_table.text(linked_type.name)));
            }
            None::<()>
        });

        // go on with the folder for all of them and with the root
        search_folders.extend([SHARED_FOLDER.to_owned(), String::new()]);
        search_folders
    }

    /// Lists the folders in which a template looks for another one: its own one, and the ones of the controller that it
    /// belongs to.
    pub(super) fn list_template_folders(&self, link_index: &LinkIndex<'_>, linked_file: LinkedFile<'_>) -> Vec<String> {
        let (own_folder, _) = split_template_name(to_template_name(linked_file.path));
        let mut search_folders = vec![own_folder.to_owned()];

        // go on with the folders of the controller's parents
        let controller_path = format!("{APP_FOLDER}/controllers/{own_folder}_controller.rb");
        let project_paths = &self.ruby_declarations.borrow().project_paths;
        let controller_file = project_paths
            .find_file(link_index, linked_file.project_id, &controller_path)
            .and_then(|controller_path| link_index.linked_file(link_index.find_file(controller_path)?));
        let controller_id = controller_file.and_then(|controller_file| find_controller(link_index, controller_file));
        match controller_id {
            Some(controller_id) => search_folders.extend(self.list_class_folders(link_index, controller_id)),
            None => search_folders.extend([SHARED_FOLDER.to_owned(), String::new()]),
        }
        search_folders
    }
}

/// Says whether a class renders templates of its own: a controller of Rails by its name, or a mailer.
fn renders_templates(link_index: &LinkIndex<'_>, class_type: TypeRef) -> bool {
    let class_name = link_index.own_class_name(class_type);
    class_name.ends_with(CONTROLLER_END) || link_index.class_roles(class_type).has(ClassRoles::FACADE)
}

/// Finds the controller that a file declares.
fn find_controller(link_index: &LinkIndex<'_>, controller_file: LinkedFile<'_>) -> Option<u32> {
    let mut file_types = link_index.list_file_types(controller_file);
    let (controller_id, _) = file_types.find(|(_, linked_type)| {
        let type_name = link_index.name_table.text(linked_type.name);
        type_name.ends_with(CONTROLLER_END)
    })?;
    Some(controller_id)
}

/// Returns the folder with the templates of a class: `admin/rentals` for `Admin::RentalsController`, and
/// `rental_mailer` for a mailer.
fn to_template_folder(class_name: &str) -> String {
    let short_name = class_name.strip_suffix(CONTROLLER_END).unwrap_or(class_name);
    let folder_names: Vec<String> = short_name.split(MODULE_SEPARATOR).map(to_snake_case).collect();
    folder_names.join("/")
}

/// Splits the name of a template into its folder and its own name.
fn split_template_name(template_name: &str) -> (&str, &str) {
    template_name.rsplit_once('/').unwrap_or(("", template_name))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_the_partial_of_a_row_by_its_class() {
        let list_partials = |class_name, controller_folder: &str| {
            let search_folders = [controller_folder.to_owned(), String::new()];
            list_row_partials(class_name, &search_folders).join(" ")
        };
        assert_eq!(list_partials("Rental", "rentals"), "rentals/rental");
        assert_eq!(
            list_partials("Rental", "admin/shops"),
            "admin/rentals/rental rentals/rental"
        );
        assert_eq!(list_partials("Admin::Rental", "admin/shops"), "admin/rentals/rental");
        assert_eq!(
            list_partials("Billing::RentalItem", ""),
            "billing/rental_items/rental_item"
        );
        assert_eq!(
            list_partials("Billing::Invoice", "admin/shops"),
            "admin/billing/invoices/invoice billing/invoices/invoice"
        );
    }
}
