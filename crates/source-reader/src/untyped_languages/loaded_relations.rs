//! Holds the relations that database rows bring with them, as dotted names such as `items.product`.
//!
//! Many queries load the same relations, so each distinct set is kept once and a value holds its index. The rows of a
//! query bring what the query loads. The rows of a declared type, such as a parameter, come from code that the link
//! does not follow. They bring every relation that the declaration's file loads anywhere.

use std::cell::RefCell;
use std::collections::{BTreeSet, HashMap};
use std::sync::Arc;

use crate::untyped_languages::name_words::to_last_part;

/// Names the property that lists the relations which every row of a model brings with it.
pub const LOADED_RELATIONS_PROPERTY: &str = "with";

/// Marks a set of loaded relations by its index.
pub type RelationSetId = u32;

/// Marks rows that come with none of their relations.
pub const NO_RELATIONS_LOADED: RelationSetId = 0;

/// Marks rows whose relations the link cannot tell. Every relation counts as loaded.
pub const ALL_RELATIONS_LOADED: RelationSetId = 1;

/// Marks a value that holds no rows. It says nothing about the rows of another value beside it.
pub const NO_ROWS_LOADED: RelationSetId = 2;

/// Marks the rows of a documented parameter whose callers the link follows. Only the callers say which relations such
/// rows bring, so every relation counts as loaded until one of them passes rows.
pub const RELATIONS_KNOWN_TO_CALLERS: RelationSetId = 3;

/// Stands for the name of every relation.
pub const ALL_RELATIONS: &str = "*";

/// Lists the methods that load relations of rows that the code already has. `fresh` also reads the rows again.
pub const LOADING_METHODS: [&str; 4] = ["load", "loadMissing", "loadMorph", "fresh"];

/// Ends the name of a relation if all relations below it count as loaded.
const ALL_RELATIONS_BELOW: &str = ".*";

/// Limits the names of one set. Rows with more count as rows with every relation.
const MAXIMUM_RELATION_NAMES: usize = 128;

/// Limits the names of one path. The path `items.product` has two. Rows with a longer one count as rows with every
/// relation.
const MAXIMUM_PATH_NAMES: usize = 8;

/// Limits the bytes that the distinct sets of a read take.
const MAXIMUM_RELATION_SET_BYTES: usize = 32 * 1024 * 1024;

/// Estimates the bytes of a set beside its names.
const RELATION_SET_BYTES: usize = 320;

/// Estimates the bytes of a name beside its text.
const NAME_BYTES: usize = 40;

/// Holds one set of loaded relations.
#[derive(Clone, Debug, Default, Eq, Hash, PartialEq)]
struct LoadedRelationSet {
    /// Holds the names in order.
    names: BTreeSet<Box<str>>,
    /// Marks the rows of a declared type.
    is_declared: bool,
}

/// Holds each distinct set of loaded relations once. Every thread of the link has a list of its own.
#[derive(Clone, Debug)]
pub struct LoadedRelations {
    /// Holds the sets behind one cell, because the link adds a set while it types a value.
    relation_sets: RefCell<LoadedRelationSets>,
}

/// Holds the sets by their indexes.
#[derive(Clone, Debug)]
struct LoadedRelationSets {
    /// Lists the sets. The first four hold no name of their own.
    sets: Vec<Arc<LoadedRelationSet>>,
    /// Finds the id of a set, which is its index in the list.
    relation_set_ids: HashMap<Arc<LoadedRelationSet>, RelationSetId>,
    /// Estimates the bytes of the sets.
    relation_set_bytes: usize,
}

impl Default for LoadedRelations {
    /// Starts with the sets that a constant marks.
    fn default() -> Self {
        let empty_set = Arc::<LoadedRelationSet>::default();
        Self {
            relation_sets: RefCell::new(LoadedRelationSets {
                sets: vec![Arc::clone(&empty_set); 4],
                relation_set_ids: HashMap::from([(empty_set, NO_RELATIONS_LOADED)]),
                relation_set_bytes: 0,
            }),
        }
    }
}

