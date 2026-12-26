//! Keeps the rows that files pass to each other until the file that gets the rows is checked.

use std::collections::hash_map::Entry;
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet, VecDeque};
use std::sync::Arc;

use crate::name_table::FactId;
use crate::type_ref::TypeRef;
use crate::untyped_languages::declared_names::FileId;
use crate::untyped_languages::link_index::LinkIndex;
use crate::untyped_languages::loaded_relations::{ALL_RELATIONS_LOADED, RelationSetId};
use crate::untyped_languages::passed_rows::{PassedRow, ReceivedRows, RowDestination};
use crate::untyped_languages::value_types::ValueType;

/// Limits the checks of one file with rows. Each check reads the file again.
const MAXIMUM_ROW_CHECKS: usize = 8;

/// Counts the checks of a file that keep the rows of each sender apart. The later ones take the new rows of all senders.
const SINGLE_SENDER_CHECKS: usize = 4;

/// Limits the rows that the files of a read pass to each other. An app of 345 MB passes about 300,000.
const MAXIMUM_KNOWN_ROWS: usize = 1_000_000;

/// Limits the templates that the read visits to pass a variable on or to look for it.
const MAXIMUM_VISITED_TEMPLATES: usize = 16_000_000;

/// Holds a row that no check has read yet.
#[derive(Clone, Debug)]
struct WaitingRow {
    /// Holds the row.
    passed_row: PassedRow,
    /// Names the function that passes the row if the candidates of the language name it.
    sender_name: Option<Arc<str>>,
}

/// Holds a file that gets rows from other code. Most files of a Ruby read are one, so it takes little room.
#[derive(Debug)]
pub struct ReceivingFile {
    /// Marks the file.
    pub file_id: FileId,
    /// Holds the file's packed facts, or nothing once the file gets no more checks.
    pub packed_facts: Box<[u8]>,
    /// Lists the variables of a template that its code reads in rising order, if the link has read the template already.
    pub read_variables: Option<Box<[FactId]>>,
    /// Lists the templates that the file renders, each once.
    pub rendered_files: Box<[FileId]>,
}

/// Holds what the checks of a file had.
#[derive(Debug, Default)]
struct FinishedChecks {
    /// Holds what got rows, with the class of the rows.
    known_destinations: HashSet<(RowDestination, TypeRef)>,
    /// Counts the checks.
    check_count: usize,
}

/// Holds one check of a file with the rows that it takes.
#[derive(Debug)]
pub struct RowCheck {
    /// Marks the file.
    pub file_id: FileId,
    /// Holds the file's packed facts.
    pub packed_facts: Box<[u8]>,
    /// Holds the rows.
    pub received_rows: ReceivedRows,
}

/// Holds the files that get rows and the rows that wait for them.
#[derive(Debug, Default)]
pub struct WaitingRows {
    /// Lists the files that get rows from other code in path order.
    receiving_files: Vec<ReceivingFile>,
    /// Holds what the finished checks of each file had.
    finished_checks: HashMap<FileId, FinishedChecks>,
    /// Holds every row that some code passes to a file.
    known_passed_rows: KnownPassedRows,
    /// Lists the new rows until `deliver_rows` gives each one to its file.
    undelivered_rows: VecDeque<WaitingRow>,
    /// Lists the rows that wait for each file, by the number of its finished checks and its id. A file with fewer
    /// checks comes first, so that the rows of the other files reach a file before it has had all of its checks.
    rows_by_file: BTreeMap<(usize, FileId), Vec<WaitingRow>>,
    /// Lists the files that need a check even if no code passes a row to them.
    unchecked_files: BTreeSet<FileId>,
    /// Lists the files with a documented parameter. Each one gets a last check after all others.
    documented_files: BTreeSet<FileId>,
    /// Counts the templates that the read has visited.
    visited_template_count: usize,
}

/// Holds the rows that some code passes to a file.
#[derive(Debug, Default)]
struct KnownPassedRows(HashSet<PassedRow>);

