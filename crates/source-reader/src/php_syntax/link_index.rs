//! Holds the PHP files of a read with everything that they declare. The link of a file only reads the index.

// add what one file declares, then find what a name stands for, the members of a class, the types of its objects and
// the methods that can run for a called one
mod class_links;
mod declared_attributes;
mod declared_values;
mod file_declarations;
mod members;
mod named_classes;
mod resolved_names;
mod running_methods;

use std::cell::{Cell, RefCell};
use std::collections::{HashMap, HashSet};
use std::ops::Range;

use crate::import_resolver::composer_projects::ComposerProjects;
use crate::name_table::{FactId, NO_FACT, NameTable};
use crate::php_syntax::declared_names::{DeclaredNames, FileId};
use crate::php_syntax::facts::{PhpExpression, PhpFileFacts, PhpTypeKind, to_fact_id};
use crate::php_syntax::known_values::KnownValue;
pub use crate::php_syntax::link_index::class_links::ClassLink;
use crate::php_syntax::link_index::class_links::ClassLinkCache;
use crate::php_syntax::linked_rules::LinkedRules;
use crate::php_syntax::loaded_relations::{LoadedRelations, NO_RELATIONS_LOADED, RelationSetId};
use crate::php_syntax::name_roles::ClassRoles;
use crate::php_syntax::value_types::ValueType;
use crate::php_syntax::written_names::to_last_part;
use crate::type_ref::TypeRef;

/// Marks a name whose lower case the link has not looked for yet.
const UNREAD_NAME: FactId = NO_FACT - 1;

/// Marks the end of the names that the files and the rules write. No name of PHP holds the character.
const LAST_NAME: &str = "\0";

/// Holds one PHP file of the read. A file's items follow each other in each list of the index.
#[derive(Clone, Copy, Debug)]
pub struct LinkedFile<'read> {
    /// Holds the file's path.
    pub path: &'read str,
    /// Marks the file by its index in the path order.
    pub file_id: FileId,
    /// Marks the Composer project that the file belongs to.
    pub project_id: u32,
    /// Marks the first type.
    pub first_type_id: u32,
    /// Marks the first function.
    pub first_function_id: u32,
    /// Marks the first property.
    pub first_property_id: u32,
    /// Marks the first constant.
    pub first_constant_id: u32,
    /// Marks the relations that the rows of the file's declared types bring: every one that the file loads anywhere.
    pub declared_relation_set_id: RelationSetId,
    /// Marks the relations that every row of the file brings, because the code sets them itself.
    pub assigned_relation_set_id: RelationSetId,
}

/// Marks a run of members or ancestors in one of the index's lists. A full-size read holds four of them for each of
/// half a million types, so a run takes six bytes.
#[derive(Clone, Copy, Debug, Default)]
#[repr(Rust, packed(2))]
struct ItemRange {
    /// Marks the first one.
    first_index: u32,
    /// Counts them.
    item_count: u16,
}

impl ItemRange {
    /// Returns the indexes of the run.
    fn item_indexes(self) -> Range<usize> {
        let first_index = self.first_index as usize;
        first_index..first_index + usize::from(self.item_count)
    }

    /// Adds the item that the list takes next. The items of one run follow each other.
    fn add(&mut self, next_index: u32) {
        if self.item_count == 0 {
            self.first_index = next_index;
        }
        self.item_count = self.item_count.saturating_add(1);
    }
}

/// Holds a class, an interface, a trait or an enum of the read.
#[derive(Clone, Debug)]
pub struct LinkedType {
    /// Holds the full name, or none for an anonymous class.
    pub name: FactId,
    /// Marks the type's file.
    pub file_id: FileId,
    /// Says what the type is.
    pub kind: PhpTypeKind,
    /// Holds the roles of the type and of everything that it extends.
    pub roles: ClassRoles,
    /// Marks the relations that every row of a model brings with it.
    pub relation_set_id: RelationSetId,
    /// Marks the type's functions, in the order of their names in lower case.
    functions: ItemRange,
    /// Marks the type's properties, in the order of their names.
    properties: ItemRange,
    /// Marks the type's constants, in the order of their names.
    constants: ItemRange,
    /// Marks the traits, the parents and the interfaces, in the order in which PHP looks for a method.
    ancestors: ItemRange,
}

