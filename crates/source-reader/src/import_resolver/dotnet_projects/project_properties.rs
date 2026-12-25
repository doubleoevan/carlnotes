//! Keeps the properties that the build files of one .NET project set, and replaces them in the texts of those files.

use std::cell::OnceCell;
use std::collections::HashMap;

use crate::import_resolver::dotnet_projects::build_files::{BuildFiles, IndexedBuildFile};
use crate::package_manifests::dotnet_build_file::is_true;
use crate::package_manifests::read_budget::{ReadBudget, TEXT_BYTES_OF_STEP};
use crate::repository_path::to_folder;

/// Limits the properties that are replaced in one text. A property can hold another one, or itself.
const MAXIMUM_REPLACED_PROPERTIES: usize = 64;

/// Limits the length of a text whose properties are replaced.
const MAXIMUM_TEXT_BYTES: usize = 1_024;

/// Holds the value that a build file gives a property.
#[derive(Clone, Copy)]
struct SetProperty<'files> {
    /// Names the property in lower case. The text of an item belongs to no property and has no name here.
    name: &'files str,
    /// Holds the value as written.
    value: &'files str,
    /// Holds the folder of the file that sets the property.
    file_folder: &'files str,
    /// Finds the value that the property had before among the earlier values.
    earlier_value_index: Option<usize>,
}

/// Holds the properties of one project.
pub(super) struct ProjectProperties<'files> {
    /// Holds every build file of the snapshot.
    build_files: &'files BuildFiles,
    /// Holds the path of the project file.
    project_path: &'files str,
    /// Holds the value of each property by its name in lower case.
    set_properties: HashMap<&'files str, SetProperty<'files>>,
    /// Lists the values that a later value of the same property can add to.
    earlier_values: Vec<SetProperty<'files>>,
    /// Holds the folder of the project's solution once a text asks for it.
    solution_folder: OnceCell<Option<&'files str>>,
}

impl<'files> ProjectProperties<'files> {
    /// Starts with no property set.
    pub fn new(build_files: &'files BuildFiles, project_path: &'files str) -> Self {
        Self {
            build_files,
            project_path,
            set_properties: HashMap::new(),
            earlier_values: Vec::new(),
            solution_folder: OnceCell::new(),
        }
    }

    /// Sets the properties of a file from one place to another. A property with a condition is mostly a default, so it
    /// counts only if nothing has set it before.
    pub fn set_properties(
        &mut self,
        indexed_file: &'files IndexedBuildFile,
        first_index: usize,
        end_index: usize,
        read_budget: &mut ReadBudget,
    ) {
        let file_folder = to_folder(&indexed_file.build_file.path);
        let file_properties = indexed_file
            .property_names
            .iter()
            .zip(&indexed_file.build_file.properties);
        for (property_name, file_property) in file_properties.take(end_index).skip(first_index) {
            // stop once the snapshot's projects have used up their work
            if !read_budget.spend_steps(1) {
                return;
            }

            // keep the value with the folder of its file
            let mut set_property = SetProperty {
                name: property_name,
                value: &file_property.value,
                file_folder,
                earlier_value_index: None,
            };
            if file_property.condition.is_some() {
                self.set_properties.entry(property_name).or_insert(set_property);
                continue;
            }

            // keep the earlier value too if the new value can add to it
            let earlier_value = self.set_properties.get(property_name.as_str());
            if let Some(earlier_value) = earlier_value.filter(|_| file_property.value.contains("$(")) {
                set_property.earlier_value_index = Some(self.earlier_values.len());
                self.earlier_values.push(*earlier_value);
            }
            self.set_properties.insert(property_name, set_property);
        }
    }

    /// Says whether a property turns a feature of the project on.
    pub fn is_property_on(&self, property_name: &str) -> bool {
        let set_property = self.set_properties.get(property_name);
        set_property.is_some_and(|set_property| {
            is_true(set_property.value) || set_property.value.eq_ignore_ascii_case("enable")
        })
    }

    /// Replaces the properties of a text with their values. Returns nothing if a property has no plain value. A path
    /// that starts at the repository's root starts with a slash.
    pub fn replace_properties(
        &self,
        written_text: &str,
        file_folder: &str,
        read_budget: &mut ReadBudget,
    ) -> Option<String> {
        if !read_budget.spend_text(written_text.len()) {
            return None;
        }

        // count the replaced properties of a text with no plain value too
        let mut replaced_text = ReplacedText {
            text: String::new(),
            replaced_count: 0,
        };
        let item_text = SetProperty {
            name: "",
            value: written_text,
            file_folder,
            earlier_value_index: None,
        };
        let is_fully_replaced = self.add_replaced(item_text, &mut replaced_text).is_some();
        read_budget.spend_steps(replaced_text.replaced_count + replaced_text.text.len() / TEXT_BYTES_OF_STEP);
        is_fully_replaced.then_some(replaced_text.text)
    }

    /// Adds a value with its properties replaced.
    fn add_replaced(&self, written_value: SetProperty<'_>, replaced_text: &mut ReplacedText) -> Option<()> {
        let mut unread_text = written_value.value;
        while let Some((text_before, text_after)) = unread_text.split_once("$(") {
            // read the name of the property. no property has the text of a function call as its name
            let (property_name, text_after) = text_after.split_once(')')?;
            replaced_text.add_text(text_before)?;
            replaced_text.replaced_count += 1;
            if replaced_text.replaced_count > MAXIMUM_REPLACED_PROPERTIES {
                return None;
            }

            // add the value and go on after the property
            self.add_property(&property_name.to_lowercase(), written_value, replaced_text)?;
            unread_text = text_after;
        }
        replaced_text.add_text(unread_text)
    }

    /// Adds the value of a property that a written value names.
    fn add_property(
        &self,
        property_name: &str,
        written_value: SetProperty<'_>,
        replaced_text: &mut ReplacedText,
    ) -> Option<()> {
        match property_name {
            "msbuildthisfiledirectory" => replaced_text.add_text(&format!("/{}/", written_value.file_folder)),
            "msbuildprojectdirectory" => replaced_text.add_text(&format!("/{}", to_folder(self.project_path))),
            "solutiondir" => {
                // the build files are searched once for each project
                let find_folder = || self.build_files.find_solution_folder(self.project_path);
                let solution_folder = (*self.solution_folder.get_or_init(find_folder))?;
                replaced_text.add_text(&format!("/{solution_folder}/"))
            }
            // any other property has the value that the build files set
            _ => match self.find_value(property_name, written_value) {
                Some(set_property) if !set_property.value.contains("$([") => {
                    self.add_replaced(*set_property, replaced_text)
                }
                // a build often finds the root of the repository with a function or takes it from a package
                _ if property_name == "reporoot" => replaced_text.add_text("/"),
                _ => None,
            },
        }
    }

    /// Finds the value of a property. A value that names its own property adds to the property's earlier value.
    fn find_value(&self, property_name: &str, written_value: SetProperty<'_>) -> Option<&SetProperty<'files>> {
        if property_name == written_value.name {
            return self.earlier_values.get(written_value.earlier_value_index?);
        }
        self.set_properties.get(property_name)
    }
}

/// Holds a text while its properties are replaced.
struct ReplacedText {
    /// Holds the text so far.
    text: String,
    /// Counts the properties that were replaced.
    replaced_count: usize,
}

impl ReplacedText {
    /// Adds text up to the limit.
    fn add_text(&mut self, written_text: &str) -> Option<()> {
        self.text.push_str(written_text);
        (self.text.len() <= MAXIMUM_TEXT_BYTES).then_some(())
    }
}