impl KnownPassedRows {
    /// Adds a row. Says whether it is new and the read has room for it.
    fn add_row(&mut self, passed_row: PassedRow) -> bool {
        self.0.len() < MAXIMUM_KNOWN_ROWS && self.0.insert(passed_row)
    }
}

impl WaitingRows {
    /// Keeps a file for the rows that other code passes to it. The files come in path order.
    pub fn keep_receiving_file(&mut self, receiving_file: ReceivingFile) {
        self.receiving_files.push(receiving_file);
    }

    /// Finds a kept file to change it.
    fn find_receiving_file_mut(&mut self, file_id: FileId) -> Option<&mut ReceivingFile> {
        let receiving_file_index = self.find_receiving_file_index(file_id)?;
        self.receiving_files.get_mut(receiving_file_index)
    }

    /// Finds the index of a kept file in the list.
    fn find_receiving_file_index(&self, file_id: FileId) -> Option<usize> {
        let receiving_file_index = self
            .receiving_files
            .binary_search_by_key(&file_id, |receiving_file| receiving_file.file_id);
        receiving_file_index.ok()
    }

    /// Marks a file that needs a check even if no code passes a row to it.
    pub fn add_unchecked_file(&mut self, file_id: FileId) {
        self.unchecked_files.insert(file_id);
    }

    /// Marks a file with a documented parameter, whose rows count by their declaration if no code passes some.
    pub fn add_documented_file(&mut self, file_id: FileId) {
        self.documented_files.insert(file_id);
    }

    /// Adds a row that some code passes to a file. The same kind of row counts once for each destination, no matter
    /// which function passes it.
    pub fn add_row(&mut self, passed_row: PassedRow, to_sender_name: impl FnOnce() -> Option<Arc<str>>) {
        if self.known_passed_rows.add_row(passed_row) {
            self.undelivered_rows.push_back(WaitingRow {
                passed_row,
                sender_name: to_sender_name(),
            });
        }
    }

    /// Adds what another thread found in later files before the first check. `to_own_relation_set` turns a
    /// set of loaded relations of the other thread into the same set of this thread.
    pub fn add_later_rows(&mut self, later_rows: Self, to_own_relation_set: impl Fn(RelationSetId) -> RelationSetId) {
        self.receiving_files.extend(later_rows.receiving_files);
        self.unchecked_files.extend(later_rows.unchecked_files);
        self.documented_files.extend(later_rows.documented_files);
        for WaitingRow {
            mut passed_row,
            sender_name,
        } in later_rows.undelivered_rows
        {
            let relation_set_id = &mut passed_row.value_type.relation_set_id;
            *relation_set_id = to_own_relation_set(*relation_set_id);
            self.add_row(passed_row, || sender_name);
        }
    }

    /// Returns the next file to check with rows, the one with the fewest checks first, then each unchecked file, and
    /// then each file with a documented parameter. The facts of a file that fails in its check never come back, so the
    /// file gets no other check.
    pub fn next_row_check(&mut self, link_index: &LinkIndex<'_>) -> Option<RowCheck> {
        self.deliver_rows(link_index);
        loop {
            let next_file_rows = self.rows_by_file.pop_first();
            let is_last_check = next_file_rows.is_none() && self.unchecked_files.is_empty();
            let (file_id, file_rows) = match next_file_rows {
                Some(((_, file_id), file_rows)) => (file_id, file_rows),
                None if is_last_check => (self.documented_files.pop_first()?, Vec::new()),
                None => (self.unchecked_files.pop_first()?, Vec::new()),
            };
            self.unchecked_files.remove(&file_id);

            // leave out a file that had all of its checks
            let packed_facts = self
                .find_receiving_file_mut(file_id)
                .map(|receiving_file| std::mem::take(&mut receiving_file.packed_facts));
            let Some(packed_facts) = packed_facts.filter(|packed_facts| !packed_facts.is_empty()) else {
                continue;
            };

            // let the rows that this check can't take wait for the next one
            let finished_checks = self.finished_checks.entry(file_id).or_default();
            let (received_rows, waiting_rows) = match is_last_check {
                true => (finished_checks.list_known_destinations(), Vec::new()),
                false => finished_checks.take_received_rows(file_rows),
            };
            if !waiting_rows.is_empty() {
                let next_check_count = finished_checks.check_count + 1;
                self.rows_by_file.insert((next_check_count, file_id), waiting_rows);
            }
            return Some(RowCheck {
                file_id,
                packed_facts,
                received_rows,
            });
        }
    }

