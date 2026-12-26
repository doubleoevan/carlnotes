//! Keeps what the Ruby files declare beside their types and members.

use std::collections::{HashMap, HashSet};

use super::autoload_folders::{AutoloadFolders, FolderModules, RUBY_ENDING};
use super::class_modules::ClassModules;
use super::constant_keys::{MODULE_SEPARATOR, PathKey};
use super::declared_relations::CountedRelations;
use super::free_functions::FreeFunctions;
use super::key_columns::KeyColumns;
use super::paths_by_name::PathsByName;
use super::project_paths::ProjectPaths;
use super::template_functions::TemplateFunctions;
use super::template_names::TemplateNames;
use crate::name_table::{FactId, NO_FACT};
use crate::package_manifests::read_budget::ReadBudget;
use crate::repository_path::{to_file_name, to_folder};
use crate::ruby_syntax::ruby_reader::declared_methods::CLASS_METHOD_START;
use crate::ruby_syntax::ruby_reader::page_texts::ESCAPING_SETTINGS;
use crate::ruby_syntax::ruby_reader::repeated_blocks::REPEATED_BLOCK;
use crate::ruby_syntax::ruby_reader::type_names::{EMPTY_TYPE_MARK, NAME_SPACE_MARK};
use crate::untyped_languages::declared_names::FileId;
use crate::untyped_languages::facts::{AttributeTarget, Expression, FileFacts};
use crate::untyped_languages::link_index::{LinkIndex, LinkedFile, LinkedItems};
use crate::untyped_languages::name_roles::ClosureInput;

/// Starts the name of a variable of the whole program.
const GLOBAL_VARIABLE_SIGN: char = '$';

/// Starts the name of a property.
pub(super) const PROPERTY_SIGN: char = '@';

/// Starts the name of a class variable.
const CLASS_VARIABLE_START: &str = "@@";

/// Limits the steps that the patterns of the settings take to read the folders of a repository. An app with 25,000
/// folders and 10 patterns takes half of it.
const MAXIMUM_PATTERN_STEPS: usize = 4_000_000;

/// Says what a file writes in a type that has nothing of its own there.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(super) enum TypeWithoutContent {
    /// Marks a type with an empty body.
    Empty,
    /// Marks a type that the file opens only for the types in it.
    NameSpace,
}

/// Holds what the Ruby files declare beside their types and members.
#[derive(Clone, Debug, Default)]
pub(super) struct RubyDeclarations {
    /// Holds the folders that constants load from.
    pub(super) autoload_folders: AutoloadFolders,
    /// Finds the files and the folders whose paths name a constant.
    pub(super) constant_paths: PathsByName,
    /// Holds the key of the constant that the path of each file names.
    pub(super) constant_keys_by_file: HashMap<FileId, u64>,
    /// Marks the modules that a project names only before another constant, as `class Billing::Report` does.
    pub(super) known_modules: HashSet<(u32, FactId)>,
    /// Holds the constant that each second name stands for, such as `Invoice` for `Bill = Invoice`, with the types
    /// around the code.
    pub(super) renamed_constants: HashMap<u32, (FactId, FactId)>,
    /// Finds the function that returns the object of a constant.
    pub(super) object_functions: HashMap<u32, u32>,
    /// Finds the full name of a class method by the name that a call writes.
    pub(super) class_method_names: HashMap<FactId, FactId>,
    /// Finds the name of an instance variable by the name of the method that reads it.
    instance_variable_names: HashMap<FactId, FactId>,
    /// Finds the name of a class variable by the name of the method that reads it.
    class_variable_names: HashMap<FactId, FactId>,
    /// Holds the modules that give a class or a module its class methods.
    pub(super) class_modules: ClassModules,
    /// Holds the relations whose rows a column of their owner counts.
    pub(super) counted_relations: CountedRelations,
    /// Holds the columns that relations name as their keys.
    pub(super) key_columns: KeyColumns,
    /// Holds the methods that stand outside every type.
    pub(super) free_functions: FreeFunctions,
    /// Holds the functions that every template can call.
    pub(super) template_functions: TemplateFunctions,
    /// Finds the templates by their names.
    pub(super) template_names: TemplateNames,
    /// Finds the selected files by their paths below their projects.
    pub(super) project_paths: ProjectPaths,
    /// Marks the methods that run the block that they get once for each element of a list.
    pub(super) repeating_functions: HashSet<u32>,
    /// Holds the types that their files declare with nothing of their own.
    pub(super) types_without_content: HashMap<u32, TypeWithoutContent>,

    /// Marks the projects whose templates escape what they print because the code of the app says so.
    pub(super) escaping_projects: HashSet<u32>,

    /// Says whether the read holds every selected Ruby file.
    pub(super) has_every_file: bool,