/// Holds a function or a method of the read.
#[derive(Clone, Copy, Debug)]
pub struct LinkedFunction {
    /// Holds a function's full name or a method's own name.
    pub name: FactId,
    /// Holds the type of the result.
    pub result_type: ValueType,
    /// Says whether the function returns a number or fixed values alone.
    pub has_fixed_result: bool,
}

/// Holds a property of the read.
#[derive(Clone, Copy, Debug)]
pub struct LinkedProperty {
    /// Names the property.
    pub name: FactId,
    /// Holds the type of the value.
    pub value_type: ValueType,
    /// Says whether the property is a number or the class gives it fixed values alone. A round of `resolve_values` that
    /// can't say it yet leaves it open.
    pub has_fixed_value: Option<bool>,
}

/// Holds a constant of the read.
#[derive(Clone, Debug)]
pub struct LinkedConstant {
    /// Holds a global constant's full name or a class constant's own name.
    pub name: FactId,
    /// Holds what the link knows about the value.
    pub value: KnownValue,
}

/// Holds a relation that a property of an entity declares.
#[derive(Clone, Copy, Debug)]
pub struct EntityRelation {
    /// Names the property.
    pub property_name: FactId,
    /// Names the class of the related rows.
    pub class_name: FactId,
    /// Says whether the relation leads to many rows.
    pub has_many_rows: bool,
    /// Says whether the rows come with their owner.
    pub has_eager_loading: bool,
}

/// Holds what one round of `resolve_values` read from a file, by the indexes of the items in the link's lists.
#[derive(Debug, Default)]
pub struct FileValues {
    /// Lists the types of the functions' results and says whether the results are fixed.
    pub results: Vec<(u32, ValueType, bool)>,
    /// Lists the types of the properties and says whether their values are fixed.
    pub properties: Vec<(u32, ValueType, Option<bool>)>,
    /// Lists the values of the constants.
    pub constants: Vec<(u32, KnownValue)>,
}

/// Holds every PHP file of a read and what the files declare.
#[derive(Debug)]
pub struct LinkIndex<'read> {
    /// Holds each name of the files once.
    pub name_table: NameTable,
    /// Holds the rule lists with the index of each name.
    pub linked_rules: LinkedRules,
    /// Finds the file of a class by the autoload rules of its project.
    pub composer_projects: &'read ComposerProjects,
    /// Holds each set of loaded relations once.
    pub loaded_relations: LoadedRelations,
    /// Lists every selected path in order, in and outside the read.
    selected_paths: &'read [&'read str],
    /// Lists the files of the read in path order.
    linked_files: Vec<LinkedFile<'read>>,

    /// Lists the types, file by file.
    linked_types: Vec<LinkedType>,
    /// Lists the ancestors of the types.
    linked_ancestors: Vec<TypeRef>,
    /// Lists the functions and the methods, file by file.
    linked_functions: Vec<LinkedFunction>,
    /// Lists the properties, file by file.
    linked_properties: Vec<LinkedProperty>,
    /// Lists the constants, file by file.
    linked_constants: Vec<LinkedConstant>,

    /// Finds a type by its full name in lower case.
    declared_types: DeclaredNames,
    /// Finds a function by its full name in lower case.
    declared_functions: DeclaredNames,
    /// Holds the own name of each function with no class, in lower case. Most calls name none of them.
    function_names: HashSet<FactId>,
    /// Finds a constant that belongs to no class by its full name.
    declared_constants: DeclaredNames,
    /// Finds the full name of a class by its alias in lower case.
    declared_aliases: DeclaredNames,
    /// Finds the full name of a class by the name that a container binds to it.
    declared_bindings: DeclaredNames,

    /// Finds the method of a local scope by the name that a query calls it by. Both are in lower case.
    scope_names: HashMap<FactId, FactId>,
    /// Holds the methods that an attribute marks as a local scope.
    marked_scopes: HashSet<u32>,
    /// Holds the methods that have no body.
    abstract_functions: HashSet<u32>,
    /// Finds a relation of an entity by the entity's type and the name of a property or of its getter.
    entity_relations: HashMap<(u32, FactId), EntityRelation>,
    /// Finds the repository that an entity names by the entity's type.
    entity_repositories: HashMap<u32, TypeRef>,
    /// Finds the entity whose rows a repository reads by the repository's type.
    repository_entities: HashMap<u32, TypeRef>,
    /// Finds the class behind a facade by the facade's type.
    facade_classes: HashMap<u32, TypeRef>,
    /// Finds the class of a table by the table's name, or none if several classes have the name.
    table_classes: HashMap<FactId, TypeRef>,
    /// Holds the projects that load every relation ahead of its first read.
    eager_projects: HashSet<u32>,
    /// Names the properties that some file sets on an object or a class other than its own.
    changed_property_names: HashSet<FactId>,
    /// Holds the names whose classes the index can only find once every file is added.
    waiting_names: resolved_names::WaitingNames,

    /// Holds the lower case of each name that the files and the rules write. A later name is in lower case itself.
    lower_names: Vec<Cell<FactId>>,
    /// Keeps what the class names of the last project stand for.
    class_links: RefCell<ClassLinkCache<'read>>,
}