    /// Keeps the facts of a checked file for its other rows.
    pub fn finish_check(&mut self, file_id: FileId, packed_facts: Box<[u8]>) {
        let finished_checks = self.finished_checks.entry(file_id).or_default();
        finished_checks.check_count += 1;

        // drop the facts after the last check
        if finished_checks.check_count < MAXIMUM_ROW_CHECKS
            && let Some(receiving_file) = self.find_receiving_file_mut(file_id)
        {
            receiving_file.packed_facts = packed_facts;
        }
    }

    /// Says whether one of the templates, or a template that they render, reads a variable. A template outside the read
    /// counts as one that reads the variable, and so does every template past the limit.
    pub fn is_variable_read(&mut self, template_files: Vec<FileId>, variable_name: FactId) -> bool {
        // count the given templates too, because thousands of queries can name the same templates
        self.visited_template_count += template_files.len();
        if self.visited_template_count >= MAXIMUM_VISITED_TEMPLATES {
            return true;
        }

        // look through one template after another
        let mut known_templates: HashSet<FileId> = template_files.iter().copied().collect();
        let mut waiting_templates = template_files;
        while let Some(file_id) = waiting_templates.pop() {
            let is_over_limit = self.visited_template_count >= MAXIMUM_VISITED_TEMPLATES;
            let Some(receiving_file_index) = self.find_receiving_file_index(file_id).filter(|_| !is_over_limit) else {
                return true;
            };

            // stop at the first template that reads the variable
            let receiving_file = &self.receiving_files[receiving_file_index];
            if receiving_file.reads_row(RowDestination::Variable(variable_name)) {
                return true;
            }

            // go on with the templates that this one renders
            self.visited_template_count += receiving_file.rendered_files.len() + 1;
            let rendered_files = receiving_file.rendered_files.iter().copied();
            waiting_templates.extend(rendered_files.filter(|rendered_file| known_templates.insert(*rendered_file)));
        }
        false
    }

    /// Gives each row to its file if the file reads it. A template shares some of its variables with the templates that
    /// it renders.
    fn deliver_rows(&mut self, link_index: &LinkIndex<'_>) {
        while let Some(undelivered_row) = self.undelivered_rows.pop_front() {
            let passed_row = undelivered_row.passed_row;
            let Some(receiving_file_index) = self.find_receiving_file_index(passed_row.file_id) else {
                continue;
            };
            let receiving_file = &self.receiving_files[receiving_file_index];

            // pass a shared variable on
            if is_shared_variable(link_index, passed_row.row_destination)
                && self.visited_template_count < MAXIMUM_VISITED_TEMPLATES
            {
                self.visited_template_count += receiving_file.rendered_files.len();
                for rendered_file in &receiving_file.rendered_files {
                    let shared_row = PassedRow {
                        file_id: *rendered_file,
                        ..passed_row
                    };
                    if self.known_passed_rows.add_row(shared_row) {
                        self.undelivered_rows.push_back(WaitingRow {
                            passed_row: shared_row,
                            sender_name: undelivered_row.sender_name.clone(),
                        });
                    }
                }
            }

            // drop a variable that the template never reads
            if !receiving_file.reads_row(passed_row.row_destination) {
                continue;
            }

            // order the file by the checks that it had
            let finished_checks = self.finished_checks.get(&passed_row.file_id);
            let check_count = finished_checks.map_or(0, |finished_checks| finished_checks.check_count);
            let next_check_key = (check_count, passed_row.file_id);
            let file_rows = self.rows_by_file.entry(next_check_key).or_default();
            file_rows.push(undelivered_row);
        }
    }
}