    /// Holds the key of each part of each declared constant and of each path. Most constants of a file belong to a gem or
    /// to Ruby, and no key of theirs is here.
    known_constant_parts: HashSet<u64>,
    /// Lists the files that declare no constant, in order.
    files_without_constants: Vec<FileId>,
    /// Holds the name of each class method and of each property until every file is added.
    member_names: HashSet<FactId>,
}

impl RubyDeclarations {
    /// Says whether some constant or path of the read has a part of the name.
    pub(super) fn is_known_constant_part(&self, constant_part: &str) -> bool {
        self.known_constant_parts
            .contains(&PathKey::new(constant_part).to_key())
    }

    /// Adds the constants and the members of a file.
    pub(super) fn add_file(
        &mut self,
        link_index: &mut LinkIndex<'_>,
        linked_file: LinkedFile<'_>,
        file_facts: &FileFacts,
    ) {
        self.add_types(link_index, linked_file, file_facts);
        self.add_types_without_content(link_index, linked_file, file_facts);
        self.add_constants(link_index, linked_file, file_facts);
        self.class_modules.add_file(link_index, linked_file, file_facts);
        self.counted_relations.add_file(link_index, linked_file, file_facts);
        self.key_columns.add_file(link_index, file_facts);

        // add what the calls outside a type and the templates reach
        self.free_functions.add_file(link_index, linked_file, file_facts);
        self.template_functions.add_file(link_index, linked_file, file_facts);
        self.add_repeating_functions(link_index, linked_file, file_facts);

        // mark the project of an app that turns the escape of its templates on
        let mut declaring_calls = file_facts.declaring_calls.iter();
        if declaring_calls.any(|declaring_call| is_escaping_setting(link_index, file_facts, *declaring_call)) {
            self.escaping_projects.insert(linked_file.project_id);
        }

        // keep the names that a call writes in another form
        let member_names = file_facts
            .functions
            .iter()
            .map(|function_fact| function_fact.name)
            .chain(file_facts.properties.iter().map(|property_fact| property_fact.name));

        // pick the ones with a sign in front
        self.member_names.extend(member_names.filter(|member_name| {
            let member_text = link_index.name_table.text(*member_name);
            member_text.starts_with(CLASS_METHOD_START) || member_text.starts_with(PROPERTY_SIGN)
        }));
    }

    /// Adds the names of a file's types, and the modules that the file names only in front of them.
    fn add_types(&mut self, link_index: &mut LinkIndex<'_>, linked_file: LinkedFile<'_>, file_facts: &FileFacts) {
        let mut has_constant = false;
        let file_types: HashSet<FactId> = file_facts.types.iter().map(|type_fact| type_fact.name).collect();
        for type_fact in &file_facts.types {
            has_constant = true;
            let type_name = link_index.name_table.text(type_fact.name).to_owned();
            self.add_full_constant_name(link_index, linked_file, &file_types, &type_name);
        }

        // add the constants that the file gives a type of another file, such as `Fleet::Config = Settings.new`
        for constant_fact in &file_facts.constants {
            let constant_name = link_index.name_table.text(constant_fact.name);
            if constant_name.contains(MODULE_SEPARATOR) {
                let constant_name = constant_name.to_owned();
                self.add_full_constant_name(link_index, linked_file, &file_types, &constant_name);
            }
        }

        // remember a file whose path can still name a constant that the read doesn't see
        let mut constant_names = file_facts
            .constants
            .iter()
            .map(|constant_fact| link_index.name_table.text(constant_fact.name));

        // look among the constants of the file too
        has_constant |= constant_names.any(|constant_name| !constant_name.starts_with(GLOBAL_VARIABLE_SIGN));
        if !has_constant {
            self.files_without_constants.push(linked_file.file_id);
        }
    }

    /// Adds the parts of a constant's full name, and the modules before it that the file only names.
    fn add_full_constant_name(
        &mut self,
        link_index: &mut LinkIndex<'_>,
        linked_file: LinkedFile<'_>,
        file_types: &HashSet<FactId>,
        full_name: &str,
    ) {
        self.add_known_constant_part(full_name.rsplit(MODULE_SEPARATOR).next().unwrap_or_default());

        // go up through the modules until the file declares one itself
        let mut module_name = full_name;
        while let Some((outer_name, _)) = module_name.rsplit_once(MODULE_SEPARATOR) {
            let module_id = link_index.name_table.intern(outer_name);
            if file_types.contains(&module_id) {
                break;
            }

            // keep the module and the last part of its name
            self.known_modules.insert((linked_file.project_id, module_id));
            self.add_known_constant_part(outer_name.rsplit(MODULE_SEPARATOR).next().unwrap_or_default());
            module_name = outer_name;
        }
    }

