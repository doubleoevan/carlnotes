//! Holds the files of a language with everything that they declare. The link of a file only reads the index, so several
//! threads can link files at once. They share what the files declare, and each thread has an index of its own over it.

// add what one file declares
mod declared_values;
mod file_declarations;
mod linked_functions;
mod linked_items;
mod type_parts;

// find what a name stands for, the members of a class, the types of its objects and the methods that can run for a
// called one
mod class_links;
mod members;
mod names;
mod resolved_names;
mod running_methods;

use std::cell::RefCell;
use std::collections::HashSet;
use std::ops::{Deref, DerefMut};
use std::rc::Rc;
use std::sync::Arc;

use crate::import_resolver::linked_projects::LinkedProjects;
use crate::name_table::{FactId, NameTable};
use crate::type_ref::TypeRef;
use crate::untyped_languages::declared_names::DeclaredNames;
use crate::untyped_languages::facts::{Expression, FileFacts, to_fact_id};
pub use crate::untyped_languages::link_index::class_links::ClassLink;
use crate::untyped_languages::link_index::class_links::ClassLinkCache;
use crate::untyped_languages::link_index::linked_functions::LinkedFunctions;
use crate::untyped_languages::link_index::linked_items::ItemRange;
pub use crate::untyped_languages::link_index::linked_items::{
    FileValues, LinkedConstant, LinkedFile, LinkedFunction, LinkedProperty, LinkedType,
};
pub use crate::untyped_languages::link_index::members::MAXIMUM_VISITED_TYPES;
use crate::untyped_languages::link_index::members::TypeNames;
use crate::untyped_languages::link_index::names::NameKeys;
use crate::untyped_languages::link_index::type_parts::TypeParts;
use crate::untyped_languages::linked_language::{LanguageData, LinkedLanguage};
use crate::untyped_languages::linked_rules::LinkedRules;
use crate::untyped_languages::loaded_relations::{LoadedRelations, NO_RELATIONS_LOADED};
use crate::untyped_languages::result_safety::{RequestDataProperties, SafeFunctionResults};

/// Marks the end of the names that the files and the rules write. No name of the code holds the character.
const LAST_NAME: &str = "\0";

/// Holds every file of a language and what the files declare. Every thread of the link reads the same items.
#[derive(Clone, Debug)]
pub struct LinkedItems<'read> {
    /// Holds each name of the files once.
    pub name_table: NameTable,
    /// Holds the rule lists with the index of each name.
    pub linked_rules: LinkedRules,
    /// Holds what the link reads about the language.
    pub language_data: &'static LanguageData,
    /// Holds the folders of the projects and what each one requires.
    pub linked_projects: &'read LinkedProjects,
    /// Finds the functions whose results are safe for a Security check.
    pub safe_results: SafeFunctionResults,
    /// Finds the properties that keep what a visitor sent.
    pub request_data_properties: RequestDataProperties,
    /// Lists every selected path in order, in and outside the read.
    selected_paths: &'read [&'read str],
    /// Lists the files of the read in path order.
    linked_files: Vec<LinkedFile<'read>>,

    /// Lists the types, file by file.
    linked_types: Vec<LinkedType>,
    /// Lists the ancestors of the types.
    linked_ancestors: Vec<TypeRef>,
    /// Lists the functions and the methods, file by file.
    linked_functions: LinkedFunctions,
    /// Lists the properties, file by file.
    linked_properties: Vec<LinkedProperty>,
    /// Lists the constants, file by file.
    linked_constants: Vec<LinkedConstant>,

    /// Finds a type by the key of its full name.
    declared_types: DeclaredNames,
    /// Finds a function by the key of its full name.
    declared_functions: DeclaredNames,
    /// Holds the key of the own name of each function with no class. Most calls name none of them.
    function_names: HashSet<FactId>,
    /// Finds a constant that belongs to no class by its full name.
    declared_constants: DeclaredNames,
    /// Holds the types that several files open.
    type_parts: TypeParts,

    /// Holds the methods that have no body.
    abstract_functions: HashSet<u32>,
    /// Holds the projects that load every relation ahead of its first read.
    eager_projects: HashSet<u32>,
    /// Names the properties that some file sets on an object or a class other than its own.
    changed_property_names: HashSet<FactId>,

    /// Names what the types extend, type by type, until every file is added.
    ancestor_names: Vec<FactId>,
    /// Holds the key of each name that the files and the rules write. A later name is a key itself.
    name_keys: NameKeys,
}

/// Finds what the names in the code of a file stand for. Each thread of the link has an index of its own.
#[derive(Debug)]
pub struct LinkIndex<'read> {
    /// Holds what the files declare. It changes only before the threads share it.
    linked_items: Arc<LinkedItems<'read>>,
    /// Holds the rules that differ between the languages.
    pub linked_language: Rc<dyn LinkedLanguage + 'read>,
    /// Holds each set of loaded relations once.
    pub loaded_relations: LoadedRelations,
    /// Keeps what the class names of the last project stand for.
    class_links: RefCell<ClassLinkCache<'read>>,
    /// Keeps the names of the type that a check asked for last.
    type_names: RefCell<TypeNames>,
}

/// Holds what another thread needs for an index of its own.
#[derive(Debug)]
pub struct SharedIndex<'read> {
    /// Holds what the files declare.
    linked_items: Arc<LinkedItems<'read>>,
    /// Holds the rules that differ between the languages.
    linked_language: Box<dyn LinkedLanguage + Send + 'read>,
    /// Holds the sets of loaded relations that the declarations name.
    loaded_relations: LoadedRelations,
}