impl FinishedChecks {
    /// Takes at most one kind of row for each destination and returns the rows that wait for the next check. An early
    /// check takes the rows of one sender. A late one also takes the new rows of the other senders and then names no
    /// sender.
    fn take_received_rows(&mut self, file_rows: Vec<WaitingRow>) -> (ReceivedRows, Vec<WaitingRow>) {
        let sender_name = self.choose_sender(&file_rows);
        let mut received_rows = ReceivedRows {
            sender_name: sender_name.clone(),
            ..ReceivedRows::default()
        };
        let mut waiting_rows = Vec::new();

        // give each destination one kind of row, and let the other rows wait
        for waiting_row in file_rows {
            let PassedRow {
                row_destination,
                value_type,
                ..
            } = waiting_row.passed_row;

            // let a late check take a new row of any sender
            let has_same_sender = waiting_row.sender_name == sender_name;
            let can_take_row =
                has_same_sender || self.check_count >= SINGLE_SENDER_CHECKS && self.is_new_row(&waiting_row);

            // take the row unless its destination has one already
            match received_rows.row_types.entry(row_destination) {
                Entry::Vacant(row_entry) if can_take_row => {
                    row_entry.insert(value_type);
                    if !has_same_sender {
                        received_rows.sender_name = None;
                    }
                }
                _ => waiting_rows.push(waiting_row),
            }
        }

        // remember what got rows
        let row_types = received_rows.row_types.iter();
        let new_destinations = row_types.map(|(row_destination, value_type)| (*row_destination, value_type.class));
        self.known_destinations.extend(new_destinations);
        (received_rows, waiting_rows)
    }

    /// Returns the rows of the last check. What had rows in another check brings every relation here, so that it gives no
    /// second candidate.
    fn list_known_destinations(&self) -> ReceivedRows {
        let loaded_row_type = ValueType {
            relation_set_id: ALL_RELATIONS_LOADED,
            ..ValueType::UNKNOWN
        };
        let known_destinations = self.known_destinations.iter();
        ReceivedRows {
            row_types: known_destinations
                .map(|(row_destination, _)| (*row_destination, loaded_row_type))
                .collect(),
            sender_name: None,
            is_last_check: true,
        }
    }

    /// Returns the sender with the most new rows, or the first one of several.
    fn choose_sender(&self, file_rows: &[WaitingRow]) -> Option<Arc<str>> {
        let mut new_row_counts: HashMap<Option<&str>, usize> = HashMap::new();
        for waiting_row in file_rows.iter().filter(|waiting_row| self.is_new_row(waiting_row)) {
            *new_row_counts.entry(waiting_row.sender_name.as_deref()).or_default() += 1;
        }

        // find the sender by the highest count. the count is zero if no row is new
        let highest_count = new_row_counts.values().copied().max().unwrap_or_default();
        let mut sender_names = file_rows.iter().map(|waiting_row| &waiting_row.sender_name);
        let chosen_sender_name = sender_names.find(|sender_name| {
            new_row_counts.get(&sender_name.as_deref()).copied().unwrap_or_default() == highest_count
        });
        chosen_sender_name.cloned().flatten()
    }

    /// Says whether no check had a row of this class for the same destination.
    fn is_new_row(&self, waiting_row: &WaitingRow) -> bool {
        let passed_row = &waiting_row.passed_row;
        !self
            .known_destinations
            .contains(&(passed_row.row_destination, passed_row.value_type.class))
    }
}

impl ReceivingFile {
    /// Says whether the code of the file reads what it gets.
    fn reads_row(&self, row_destination: RowDestination) -> bool {
        match (&self.read_variables, row_destination) {
            (Some(read_variables), RowDestination::Variable(variable_name)) => {
                read_variables.binary_search(&variable_name).is_ok()
            }
            _ => true,
        }
    }
}

/// Says whether a template shares a variable with the templates that it renders.
fn is_shared_variable(link_index: &LinkIndex<'_>, row_destination: RowDestination) -> bool {
    let RowDestination::Variable(variable_name) = row_destination else {
        return false;
    };
    let shared_variable_start = link_index.language_data.shared_variable_start;
    shared_variable_start
        .is_some_and(|variable_start| link_index.name_table.text(variable_name).starts_with(variable_start))
}
