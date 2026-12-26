//! Builds a file's facts while the reader walks the file's tree.

// the values of the known and the joined texts, of the variables at the walk's position, and the ones that every
// language makes in the same way
pub mod texts;
pub mod values;
pub mod variables;

use std::borrow::Cow;
use std::collections::{HashMap, HashSet};

use crate::syntax_tree::BUILT_TEXT_RATIO;
use crate::untyped_languages::facts::{
    ContextFact, ContextKind, DeclaredType, EMPTY_LIST, Expression, FactId, FileFacts, MAXIMUM_EXPRESSIONS,
    MAXIMUM_OPERATIONS, NO_FACT, OperationFact, PropertyFact, UNKNOWN_EXPRESSION, to_fact_id,
};

/// Limits the bytes of a name. Many operations can repeat one name, so a longer one reads as an empty name.
pub const MAXIMUM_NAME_BYTES: usize = 512;

/// Reserves this multiple of the file's bytes for the names that the code writes out itself, such as a class after its
/// namespace. The files of public apps use at most 2.5 times their bytes.
const WRITTEN_NAME_RATIO: usize = 4;

/// Says how request data is a part of a value. A later kind says more.
#[derive(Clone, Copy, Debug, Default, Eq, Ord, PartialEq, PartialOrd)]
enum RequestPart {
    /// Marks a value with no request data. What a method returns counts too, because only the link knows it.
    #[default]
    None,
    /// Marks what is made from request data, as `nl2br($_POST['note'])` and an item of `$_POST['notes']` are.
    Processed,
    /// Marks request data itself, and a text or a choice with such a part.
    Plain,
}

/// Builds one file's facts.
pub struct FactBuilder<'source> {
    /// Holds the facts so far.
    pub file_facts: FileFacts,
    /// Lists the names of the facts by their indexes.
    pub name_texts: Vec<Cow<'source, str>>,
    /// Marks the loop, the closure or the counting condition around the walk's position.
    pub current_context: FactId,
    /// Marks the function around the walk's position.
    pub current_function: FactId,
    /// Finds the index of a name.
    name_ids: HashMap<Cow<'source, str>, FactId>,
    /// Finds the value of an expression that the file keeps once, such as a text or a class name.
    shared_expressions: HashMap<Expression, FactId>,
    /// Says for each value how request data is a part of it.
    request_parts: Vec<RequestPart>,
    /// Holds the text of each query so far, by the query's value.
    query_texts: HashMap<FactId, String>,
    /// Counts the bytes of the texts that were read as queries.
    query_bytes: usize,
    /// Counts the bytes that the names which the reader builds can still take.
    remaining_name_bytes: usize,
    /// Counts the bytes that stay free for the names that the code writes out itself.
    reserved_name_bytes: usize,
    /// Marks the one value of every text that keeps nothing but a part that can change, once the file has such a text.
    changing_text: FactId,
    /// Holds the classes that the facts already list.
    listed_class_names: HashSet<FactId>,
    /// Holds the names that the facts already list as changed properties.
    listed_property_names: HashSet<FactId>,
    /// Finds a property by its type and its name.
    property_indexes: HashMap<(FactId, FactId), usize>,
    /// Holds the type and the name of each property that the code set on another object before the type declared it.
    changes_before_declaration: HashSet<(FactId, FactId)>,
    /// Holds the type and the name of each property that the code checked before the type declared it.
    checks_before_declaration: HashSet<(FactId, FactId)>,
}

impl<'source> FactBuilder<'source> {
    /// Starts a file's facts outside every loop and every function.
    pub fn new(source_text: &str) -> Self {
        let file_facts = FileFacts::default();
        Self {
            request_parts: vec![RequestPart::None; file_facts.expressions.len()],
            file_facts,
            name_texts: Vec::new(),
            current_context: NO_FACT,
            current_function: NO_FACT,
            name_ids: HashMap::new(),
            shared_expressions: HashMap::new(),
            query_texts: HashMap::new(),
            query_bytes: 0,
            remaining_name_bytes: source_text.len() * BUILT_TEXT_RATIO,
            reserved_name_bytes: source_text.len() * WRITTEN_NAME_RATIO,
            changing_text: NO_FACT,
            listed_class_names: HashSet::new(),
            listed_property_names: HashSet::new(),
            property_indexes: HashMap::new(),
            changes_before_declaration: HashSet::new(),
            checks_before_declaration: HashSet::new(),
        }
    }

