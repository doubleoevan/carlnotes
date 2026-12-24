//! Resolves what the functions of a read return and what its properties and constants hold. A value can depend on one
//! of a later file, so the files that still wait for another one are read again in rounds.

use crate::name_table::{FactId, NO_FACT};
use crate::php_syntax::declared_names::FileId;
use crate::php_syntax::facts::{DeclaredType, PhpFileFacts, PhpFunction, PhpProperty, to_fact_id};
use crate::php_syntax::known_values::{KnownValue, KnownValueReader};
use crate::php_syntax::link_index::{FileValues, LinkIndex, LinkedFile};
use crate::php_syntax::loaded_relations::ALL_RELATIONS_LOADED;
use crate::php_syntax::name_roles::ClassRoles;
use crate::php_syntax::php_reader::MAXIMUM_RETURNED_VALUES;
use crate::php_syntax::value_types::{ValueKind, ValueType};
use crate::php_syntax::value_typing::FileTyping;

/// Limits the rounds. A value that still waits in the last one keeps its declared type alone.
const MAXIMUM_VALUE_ROUNDS: usize = 4;

/// Resolves the values of every file. `read_declarations` reads a file's declarations by its index in the path order.
pub fn resolve_values(
    link_index: &mut LinkIndex<'_>,
    file_count: usize,
    read_declarations: impl Fn(FileId) -> PhpFileFacts,
) {
    let mut waiting_files: Vec<FileId> = (0..to_fact_id(file_count)).collect();
    for round_number in 1..=MAXIMUM_VALUE_ROUNDS {
        let is_last_round = round_number == MAXIMUM_VALUE_ROUNDS;
        waiting_files.retain(|file_id| {
            let Some(linked_file) = link_index.linked_file(*file_id) else {
                return false;
            };

            // read the values of the file, and whether one of them waits for another value
            let file_facts = read_declarations(*file_id);
            let value_reader = ValueReader::new(link_index, linked_file, &file_facts, is_last_round);
            let (file_values, has_waiting_value) = value_reader.read_values();

            // keep the values for the files that follow
            link_index.set_file_values(file_values);
            has_waiting_value
        });
        if waiting_files.is_empty() {
            return;
        }
    }
}

/// Reads the values that the declarations of one file hold.
struct ValueReader<'link, 'read> {
    /// Types the file's values.
    file_typing: FileTyping<'link, 'read>,
    /// Reads the file's texts.
    known_value_reader: KnownValueReader<'link, 'read>,
    /// Says whether a value can no longer wait for another one.
    is_last_round: bool,
    /// Says whether a value waits for another one.
    has_waiting_value: bool,
}

impl<'link, 'read> ValueReader<'link, 'read> {
    /// Types the values of a file.
    fn new(
        link_index: &'link LinkIndex<'read>,
        linked_file: LinkedFile<'read>,
        file_facts: &'link PhpFileFacts,
        is_last_round: bool,
    ) -> Self {
        Self {
            file_typing: FileTyping::new(link_index, linked_file, file_facts),
            known_value_reader: KnownValueReader::new(link_index, linked_file, file_facts),
            is_last_round,
            has_waiting_value: false,
        }
    }

    /// Reads the results, the properties and the constants in the order of the index. Says whether one of them waits.
    fn read_values(mut self) -> (FileValues, bool) {
        let (link_index, linked_file) = (self.file_typing.link_index, self.file_typing.linked_file);
        let file_facts = self.file_typing.file_facts;
        let mut file_values = FileValues::default();

        // read the functions in the order of the index
        for (function_id, function_index) in
            (linked_file.first_function_id..).zip(link_index.order_functions(file_facts))
        {
            let php_function = &file_facts.functions[function_index as usize];
            let result_type = self.read_returned_type(php_function);

            // keep the type of the result and whether the result is fixed
            file_values
                .results
                .push((function_id, result_type, self.is_fixed_result(php_function)));
        }

        // read the constants
        for (constant_id, constant_index) in
            (linked_file.first_constant_id..).zip(LinkIndex::order_constants(file_facts))
        {
            let constant_value = file_facts.constants[constant_index as usize].value;
            let known_value = self.read_known_value(&[constant_value]);
            file_values.constants.push((constant_id, known_value));
        }

        // read the properties
        for (property_id, property_index) in
            (linked_file.first_property_id..).zip(LinkIndex::order_properties(file_facts))
        {
            let (value_type, has_fixed_value) = self.read_property(&file_facts.properties[property_index as usize]);
            file_values.properties.push((property_id, value_type, has_fixed_value));
        }
        (file_values, self.has_waiting_value)
    }