impl LoadedRelations {
    /// Returns the set of rows that a declaration types. Such rows can be the ones of any relation that the file names,
    /// so each part of a dotted name counts for them.
    pub fn declare_relation_names<'names>(
        &self,
        relation_names: impl IntoIterator<Item = &'names str>,
    ) -> RelationSetId {
        let declared_relation_set_id = self.keep_relation_set(LoadedRelationSet {
            is_declared: true,
            ..LoadedRelationSet::default()
        });
        self.add_relation_names(declared_relation_set_id, relation_names)
    }

    /// Returns the set with more names. A dotted name such as `items.product` loads the relations before each dot too.
    pub fn add_relation_names<'names>(
        &self,
        relation_set_id: RelationSetId,
        relation_names: impl IntoIterator<Item = &'names str>,
    ) -> RelationSetId {
        if matches!(relation_set_id, ALL_RELATIONS_LOADED | RELATIONS_KNOWN_TO_CALLERS) {
            return relation_set_id;
        }

        // add each name with the names before its dots, up to the limits
        let mut relation_set = LoadedRelationSet::clone(&self.read_relation_set(relation_set_id));
        for relation_path in relation_names.into_iter().map(to_relation_path) {
            let is_long_path = relation_path.split('.').nth(MAXIMUM_PATH_NAMES).is_some();
            if relation_path == ALL_RELATIONS || is_long_path || relation_set.names.len() > MAXIMUM_RELATION_NAMES {
                return ALL_RELATIONS_LOADED;
            }

            // count every part of the name, because the rows of a declared type can be the rows of any of them
            if relation_set.is_declared {
                let declared_relation_names = list_declared_relation_names(relation_path);
                relation_set
                    .names
                    .extend(declared_relation_names.into_iter().map(Box::from));

            // count each path from its start, because the rows of a query are the ones that the name starts from
            } else {
                let loaded_relation_paths = list_loaded_relation_paths(relation_path);
                relation_set.names.extend(loaded_relation_paths.map(Box::from));
            }
        }
        self.keep_relation_set(relation_set)
    }

    /// Returns the set with the names of another one. Both count for the same rows.
    pub fn add_relation_set(
        &self,
        relation_set_id: RelationSetId,
        added_relation_set_id: RelationSetId,
    ) -> RelationSetId {
        match added_relation_set_id {
            NO_RELATIONS_LOADED | NO_ROWS_LOADED => relation_set_id,
            ALL_RELATIONS_LOADED => ALL_RELATIONS_LOADED,
            _ => self.add_relation_names(
                relation_set_id,
                self.read_relation_set(added_relation_set_id)
                    .names
                    .iter()
                    .map(AsRef::as_ref),
            ),
        }
    }

    /// Returns the set of a value that is one of two. The rows of a query say more than the ones of a declared type. A
    /// relation that one of two queries loads counts as loaded.
    pub fn join_relation_sets(
        &self,
        first_relation_set_id: RelationSetId,
        second_relation_set_id: RelationSetId,
    ) -> RelationSetId {
        match (first_relation_set_id, second_relation_set_id) {
            (NO_ROWS_LOADED, relation_set_id) | (relation_set_id, NO_ROWS_LOADED) => return relation_set_id,
            (RELATIONS_KNOWN_TO_CALLERS, relation_set_id) | (relation_set_id, RELATIONS_KNOWN_TO_CALLERS) => {
                return relation_set_id;
            }
            (ALL_RELATIONS_LOADED, _) | (_, ALL_RELATIONS_LOADED) => return ALL_RELATIONS_LOADED,
            _ => {}
        }

        // add up two sets of the same kind
        match (
            self.is_declared_relation_set(first_relation_set_id),
            self.is_declared_relation_set(second_relation_set_id),
        ) {
            (true, false) => second_relation_set_id,
            (false, true) => first_relation_set_id,
            _ => self.add_relation_set(first_relation_set_id, second_relation_set_id),
        }
    }

    /// Says whether a set is the one of a declared type.
    pub fn is_declared_relation_set(&self, relation_set_id: RelationSetId) -> bool {
        self.read_relation_set(relation_set_id).is_declared
    }

    /// Says whether a set holds a relation. A dotted name leads to a relation of its rows.
    pub fn contains_relation(&self, relation_set_id: RelationSetId, relation_path: &str) -> bool {
        let loaded_relation_names = &self.read_relation_set(relation_set_id).names;
        matches!(relation_set_id, ALL_RELATIONS_LOADED | RELATIONS_KNOWN_TO_CALLERS)
            || loaded_relation_names.contains(relation_path)
            || list_outer_relation_paths(relation_path).any(|outer_relation_path| {
                loaded_relation_names.contains(to_all_relations_below(outer_relation_path).as_str())
            })
    }

    /// Returns the relations that the rows of a relation bring with them: `product` for `items` and `items.product`.
    pub fn find_relations_below(&self, relation_set_id: RelationSetId, relation_name: &str) -> RelationSetId {
        if relation_set_id <= RELATIONS_KNOWN_TO_CALLERS {
            return relation_set_id;
        }

        // count all relations below one that the code set as loaded, because the link does not know its rows
        let relation_set = self.read_relation_set(relation_set_id);
        if relation_set
            .names
            .contains(to_all_relations_below(relation_name).as_str())
        {
            return ALL_RELATIONS_LOADED;
        }

        // return the same set for a declared type, whose names count for the rows of each relation
        if relation_set.is_declared {
            return relation_set_id;
        }

        // cut the relation's own name off each path below it
        let inner_relation_names = relation_set.names.iter().filter_map(|loaded_relation_path| {
            let inner_relation_path = loaded_relation_path.strip_prefix(relation_name)?.strip_prefix('.')?;
            Some(Box::from(inner_relation_path))
        });
        self.keep_relation_set(LoadedRelationSet {
            names: inner_relation_names.collect(),
            is_declared: false,
        })
    }

    /// Adds the sets of another thread, and returns the index of each of them in this list. The first four sets are the
    /// same everywhere.
    pub fn add_thread_sets(&self, thread_relations: Self) -> Vec<RelationSetId> {
        let mut relation_sets = self.relation_sets.borrow_mut();
        let thread_sets = (0..).zip(thread_relations.relation_sets.into_inner().sets);
        let to_relation_set_id = |(thread_set_id, relation_set): (RelationSetId, Arc<LoadedRelationSet>)| {
            if thread_set_id <= RELATIONS_KNOWN_TO_CALLERS {
                return thread_set_id;
            }

            // keep the index of a set that this list already has
            let known_relation_set_id = relation_sets.relation_set_ids.get(&relation_set).copied();
            known_relation_set_id.unwrap_or_else(|| relation_sets.add_new_relation_set(relation_set))
        };
        thread_sets.map(to_relation_set_id).collect()
    }

    /// Returns a set by its index.
    fn read_relation_set(&self, relation_set_id: RelationSetId) -> Arc<LoadedRelationSet> {
        let relation_sets = self.relation_sets.borrow();
        relation_sets
            .sets
            .get(relation_set_id as usize)
            .cloned()
            .unwrap_or_default()
    }

    /// Returns the index of a set and adds a new set.
    fn keep_relation_set(&self, relation_set: LoadedRelationSet) -> RelationSetId {
        let mut relation_sets = self.relation_sets.borrow_mut();
        let known_relation_set_id = relation_sets.relation_set_ids.get(&relation_set).copied();
        known_relation_set_id.unwrap_or_else(|| relation_sets.add_new_relation_set(Arc::new(relation_set)))
    }
}