    /// Returns the index of a name and adds a new name.
    pub fn intern(&mut self, name_text: impl Into<Cow<'source, str>>) -> FactId {
        let mut name_text = name_text.into();
        if name_text.len() > MAXIMUM_NAME_BYTES {
            name_text = Cow::from("");
        }

        // return the index of a known name, which takes no more bytes
        if let Some(name_id) = self.name_ids.get(&name_text) {
            return *name_id;
        }

        // count the bytes of a full name, which is longer than what the file writes. past the limit it reads as an
        // empty name
        if let Cow::Owned(built_name) = &name_text {
            let Some(remaining_bytes) = self.remaining_name_bytes.checked_sub(built_name.len()) else {
                return self.intern("");
            };
            self.remaining_name_bytes = remaining_bytes;
        }

        // give a new name the next index
        let name_id = to_fact_id(self.name_texts.len());
        self.name_texts.push(name_text.clone());
        self.name_ids.insert(name_text, name_id);
        name_id
    }

    /// Says whether names that the code does not write out still fit, such as the ones of an enum's methods.
    pub fn has_name_room(&self, name_bytes: usize) -> bool {
        name_bytes.saturating_add(self.reserved_name_bytes) <= self.remaining_name_bytes
    }

    /// Returns a name.
    pub fn name_text(&self, name_id: FactId) -> &str {
        self.name_texts.get(name_id as usize).map_or("", |name_text| name_text)
    }

    /// Adds a value. A file past its limit gets the unknown value.
    pub fn add_expression(&mut self, new_expression: Expression) -> FactId {
        if self.file_facts.expressions.len() >= MAXIMUM_EXPRESSIONS {
            self.file_facts.has_left_out_facts = true;
            return UNKNOWN_EXPRESSION;
        }

        // mark the value now, because its parts stand before it
        self.request_parts.push(self.to_request_part(new_expression));
        self.file_facts.expressions.push(new_expression);
        to_fact_id(self.file_facts.expressions.len() - 1)
    }

    /// Returns the one value that the file keeps for an expression, such as a text or a class name.
    pub fn share_expression(&mut self, shared_expression: Expression) -> FactId {
        if let Some(expression_id) = self.shared_expressions.get(&shared_expression) {
            return *expression_id;
        }
        let expression_id = self.add_expression(shared_expression);
        self.shared_expressions.insert(shared_expression, expression_id);
        expression_id
    }

    /// Adds a call, a creation or a read at a line.
    pub fn add_operation(&mut self, expression_id: FactId, operation_line: u32) {
        if expression_id == UNKNOWN_EXPRESSION {
            return;
        }
        if self.file_facts.operations.len() >= MAXIMUM_OPERATIONS {
            self.file_facts.has_left_out_facts = true;
            return;
        }

        // keep the operation with the code around it
        self.file_facts.operations.push(OperationFact {
            expression: expression_id,
            line: operation_line,
            context: self.current_context,
            function: self.current_function,
        });
    }

    /// Lists a class that the code names.
    pub fn add_class_name(&mut self, class_name: FactId) {
        if class_name != NO_FACT && self.listed_class_names.insert(class_name) {
            self.file_facts.class_names.push(class_name);
        }
    }