    /// Reads the type that a function returns, from its declaration and from each returned value.
    fn read_returned_type(&mut self, php_function: &PhpFunction) -> ValueType {
        let declared_type = self.type_declaration(php_function.return_type);
        let declared_roles = self.file_typing.link_index.class_roles(declared_type.class);
        let declared_row_kind = match declared_type.kind {
            ValueKind::Row | ValueKind::Rows => Some(declared_type.kind),
            _ => declared_roles.has(ClassRoles::COLLECTION).then_some(ValueKind::Rows),
        };

        // join the declared type with the type of each returned value
        let mut result_type = declared_type;
        for returned_value in &php_function.returned_values {
            let mut returned_type = self.resolve_type(self.file_typing.type_returned_value(*returned_value));

            // take the rows that a function declares, because it has run its query even if nothing names the method
            // that runs it
            if let Some(row_kind) = declared_row_kind.filter(|_| returned_type.is_query()) {
                returned_type = returned_type.to_rows(row_kind);
            }
            result_type = self.file_typing.join_types(result_type, returned_type);
        }
        result_type
    }

    /// Says whether a function returns a number or fixed values alone.
    fn is_fixed_result(&mut self, php_function: &PhpFunction) -> bool {
        // count the values as fixed only below the limit of returned values, because a function at the limit can return
        // another one too
        let returned_values = &php_function.returned_values;
        let has_every_value = returned_values.len() < MAXIMUM_RETURNED_VALUES;
        php_function.return_type.is_number || (has_every_value && self.read_known_value(returned_values).is_fixed())
    }

    /// Reads the type of a property and says whether its value is fixed. A number holds no text that can change.
    fn read_property(&mut self, php_property: &PhpProperty) -> (ValueType, Option<bool>) {
        let declared_type = self.type_declaration(php_property.declared_type);

        // join the declared type with the one of each value that the class gives the property
        let mut value_type = declared_type;
        let mut given_values = vec![php_property.default_value, php_property.assigned_value];
        given_values.retain(|given_value| *given_value != NO_FACT);
        for given_value in &given_values {
            let assigned_type = self.resolve_type(self.file_typing.value_type(*given_value));
            value_type = self.file_typing.join_types(value_type, assigned_type);
        }

        // count every relation as loaded for rows that another statement replaces, because they can bring any
        if php_property.is_reassigned && value_type.holds_rows() {
            value_type.relation_set_id = ALL_RELATIONS_LOADED;
        }

        // count a property that another statement changes as one that can hold any value
        let is_property_changed =
            php_property.is_reassigned || php_property.has_added_items || self.is_open_to_change(php_property);
        let has_fixed_value = match php_property.declared_type.is_number || is_property_changed {
            true => Some(php_property.declared_type.is_number),
            false => match self.read_known_value(&given_values) {
                KnownValue::Pending => None,
                known_value => Some(known_value.is_fixed()),
            },
        };
        (value_type, has_fixed_value)
    }

    /// Says whether code that the reader does not follow can change a property. Only a Security check has to know it,
    /// because a visitor can choose what such code writes. The other checks go by the values that the class shows.
    fn is_open_to_change(&self, php_property: &PhpProperty) -> bool {
        let link_index = self.file_typing.link_index;
        let own_type = self.file_typing.file_facts.types.get(php_property.owner as usize);
        let Some(own_type) = own_type.filter(|_| link_index.linked_rules.security_lists.is_some()) else {
            return false;
        };

        // look for a statement of the type that sets it on another object, or that can set any property
        if php_property.is_set_on_other_object || own_type.can_write_any_property {
            return true;
        }

        // look for code outside the type that can write the property, and for a browser that can set it
        let linked_type = link_index.linked_type(self.file_typing.linked_file.first_type_id + php_property.owner);
        let is_in_browser = linked_type.is_some_and(|linked_type| linked_type.roles.has(ClassRoles::BROWSER_COMPONENT));
        php_property.is_writable_outside && (is_in_browser || link_index.is_changed_property(php_property.name))
    }

    /// Returns the type that a declaration of the file gives a value.
    fn type_declaration(&self, declared_type: DeclaredType) -> ValueType {
        let linked_file = self.file_typing.linked_file;
        self.file_typing.link_index.type_declaration(linked_file, declared_type)
    }

    /// Reads a value that is one of several and keeps the file waiting if it needs one that is not known yet. No value
    /// at all is unknown.
    fn read_known_value(&mut self, given_values: &[FactId]) -> KnownValue {
        let read_values = given_values
            .iter()
            .map(|given_value| self.known_value_reader.read_known_value(*given_value));
        let known_value = read_values.reduce(KnownValue::join_choices).unwrap_or_default();
        if known_value != KnownValue::Pending {
            return known_value;
        }

        // wait for the next round, but not in the last one
        self.has_waiting_value = true;
        if self.is_last_round {
            KnownValue::Unknown
        } else {
            KnownValue::Pending
        }
    }

    /// Returns a type and keeps the file waiting if the type needs one that is not known yet.
    fn resolve_type(&mut self, value_type: ValueType) -> ValueType {
        if value_type.kind != ValueKind::Pending {
            return value_type;
        }

        // wait for the next round, but not in the last one
        self.has_waiting_value = true;
        if self.is_last_round {
            ValueType::UNKNOWN
        } else {
            value_type
        }
    }
}