impl<'read> LinkIndex<'read> {
    /// Starts an index with no file. The paths are in order.
    pub fn new(
        mut name_table: NameTable,
        linked_rules: LinkedRules,
        composer_projects: &'read ComposerProjects,
        selected_paths: &'read [&'read str],
    ) -> Self {
        let name_count = name_table.intern(LAST_NAME) as usize;
        Self {
            name_table,
            linked_rules,
            composer_projects,
            loaded_relations: LoadedRelations::default(),
            selected_paths,
            linked_files: Vec::new(),
            linked_types: Vec::new(),
            linked_ancestors: Vec::new(),
            linked_functions: Vec::new(),
            linked_properties: Vec::new(),
            linked_constants: Vec::new(),
            declared_types: DeclaredNames::default(),
            declared_functions: DeclaredNames::default(),
            function_names: HashSet::new(),
            declared_constants: DeclaredNames::default(),
            declared_aliases: DeclaredNames::default(),
            declared_bindings: DeclaredNames::default(),
            scope_names: HashMap::new(),
            marked_scopes: HashSet::new(),
            abstract_functions: HashSet::new(),
            entity_relations: HashMap::new(),
            entity_repositories: HashMap::new(),
            repository_entities: HashMap::new(),
            facade_classes: HashMap::new(),
            table_classes: HashMap::new(),
            eager_projects: HashSet::new(),
            changed_property_names: HashSet::new(),
            waiting_names: resolved_names::WaitingNames::default(),
            lower_names: vec![Cell::new(UNREAD_NAME); name_count],
            class_links: RefCell::new(ClassLinkCache::default()),
        }
    }

    /// Adds what a file declares. The files arrive in path order.
    pub fn add_file(&mut self, file_path: &'read str, file_facts: &PhpFileFacts) {
        let to_text = |name_id: &FactId| self.name_table.text(*name_id);
        let loaded_relation_names = file_facts.loaded_relation_names.iter().map(to_text);
        let assigned_relation_names = file_facts.assigned_relation_names.iter().map(to_text);

        // mark where the items of the file start in each list of the index
        let linked_file = LinkedFile {
            path: file_path,
            file_id: to_fact_id(self.linked_files.len()),
            project_id: self.composer_projects.find_project(file_path),
            first_type_id: to_fact_id(self.linked_types.len()),
            first_function_id: to_fact_id(self.linked_functions.len()),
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
    }

    /// Resolves what the names of the declarations stand for once every file is added.
    pub fn resolve_declared_names(&mut self) {
        for declared_names in [
            &mut self.declared_types,
            &mut self.declared_functions,
            &mut self.declared_constants,
            &mut self.declared_aliases,
            &mut self.declared_bindings,
        ] {
            declared_names.sort_declarations();
        }

        // look again for each name that was missing, because a later file can have declared it
        for lower_name in &self.lower_names {
            if lower_name.get() == NO_FACT {
                lower_name.set(UNREAD_NAME);
            }
        }
        self.resolve_waiting_names();
    }

    /// Returns a file of the read.
    pub fn linked_file(&self, file_id: FileId) -> Option<LinkedFile<'read>> {
        self.linked_files.get(file_id as usize).copied()
    }

    /// Returns a type of the read.
    pub fn linked_type(&self, type_id: u32) -> Option<&LinkedType> {
        self.linked_types.get(type_id as usize)
    }

    /// Returns a function of the read.
    pub fn linked_function(&self, function_id: u32) -> Option<LinkedFunction> {
        self.linked_functions.get(function_id as usize).copied()
    }

    /// Returns the path of the file that declares a type.
    pub fn type_path(&self, type_id: u32) -> Option<&'read str> {
        let linked_type = self.linked_type(type_id)?;
        self.linked_file(linked_type.file_id)
            .map(|linked_file| linked_file.path)
    }

    /// Returns the path of the file that declares a function.
    pub fn function_path(&self, function_id: u32) -> Option<&'read str> {
        let next_file_index = self
            .linked_files
            .partition_point(|linked_file| linked_file.first_function_id <= function_id);
        let linked_file = self.linked_files.get(next_file_index.checked_sub(1)?)?;
        Some(linked_file.path)
    }

    /// Returns the own name of a class, such as `Order` for `App\Models\Order`. An anonymous class has none.
    pub fn own_class_name(&self, class_type: TypeRef) -> &str {
        let class_name = match class_type.to_project() {
            Some(type_id) => self.linked_type(type_id).map(|linked_type| linked_type.name),
            None => class_type.to_outside(),
        };
        class_name.map_or("", |class_name| self.own_name(class_name))
    }

    /// Returns the last part of a name.
    pub fn own_name(&self, name_id: FactId) -> &str {
        to_last_part(self.name_table.text(name_id))
    }

    /// Returns the selected path that equals a path.
    pub fn find_path(&self, file_path: &str) -> Option<&'read str> {
        let path_index = self.selected_paths.binary_search(&file_path).ok()?;
        self.selected_paths.get(path_index).copied()
    }

    /// Finds a file of the read by its path.
    pub fn find_file(&self, file_path: &str) -> Option<FileId> {
        let file_index = self
            .linked_files
            .binary_search_by(|linked_file| linked_file.path.cmp(file_path));
        file_index.ok().map(to_fact_id)
    }

    /// Returns the index of a name in lower case, or none if no declaration and no rule has the name.
    pub fn lower_name(&self, name_id: FactId) -> FactId {
        let Some(known_name) = self.lower_names.get(name_id as usize) else {
            return name_id;
        };

        // look for the lower case once for each name
        if known_name.get() == UNREAD_NAME {
            known_name.set(self.find_lower_name(self.name_table.text(name_id)));
        }
        known_name.get()
    }

    /// Finds the index of a text in lower case, or none if no declaration and no rule has the name.
    pub fn find_lower_name(&self, name_text: &str) -> FactId {
        let lower_text = name_text.to_ascii_lowercase();
        self.name_table.find(&lower_text).unwrap_or(NO_FACT)
    }

    /// Adds a declared name in lower case and returns its index.
    fn intern_lower_name(&mut self, name_id: FactId) -> FactId {
        let Some(known_name) = self.lower_names.get(name_id as usize) else {
            return name_id;
        };
        if ![UNREAD_NAME, NO_FACT].contains(&known_name.get()) {
            return known_name.get();
        }

        // keep the index for every later file with the same name
        let lower_text = self.name_table.text(name_id).to_ascii_lowercase();
        let lower_name = self.name_table.intern(&lower_text);
        self.lower_names[name_id as usize].set(lower_name);
        lower_name
    }

    /// Returns the class that a value of a file names. The parent of a class counts as the class itself, because a
    /// lookup in the class goes on to its parents.
    pub fn find_named_class(&self, linked_file: LinkedFile<'read>, php_expression: PhpExpression) -> TypeRef {
        match php_expression {
            PhpExpression::ClassName(class_name) => self.find_class(linked_file.project_id, class_name).class,
            PhpExpression::OwnObject(type_index)
            | PhpExpression::OwnClass(type_index)
            | PhpExpression::ParentClass(type_index) => TypeRef::project(linked_file.first_type_id + type_index),
            _ => TypeRef::NONE,
        }
    }

    /// Says whether a project loads every relation of its rows ahead of the first read.
    pub fn has_eager_loading(&self, project_id: u32) -> bool {
        self.eager_projects.contains(&project_id)
    }

    /// Sets the types and the values that a round read from a file.
    pub fn set_file_values(&mut self, file_values: FileValues) {
        for (function_id, result_type, has_fixed_result) in file_values.results {
            let linked_function = &mut self.linked_functions[function_id as usize];
            linked_function.result_type = result_type;
            linked_function.has_fixed_result = has_fixed_result;
        }

        // set the types and the values of the properties
        for (property_id, value_type, has_fixed_value) in file_values.properties {
            let linked_property = &mut self.linked_properties[property_id as usize];
            linked_property.value_type = value_type;
            linked_property.has_fixed_value = has_fixed_value;
        }

        // set the values of the constants
        for (constant_id, constant_value) in file_values.constants {
            self.linked_constants[constant_id as usize].value = constant_value;
        }
    }
}