    /// Adds the types of a file that have nothing of their own in it. A file can open a type more than once, and then
    /// the types in it count.
    fn add_types_without_content(
        &mut self,
        link_index: &LinkIndex<'_>,
        linked_file: LinkedFile<'_>,
        file_facts: &FileFacts,
    ) {
        let empty_mark = link_index.name_table.find(EMPTY_TYPE_MARK);
        let name_space_mark = link_index.name_table.find(NAME_SPACE_MARK);
        for attribute_fact in &file_facts.attributes {
            let AttributeTarget::Type(type_index) = attribute_fact.target else {
                continue;
            };

            // let a name space win if the file opens the type twice
            let type_entry = self.types_without_content.entry(linked_file.first_type_id + type_index);
            if Some(attribute_fact.class_name) == name_space_mark {
                type_entry.insert_entry(TypeWithoutContent::NameSpace);
            } else if Some(attribute_fact.class_name) == empty_mark {
                type_entry.or_insert(TypeWithoutContent::Empty);
            }
        }
    }

    /// Adds the constants of a file that hold a value.
    fn add_constants(&mut self, link_index: &LinkIndex<'_>, linked_file: LinkedFile<'_>, file_facts: &FileFacts) {
        let mut object_constants = HashMap::new();
        let constant_indexes = LinkedItems::order_constants(file_facts);
        for (constant_id, constant_index) in (linked_file.first_constant_id..).zip(constant_indexes) {
            let constant_fact = file_facts.constants[constant_index as usize];
            // know the last part of the name
            let constant_name = link_index.name_table.text(constant_fact.name);
            self.add_known_constant_part(constant_name.rsplit(MODULE_SEPARATOR).next().unwrap_or_default());
            match file_facts.expression(constant_fact.value) {
                Expression::ConstantName {
                    constant_name,
                    namespace_name,
                } => {
                    self.renamed_constants
                        .insert(constant_id, (constant_name, namespace_name));
                }

                // remember a constant that holds an object
                Expression::Call { .. } | Expression::New { .. } | Expression::Choice(_) => {
                    object_constants.insert((constant_fact.owner, constant_fact.name), constant_id);
                }
                _ => {}
            }
        }

        // find the function that returns the object of each constant
        if object_constants.is_empty() {
            return;
        }

        // go through the functions in the order of their ids
        for (function_id, function_index) in link_index.list_function_ids(linked_file, file_facts) {
            let function_fact = &file_facts.functions[function_index as usize];
            if let Some(constant_id) = object_constants.get(&(function_fact.owner, function_fact.name)) {
                self.object_functions.insert(*constant_id, function_id);
            }
        }
    }

    /// Adds the methods of a file that run their block in a loop.
    fn add_repeating_functions(
        &mut self,
        link_index: &LinkIndex<'_>,
        linked_file: LinkedFile<'_>,
        file_facts: &FileFacts,
    ) {
        let Some(attribute_name) = link_index.name_table.find(REPEATED_BLOCK) else {
            return;
        };

        // look for a call around the `yield` that repeats its block
        let is_loop_name = |name_value: &FactId| match file_facts.expression(*name_value) {
            Expression::Text(method_name) => {
                let closure_input = link_index.find_method_roles(method_name).closure_input;
                matches!(
                    closure_input,
                    ClosureInput::EachElement | ClosureInput::ResultAndElement
                )
            }
            _ => false,
        };

        // mark each method with such a call
        let mut repeating_indexes = HashSet::new();
        let repeating_marks = file_facts.attributes.iter().filter(|attribute_fact| {
            let mut loop_names = file_facts.list_values(attribute_fact.argument_list).iter();
            attribute_fact.class_name == attribute_name && loop_names.any(is_loop_name)
        });

        // read the methods that have the marks
        for repeating_mark in repeating_marks {
            if let AttributeTarget::Function(function_index) = repeating_mark.target {
                repeating_indexes.insert(function_index);
            }
        }

        // stop if the file has none, as most files do
        if repeating_indexes.is_empty() {
            return;
        }

        // keep the ids of the methods
        for (function_id, function_index) in link_index.list_function_ids(linked_file, file_facts) {
            if repeating_indexes.contains(&function_index) {
                self.repeating_functions.insert(function_id);
            }
        }
    }

    /// Adds the key of one part of a constant.
    fn add_known_constant_part(&mut self, constant_part: &str) {
        self.known_constant_parts.insert(PathKey::new(constant_part).to_key());
    }