    /// Adds a property and returns its index. The code before a declaration can already assign it.
    pub fn add_property(&mut self, property_fact: PropertyFact) -> FactId {
        let file_properties = &mut self.file_facts.properties;
        let property_key = (property_fact.owner, property_fact.name);

        // add a property that no code before it assigned
        let known_index = self.property_indexes.get(&property_key).copied();
        let Some(known_property) = known_index.map(|property_index| &mut file_properties[property_index]) else {
            self.property_indexes.insert(property_key, file_properties.len());
            let is_set_on_other_object = self.changes_before_declaration.contains(&property_key);
            let has_checked_value = self.checks_before_declaration.contains(&property_key);
            file_properties.push(PropertyFact {
                is_set_on_other_object,
                has_checked_value,
                ..property_fact
            });
            return to_fact_id(file_properties.len() - 1);
        };

        // keep the assigned value beside what the declaration says
        known_property.declared_type = property_fact.declared_type;
        known_property.default_value = property_fact.default_value;
        known_property.is_writable_outside = property_fact.is_writable_outside;
        known_index.map_or(NO_FACT, to_fact_id)
    }

    /// Returns the value that the code has assigned to a property of a type so far.
    pub fn find_assigned_value(&self, owner_type: FactId, property_name: FactId) -> Option<FactId> {
        let property_index = self.property_indexes.get(&(owner_type, property_name))?;
        let assigned_value = self.file_facts.properties[*property_index].assigned_value;
        (assigned_value != NO_FACT).then_some(assigned_value)
    }

    /// Keeps the value that the code assigns to a property of its own object or class.
    pub fn assign_property(&mut self, owner_type: FactId, property_name: FactId, assigned_value: FactId) {
        let known_property = self.find_property(owner_type, property_name);
        known_property.is_reassigned |= known_property.assigned_value != NO_FACT;
        self.keep_assigned_value(owner_type, property_name, assigned_value);
    }

    /// Keeps the list that a property holds after the code added an item to it.
    pub fn append_to_property(&mut self, owner_type: FactId, property_name: FactId, changed_list: FactId) {
        self.find_property(owner_type, property_name).has_added_items = true;
        self.keep_assigned_value(owner_type, property_name, changed_list);
    }

    /// Lists a property that the code sets on an object or a class other than its own.
    pub fn add_changed_property(&mut self, property_name: FactId) {
        if self.listed_property_names.insert(property_name) {
            self.file_facts.changed_property_names.push(property_name);
        }
    }

    /// Marks a property that the code sets on another object, which can be one of the same type.
    pub fn mark_set_on_other_object(&mut self, owner_type: FactId, property_name: FactId) {
        // keep the name of a property that the type has not declared so far. most are of an object of another type
        let Some(property_index) = self.property_indexes.get(&(owner_type, property_name)) else {
            self.changes_before_declaration.insert((owner_type, property_name));
            return;
        };
        self.file_facts.properties[*property_index].is_set_on_other_object = true;
    }

    /// Marks a property that the code compares with known values. The type can declare it below, or a parent can.
    pub fn mark_checked_property(&mut self, owner_type: FactId, property_name: FactId) {
        let property_key = (owner_type, property_name);
        match self.property_indexes.get(&property_key) {
            Some(property_index) => self.file_facts.properties[*property_index].has_checked_value = true,
            None => {
                self.checks_before_declaration.insert(property_key);
            }
        }
    }

    /// Keeps an assigned value unless the property has one already. A fixed value such as null and an empty list say
    /// less than the value that replaces them.
    fn keep_assigned_value(&mut self, owner_type: FactId, property_name: FactId, assigned_value: FactId) {
        let earlier_value = self.find_property(owner_type, property_name).assigned_value;
        let can_replace_value = matches!(
            self.file_facts.expression(earlier_value),
            Expression::Unknown | Expression::Constant | Expression::Array(EMPTY_LIST)
        );
        if can_replace_value {
            self.find_property(owner_type, property_name).assigned_value = assigned_value;
        }
    }