impl LoadedRelationSets {
    /// Adds a new set and returns its index.
    fn add_new_relation_set(&mut self, relation_set: Arc<LoadedRelationSet>) -> RelationSetId {
        // measure the names of the set
        let name_bytes: usize = relation_set
            .names
            .iter()
            .map(|relation_name| NAME_BYTES + relation_name.len())
            .sum();

        // count a set past a limit as every relation
        let relation_set_bytes = self.relation_set_bytes + RELATION_SET_BYTES + name_bytes;
        if relation_set.names.len() > MAXIMUM_RELATION_NAMES || relation_set_bytes > MAXIMUM_RELATION_SET_BYTES {
            return ALL_RELATIONS_LOADED;
        }

        // keep the new set
        let next_relation_set_id = RelationSetId::try_from(self.sets.len()).unwrap_or(ALL_RELATIONS_LOADED);
        self.relation_set_bytes = relation_set_bytes;
        self.sets.push(Arc::clone(&relation_set));

        // remember its id for the next rows with the same relations
        self.relation_set_ids.insert(relation_set, next_relation_set_id);
        next_relation_set_id
    }
}

/// Returns the name that loads all relations below a relation too. The name of every relation already does.
pub fn to_all_relations_below(relation_name: &str) -> String {
    match relation_name {
        ALL_RELATIONS => ALL_RELATIONS.to_owned(),
        _ => format!("{relation_name}{ALL_RELATIONS_BELOW}"),
    }
}

/// Returns the name by which a related row finds its parent: `order` for `App\Models\Order`.
pub fn to_parent_relation(class_name: &str) -> String {
    let mut relation_name = to_last_part(class_name).to_owned();
    if let Some(first_letter) = relation_name.get_mut(..1) {
        first_letter.make_ascii_lowercase();
    }
    relation_name
}

/// Returns the relation that a text such as `items:id,order_id` names before its columns.
pub fn to_relation_path(relation_text: &str) -> &str {
    relation_text.split(':').next().unwrap_or(relation_text).trim()
}

/// Lists the names that a declared row brings if its file loads a path: `items`, `items.product` and `product` for
/// `items.product`.
pub fn list_declared_relation_names(relation_path: &str) -> BTreeSet<&str> {
    let path_parts = relation_path.split('.').take(MAXIMUM_PATH_NAMES);
    let part_names = path_parts.filter(|part_name| !part_name.is_empty());
    list_loaded_relation_paths(relation_path).chain(part_names).collect()
}

/// Lists the paths that a query loads for a path: `items` and `items.product` for `items.product`.
fn list_loaded_relation_paths(relation_path: &str) -> impl Iterator<Item = &str> {
    let loaded_relation_paths = list_outer_relation_paths(relation_path).chain([relation_path]);
    loaded_relation_paths.filter(|loaded_relation_path| !loaded_relation_path.is_empty())
}

/// Lists the path before each of the first dots of a dotted name. No set holds a longer path.
fn list_outer_relation_paths(relation_path: &str) -> impl Iterator<Item = &str> {
    let dot_matches = relation_path.match_indices('.').take(MAXIMUM_PATH_NAMES);
    dot_matches.map(|(dot_offset, _)| &relation_path[..dot_offset])
}

#[cfg(test)]
mod tests;