    /// Adds the selected paths once every file is added, and finds what the kept names and paths stand for.
    pub(super) fn resolve_names(&mut self, link_index: &LinkIndex<'_>) {
        self.add_constant_paths(link_index);
        self.template_names.add_template_paths(link_index);
        self.project_paths.add_project_paths(link_index);
        self.free_functions
            .resolve_required_paths(link_index, &self.project_paths);

        // find the name that a call writes for each class method and for each property
        for member_name in std::mem::take(&mut self.member_names) {
            let member_text = link_index.name_table.text(member_name);
            let class_method_text = member_text.strip_prefix(CLASS_METHOD_START);
            let written_text = class_method_text.unwrap_or_else(|| member_text.trim_start_matches(PROPERTY_SIGN));

            // leave out a name that no file writes that way
            let Some(written_name) = link_index.name_table.find(written_text) else {
                continue;
            };

            // keep the three kinds apart, because one name can stand for all of them
            let written_names = if class_method_text.is_some() {
                &mut self.class_method_names
            } else if member_text.starts_with(CLASS_VARIABLE_START) {
                &mut self.class_variable_names
            } else {
                &mut self.instance_variable_names
            };

            written_names.insert(written_name, member_name);
        }
    }

    /// Lists the variables that a method such as the one of `attr_reader :total` can read by its name: `@total` and
    /// then `@@total`.
    pub(super) fn list_read_variables(&self, method_name: FactId) -> impl Iterator<Item = FactId> {
        let variable_names = [&self.instance_variable_names, &self.class_variable_names];
        variable_names
            .into_iter()
            .filter_map(move |variable_names| variable_names.get(&method_name).copied())
    }

    /// Adds the paths that name a constant. Leaves out a file that declares constants, because the search finds them by
    /// their names.
    fn add_constant_paths(&mut self, link_index: &LinkIndex<'_>) {
        let autoload_folders = std::mem::take(&mut self.autoload_folders);
        let mut read_budget = ReadBudget::new(MAXIMUM_PATTERN_STEPS);
        self.has_every_file = true;

        // the files of a folder follow each other, so read each folder once
        let mut last_folder = None;
        let mut folder_modules = None;
        for (path_index, file_path) in (0..).zip(link_index.list_selected_paths()) {
            if !file_path.ends_with(RUBY_ENDING) {
                continue;
            }

            // look for the file among the ones that the read holds
            let file_id = link_index.find_file(file_path);
            self.has_every_file &= file_id.is_some();

            // find the modules of its folder
            let (project_folder, project_id) = link_index.linked_projects.find_project_folder(file_path);
            let file_folder = to_folder(file_path);
            if last_folder != Some(file_folder) {
                last_folder = Some(file_folder);
                folder_modules = autoload_folders.find_folder_modules(project_folder, file_folder, &mut read_budget);
                self.add_folder_modules(file_folder, project_id, folder_modules.as_ref());
            }

            // find the constant that the path names
            let Some(folder_modules) = folder_modules.as_ref() else {
                continue;
            };
            let file_name = to_file_name(file_path);
            let constant_key = folder_modules.to_constant_key(file_name);
            self.constant_keys_by_file
                .extend(file_id.map(|file_id| (file_id, constant_key)));

            // add the file unless the read sees a constant that it declares
            if file_id.is_none_or(|file_id| self.files_without_constants.binary_search(&file_id).is_ok()) {
                self.add_known_constant_part(file_name.trim_end_matches(RUBY_ENDING));
                self.constant_paths.add_file(constant_key, project_id, path_index);
            }
        }

        // put the paths in order for the searches
        self.constant_paths.sort_paths();
    }

    /// Adds the modules that a folder and the folders above it stand for.
    fn add_folder_modules(&mut self, file_folder: &str, project_id: u32, folder_modules: Option<&FolderModules>) {
        let Some(folder_modules) = folder_modules else {
            return;
        };
        for module_key in &folder_modules.module_keys {
            self.constant_paths.add_folder(*module_key, project_id);
        }

        // keep each folder's name as a part that some constant can have
        for folder_name in file_folder.split('/') {
            self.add_known_constant_part(folder_name);
        }
    }

    /// Says whether a project names a module only in front of another constant.
    pub(super) fn is_known_module(&self, link_index: &LinkIndex<'_>, project_id: u32, module_id: FactId) -> bool {
        let seen_projects = link_index.linked_projects.list_seen_projects(project_id);
        let has_module = |project_id: &u32| self.known_modules.contains(&(*project_id, module_id));
        module_id != NO_FACT && (has_module(&project_id) || seen_projects.iter().any(has_module))
    }
}

/// Says whether a kept call is a setting of Sinatra or Roda. The reader keeps only the ones that turn the escape on.
fn is_escaping_setting(link_index: &LinkIndex<'_>, file_facts: &FileFacts, declaring_call: FactId) -> bool {
    let (Expression::Call {
        method_name: called_name,
        ..
    }
    | Expression::FunctionCall {
        function_name: called_name,
        ..
    }) = file_facts.expression(declaring_call)
    else {
        return false;
    };

    // compare the name of the method
    let called_text = link_index.name_table.text(called_name);
    let mut escaping_settings = ESCAPING_SETTINGS.iter();
    escaping_settings.any(|(setting_method, ..)| *setting_method == called_text)
}