impl<'read> Deref for LinkIndex<'read> {
    type Target = LinkedItems<'read>;

    fn deref(&self) -> &LinkedItems<'read> {
        &self.linked_items
    }
}

impl<'read> DerefMut for LinkIndex<'read> {
    /// Returns the items to change them. The first thread adds every item before another thread shares them, so nothing
    /// is copied.
    fn deref_mut(&mut self) -> &mut LinkedItems<'read> {
        Arc::make_mut(&mut self.linked_items)
    }
}

impl<'read> From<SharedIndex<'read>> for LinkIndex<'read> {
    fn from(shared_index: SharedIndex<'read>) -> Self {
        Self {
            linked_items: shared_index.linked_items,
            linked_language: Rc::from(shared_index.linked_language as Box<dyn LinkedLanguage + 'read>),
            loaded_relations: shared_index.loaded_relations,
            class_links: RefCell::default(),
            type_names: RefCell::default(),
        }
    }
}

impl<'read> LinkIndex<'read> {
    /// Starts an index with no file. The paths are in order.
    pub fn new(
        mut name_table: NameTable,
        linked_rules: LinkedRules,
        linked_language: Rc<dyn LinkedLanguage + 'read>,
        linked_projects: &'read LinkedProjects,
        selected_paths: &'read [&'read str],
    ) -> Self {
        let language_data = linked_language.language_data();

        // keep no key for a language whose names are keys as the code writes them
        let name_count = name_table.intern(LAST_NAME) as usize;
        let key_count = if language_data.ignores_letter_case {
            name_count
        } else {
            0
        };
        let linked_items = LinkedItems {
            name_table,
            linked_rules,
            language_data,
            linked_projects,
            safe_results: SafeFunctionResults::default(),
            request_data_properties: RequestDataProperties::default(),
            selected_paths,
            linked_files: Vec::new(),
            linked_types: Vec::new(),
            linked_ancestors: Vec::new(),
            linked_functions: LinkedFunctions::default(),
            linked_properties: Vec::new(),
            linked_constants: Vec::new(),
            declared_types: DeclaredNames::default(),
            declared_functions: DeclaredNames::default(),
            function_names: HashSet::new(),
            declared_constants: DeclaredNames::default(),
            type_parts: TypeParts::default(),
            abstract_functions: HashSet::new(),
            eager_projects: HashSet::new(),
            changed_property_names: HashSet::new(),
            ancestor_names: Vec::new(),
            name_keys: NameKeys::new(key_count),
        };
        Self {
            linked_items: Arc::new(linked_items),
            linked_language,
            loaded_relations: LoadedRelations::default(),
            class_links: RefCell::default(),
            type_names: RefCell::default(),
        }
    }

    /// Returns what another thread needs to link files with the same items.
    pub fn share_index(&self) -> SharedIndex<'_> {
        SharedIndex {
            linked_items: Arc::clone(&self.linked_items),
            linked_language: self.linked_language.share_language(),
            loaded_relations: self.loaded_relations.clone(),
        }
    }

    /// Adds what a file declares. The files arrive in path order.
    pub fn add_file(&mut self, file_path: &'read str, file_facts: &FileFacts) {
        let to_text = |name_id: &FactId| self.name_table.text(*name_id);
        let loaded_relation_names = file_facts.loaded_relation_names.iter().map(to_text);
        let assigned_relation_names = file_facts.assigned_relation_names.iter().map(to_text);

        // mark where the items of the file start in each list of the index
        let linked_file = LinkedFile {
            path: file_path,
            file_id: to_fact_id(self.linked_files.len()),
            project_id: self.linked_projects.find_project(file_path),
            first_type_id: to_fact_id(self.linked_types.len()),
            first_function_id: to_fact_id(self.linked_functions.function_count()),
            first_property_id: to_fact_id(self.linked_properties.len()),
            first_constant_id: to_fact_id(self.linked_constants.len()),
            declared_relation_set_id: self.loaded_relations.declare_relation_names(loaded_relation_names),
            assigned_relation_set_id: self
                .loaded_relations
                .add_relation_names(NO_RELATIONS_LOADED, assigned_relation_names),
        };
        self.linked_files.push(linked_file);
        self.changed_property_names.extend(&file_facts.changed_property_names);
        self.add_declarations(linked_file, file_facts);

        // let the language keep what else the file declares
        let linked_language = Rc::clone(&self.linked_language);
        linked_language.add_declarations(self, linked_file, file_facts);
    }

    /// Resolves what the names of the declarations stand for once every file is added.
    pub fn resolve_declared_names(&mut self) {
        self.sort_declared_names();

        // let the language find what its own declarations name. it calls `resolve_types` on the way
        let linked_language = Rc::clone(&self.linked_language);
        linked_language.resolve_declared_names(self);
    }

    /// Returns the class that a value of a file names. The parent of a class counts as the class itself, because a
    /// lookup in the class goes on to its parents.
    pub fn find_named_class(&self, linked_file: LinkedFile<'read>, class_expression: Expression) -> TypeRef {
        match class_expression {
            Expression::ClassName(class_name) => self.find_class(linked_file.project_id, class_name).class,
            Expression::OwnObject(type_index)
            | Expression::OwnClass(type_index)
            | Expression::ParentClass(type_index) => {
                TypeRef::project(self.main_type(linked_file.first_type_id + type_index))
            }

            // look for a constant from the types around the code
            Expression::ConstantName {
                constant_name,
                namespace_name,
            } => {
                let class_link = self.find_scoped_class(linked_file.project_id, constant_name, namespace_name);
                class_link.class
            }
            _ => TypeRef::NONE,
        }
    }
}