    /// Finds a property that the code changes.
    fn find_property(&mut self, owner_type: FactId, property_name: FactId) -> &mut PropertyFact {
        // add a property with no declaration. it belongs to a parent, or to an object that takes any property
        if !self.property_indexes.contains_key(&(owner_type, property_name)) {
            self.add_property(PropertyFact {
                name: property_name,
                owner: owner_type,
                declared_type: DeclaredType::NONE,
                default_value: NO_FACT,
                assigned_value: NO_FACT,
                is_reassigned: false,
                has_added_items: false,
                is_set_on_other_object: false,
                is_writable_outside: true,
                has_checked_value: false,
            });
        }
        &mut self.file_facts.properties[self.property_indexes[&(owner_type, property_name)]]
    }

    /// Says whether a loop repeats the code at the walk's position.
    pub fn is_in_loop(&self) -> bool {
        let mut context_id = self.current_context;
        while let Some(context_fact) = self.file_facts.contexts.get(context_id as usize) {
            match context_fact.kind {
                ContextKind::ItemLoop | ContextKind::ConditionLoop => return true,
                ContextKind::Closure => return false,
                ContextKind::Batch => context_id = context_fact.parent,
            }
        }
        false
    }

    /// Tells the closures among a call's arguments which call receives them. A closure can sit in an array.
    pub fn set_closure_call(&mut self, argument_list: FactId, call_value: FactId) {
        let argument_values = self.file_facts.list_values(argument_list).to_vec();
        for (argument_index, argument_value) in argument_values.into_iter().enumerate() {
            let closure_or_array = match self.file_facts.expression(argument_value) {
                Expression::NamedArgument { argument_value, .. } => argument_value,
                _ => argument_value,
            };

            // take the closure itself or each closure of the array
            let closure_values = match self.file_facts.expression(closure_or_array) {
                Expression::Array(item_list) => self.file_facts.list_values(item_list).to_vec(),
                _ => vec![closure_or_array],
            };

            // go through the values that are a closure
            for closure_value in closure_values {
                let Expression::Closure(context_id) = self.file_facts.expression(closure_value) else {
                    continue;
                };

                // write the call and the argument's index into the closure's context
                let closure_context = &mut self.file_facts.contexts[context_id as usize];
                closure_context.list_or_call = call_value;
                closure_context.argument_index = to_fact_id(argument_index);
            }
        }
    }

    /// Says whether a value can be request data, or a text with such a part, with no function around it.
    pub fn holds_request_value(&self, checked_value: FactId) -> bool {
        self.request_part(checked_value) == RequestPart::Plain
    }

    /// Says whether a value is request data or made from it. The link knows what each function returns.
    pub fn uses_request_value(&self, checked_value: FactId) -> bool {
        self.request_part(checked_value) != RequestPart::None
    }

    /// Returns how request data is a part of a value.
    fn request_part(&self, checked_value: FactId) -> RequestPart {
        self.request_parts
            .get(checked_value as usize)
            .copied()
            .unwrap_or_default()
    }

    /// Finds out how request data is a part of a new value.
    fn to_request_part(&self, new_expression: Expression) -> RequestPart {
        // take the part that says the most
        let mut inner_part = RequestPart::None;
        self.file_facts.visit_inner_values(new_expression, &mut |inner_value| {
            inner_part = inner_part.max(self.request_part(inner_value));
        });
        match new_expression {
            Expression::RequestValue { .. } => RequestPart::Plain,
            Expression::Choice(_) | Expression::Joined(_) => inner_part,
            Expression::Call { .. } | Expression::New { .. } => RequestPart::None,
            _ => inner_part.min(RequestPart::Processed),
        }
    }

    /// Opens a loop, a closure or a counting condition around the code that follows.
    pub fn open_context(&mut self, context_kind: ContextKind, context_subject: FactId) -> FactId {
        let context_id = to_fact_id(self.file_facts.contexts.len());
        self.file_facts.contexts.push(ContextFact {
            kind: context_kind,
            parent: self.current_context,
            list_or_call: context_subject,
            argument_index: 0,
            returned_value: UNKNOWN_EXPRESSION,
        });
        self.current_context = context_id;
        context_id
    }
}
