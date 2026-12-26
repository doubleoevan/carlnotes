//! Lists the instance variables that an action of a controller leaves to its template: the ones that it sets itself, and
//! the ones that its filters, its parents and its modules set.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::rc::Rc;

use super::passed_arguments::to_passed_type;
use super::route_links::{find_call_option, read_text_or_symbol};
use super::ruby_declarations::PROPERTY_SIGN;
use crate::name_table::{FactId, NO_FACT};
use crate::type_ref::TypeRef;
use crate::untyped_languages::facts::{AttributeFact, AttributeTarget, Expression, FileFacts, to_fact_id};
use crate::untyped_languages::linked_language::TemplateValue;
use crate::untyped_languages::name_roles::ClassRoles;
use crate::untyped_languages::value_types::ValueType;
use crate::untyped_languages::value_typing::FileTyping;

/// Limits the variables that one template gets.
pub(super) const MAXIMUM_TEMPLATE_VARIABLES: usize = 256;

/// Limits the methods that one class runs before its actions.
const MAXIMUM_FILTERS: usize = 256;

/// Lists the ends of the calls whose methods run before an action.
const FILTER_ENDS: [&str; 3] = ["around_action", "before_action", "before_filter"];

/// Names the method of Ransack that returns the search of a form. A page shows the form, and `result` finds the rows.
const SEARCH_METHOD: &str = "ransack";

/// Lists the names and the types of the variables that a template gets.
pub(super) type TemplateVariables = Vec<(FactId, ValueType)>;

/// Holds an instance variable that a function of the file sets.
#[derive(Clone, Copy, Debug)]
struct SetVariable {
    /// Marks the function by its index in the file.
    function_index: FactId,
    /// Marks the type around the function, or none.
    owner_type: FactId,
    /// Names the variable.
    variable_name: FactId,
    /// Marks the value at the end of the function.
    last_value: FactId,
}

/// Holds a function that runs before the actions of its class.
#[derive(Debug)]
struct ActionFilter<'link> {
    /// Marks the function by its index in the file.
    function_index: FactId,
    /// Names the actions that it runs before, if the call names them.
    included_actions: Option<Rc<HashSet<&'link str>>>,
    /// Names the actions that run without it, if the call names them.
    excluded_actions: Option<Rc<HashSet<&'link str>>>,
}

/// Holds what the functions of one class set, and which of them run before an action.
#[derive(Debug, Default)]
struct ClassVariables<'link> {
    /// Lists the variables of each function that sets some.
    function_variables: BTreeMap<FactId, Vec<SetVariable>>,
    /// Lists the filters in the order of their calls.
    action_filters: Vec<ActionFilter<'link>>,
}

/// Lists the instance variables that the functions of one file leave to their templates.
pub(super) struct ActionVariables<'typing, 'link, 'read> {
    /// Types the file's values.
    file_typing: &'typing FileTyping<'link, 'read>,
    /// Holds what each class of the file sets, once some template asks for it. Code outside every class has `NO_FACT`.
    class_variables: Option<HashMap<FactId, ClassVariables<'link>>>,
    /// Holds what each class leaves to all of its templates.
    shared_variables: HashMap<FactId, Rc<TemplateVariables>>,
    /// Holds the variables of each function that renders a template.
    function_variables: HashMap<FactId, Rc<TemplateVariables>>,
}

impl<'typing, 'link, 'read> ActionVariables<'typing, 'link, 'read> {
    /// Starts with a file that no template asks for.
    pub(super) fn new(file_typing: &'typing FileTyping<'link, 'read>) -> Self {
        Self {
            file_typing,
            class_variables: None,
            shared_variables: HashMap::new(),
            function_variables: HashMap::new(),
        }
    }

    /// Lists the instance variables that hold a value when a function renders its template.
    pub(super) fn list_function_variables(&mut self, function_index: FactId) -> Rc<TemplateVariables> {
        if let Some(function_variables) = self.function_variables.get(&function_index) {
            return Rc::clone(function_variables);
        }

        // find the name of the action
        let file_typing = self.file_typing;
        let function_fact = file_typing.file_facts.functions.get(function_index as usize);
        let action_name = function_fact.map_or("", |function_fact| {
            file_typing.link_index.name_table.text(function_fact.name)
        });

        // list what the action, its filters and its class leave to the template
        let owner_type = file_typing.find_outer_type(function_index);
        let function_variables = Rc::new(self.list_action_variables(owner_type, function_index, action_name));
        self.function_variables
            .insert(function_index, Rc::clone(&function_variables));
        function_variables
    }

    /// Lists the instance variables of an action. The first value of a name counts: what the action sets itself, then
    /// what its filters set, the last filter first, then what its class leaves to every template. An action that a type
    /// of the file gets from a parent has `NO_FACT` as its index.
    pub(super) fn list_action_variables(
        &mut self,
        owner_type: FactId,
        function_index: FactId,
        action_name: &str,
    ) -> TemplateVariables {
        let file_typing = self.file_typing;
        let shared_variables = self.list_shared_variables(owner_type);
        let class_variables = self.read_class_variables().get(&owner_type);

        // read the filters from the last one back
        let filter_functions = class_variables
            .into_iter()
            .flat_map(|class_variables| class_variables.list_filter_functions(action_name));
        let setting_functions = [function_index].into_iter().chain(filter_functions);
        let set_variables = setting_functions
            .filter_map(|setting_function| class_variables?.function_variables.get(&setting_function))
            .flatten();

        // type the last value of each variable
        let set_variables = set_variables.map(|set_variable| {
            let variable_type = to_passed_type(file_typing, set_variable.last_value);
            (set_variable.variable_name, variable_type)
        });
        keep_first_variable_values(set_variables.chain(shared_variables.iter().copied()))
    }

    /// Lists the variables that a class leaves to every template: the ones that only one of its functions sets, and then
    /// those of its parents and its modules. A variable that several functions of the class set is left out, because
    /// nothing says which one runs.
    fn list_shared_variables(&mut self, owner_type: FactId) -> Rc<TemplateVariables> {
        if let Some(shared_variables) = self.shared_variables.get(&owner_type) {
            return Rc::clone(shared_variables);
        }

        // list what each function of the class sets
        let file_typing = self.file_typing;
        let class_variables = self.read_class_variables().get(&owner_type);
        let list_class_variables = || {
            class_variables
                .into_iter()
                .flat_map(|class_variables| class_variables.function_variables.values().flatten())
        };

        // find the one function that sets each variable
        let mut setting_functions: HashMap<FactId, Option<FactId>> = HashMap::new();
        for set_variable in list_class_variables() {
            let setting_function = setting_functions
                .entry(set_variable.variable_name)
                .or_insert(Some(set_variable.function_index));

            // choose none if a second function sets it too
            if *setting_function != Some(set_variable.function_index) {
                *setting_function = None;
            }
        }

        // type the last value of each variable with one such function
        let single_variables = list_class_variables().filter(|set_variable| {
            setting_functions.get(&set_variable.variable_name) == Some(&Some(set_variable.function_index))
        });
        let single_variables = single_variables.map(|set_variable| {
            let variable_type = to_passed_type(file_typing, set_variable.last_value);
            (set_variable.variable_name, variable_type)
        });

        // go on with the variables that only the parents and the modules set
        let outer_variables = match owner_type {
            NO_FACT => Vec::new(),
            _ => {
                let type_id = file_typing.linked_file.first_type_id + owner_type;
                file_typing.link_index.list_properties(type_id)
            }
        };

        // leave out what the class sets itself
        let outer_variables = outer_variables
            .iter()
            .filter(|outer_variable| !setting_functions.contains_key(&outer_variable.name))
            .map(|outer_variable| (outer_variable.name, outer_variable.value_type));

        // keep them for the next action of the class
        let shared_variables = Rc::new(keep_first_variable_values(single_variables.chain(outer_variables)));
        self.shared_variables.insert(owner_type, Rc::clone(&shared_variables));
        shared_variables
    }

    /// Reads what each class of the file sets, once for the file.
    fn read_class_variables(&mut self) -> &HashMap<FactId, ClassVariables<'link>> {
        let file_typing = self.file_typing;
        self.class_variables.get_or_insert_with(|| {
            // keep each variable by the function that sets it
            let mut class_variables: HashMap<FactId, ClassVariables<'link>> = HashMap::new();
            for set_variable in list_set_variables(file_typing) {
                let own_variables = class_variables.entry(set_variable.owner_type).or_default();
                let function_variables = own_variables.function_variables.entry(set_variable.function_index);
                function_variables.or_default().push(set_variable);
            }

            // add the calls that run a function before an action
            for attribute_fact in &file_typing.file_facts.attributes {
                if let AttributeTarget::Type(owner_type) = attribute_fact.target
                    && is_action_filter(file_typing, attribute_fact)
                {
                    let own_variables = class_variables.entry(owner_type).or_default();
                    own_variables.add_filters(file_typing, owner_type, attribute_fact);
                }
            }

            // keep both for every action of the file
            class_variables
        })
    }
}

impl<'link> ClassVariables<'link> {
    /// Adds the functions that a call such as `before_action :find_rental, only: [:show]` runs before an action.
    fn add_filters(&mut self, file_typing: &FileTyping<'link, '_>, owner_type: FactId, attribute_fact: &AttributeFact) {
        let list_actions = |option_name| {
            let option_value = find_call_option(file_typing, attribute_fact.argument_list, option_name)?;
            Some(Rc::new(list_names(file_typing, option_value)))
        };
        let (included_actions, excluded_actions) = (list_actions("only"), list_actions("except"));

        // find the functions that the call names
        let file_facts = file_typing.file_facts;
        for argument_value in file_facts.list_values(attribute_fact.argument_list) {
            if self.action_filters.len() == MAXIMUM_FILTERS {
                break;
            }
            let Expression::Text(filter_name) = file_facts.expression(*argument_value) else {
                continue;
            };

            // keep each one with the actions of the call
            let filter_function = find_own_function(file_facts, owner_type, filter_name);
            self.action_filters
                .extend(filter_function.map(|function_index| ActionFilter {
                    function_index,
                    included_actions: included_actions.clone(),
                    excluded_actions: excluded_actions.clone(),
                }));
        }
    }

    /// Lists the functions that run before an action, each once and the last one first.
    fn list_filter_functions(&self, action_name: &str) -> impl Iterator<Item = FactId> {
        let runs_before = |action_filter: &&ActionFilter<'_>| {
            let names_action = |action_names: &Rc<HashSet<&str>>| action_names.contains(action_name);
            let is_included_action = action_filter.included_actions.as_ref().is_none_or(names_action);
            let is_excluded_action = action_filter.excluded_actions.as_ref().is_some_and(names_action);
            is_included_action && !is_excluded_action
        };

        // leave out a function that a later call runs again
        let mut known_functions = HashSet::new();
        let last_filters = self.action_filters.iter().rev().filter(runs_before);
        let filter_functions = last_filters.map(|action_filter| action_filter.function_index);
        filter_functions.filter(move |function_index| known_functions.insert(*function_index))
    }
}

/// Lists the instance variables that the methods of a controller, the methods of a mailer and the routes of a file
/// leave to a template. A variable that one function of the file limits is left out, because an action can limit the
/// rows that its filter sets.
pub(super) fn list_template_values(file_typing: &FileTyping<'_, '_>) -> Vec<TemplateValue> {
    let link_index = file_typing.link_index;
    let is_limited = |set_variable: &&SetVariable| {
        let mut last_choices = file_typing.file_facts.list_choices(&set_variable.last_value).iter();
        last_choices.all(|last_choice| file_typing.value_type(*last_choice).is_limited)
    };

    // collect the names of the limited variables
    let set_variables: Vec<SetVariable> = list_set_variables(file_typing).collect();
    let limited_names: HashSet<FactId> = set_variables
        .iter()
        .filter(is_limited)
        .map(|set_variable| set_variable.variable_name)
        .collect();

    // keep the variables of the code that renders a template
    let template_variables = set_variables.iter().filter(|set_variable| {
        let renders_template = match set_variable.owner_type {
            NO_FACT => is_route(file_typing, set_variable.function_index),
            owner_type => {
                let class_type = TypeRef::project(file_typing.linked_file.first_type_id + owner_type);
                let class_roles = link_index.class_roles(class_type);
                class_roles.has(ClassRoles::CONTROLLER) || class_roles.has(ClassRoles::FACADE)
            }
        };

        // leave out a variable that holds few rows or none
        renders_template
            && !limited_names.contains(&set_variable.variable_name)
            && !is_search_form(file_typing, set_variable.last_value)
    });

    // name each value by its variable
    let template_values = template_variables.map(|set_variable| TemplateValue {
        variable_name: set_variable.variable_name,
        last_value: set_variable.last_value,
    });
    template_values.collect()
}

/// Lists the instance variables that the functions of a file set.
fn list_set_variables(file_typing: &FileTyping<'_, '_>) -> impl Iterator<Item = SetVariable> {
    let attribute_facts = file_typing.file_facts.attributes.iter();
    attribute_facts.filter_map(|attribute_fact| read_set_variable(file_typing, attribute_fact))
}

/// Reads the instance variable that an attribute of a function holds.
fn read_set_variable(file_typing: &FileTyping<'_, '_>, attribute_fact: &AttributeFact) -> Option<SetVariable> {
    let AttributeTarget::Function(function_index) = attribute_fact.target else {
        return None;
    };
    let variable_name = attribute_fact.class_name;

    // leave out an attribute that is no instance variable
    let is_variable = file_typing
        .link_index
        .name_table
        .text(variable_name)
        .starts_with(PROPERTY_SIGN);
    let variable_values = file_typing.file_facts.list_values(attribute_fact.argument_list);
    Some(SetVariable {
        function_index,
        owner_type: file_typing.find_outer_type(function_index),
        variable_name,
        last_value: variable_values.first().copied().filter(|_| is_variable)?,
    })
}

/// Says whether a function is the block of a route. The name of one holds a space, as `get /rentals` does.
fn is_route(file_typing: &FileTyping<'_, '_>, function_index: FactId) -> bool {
    let function_fact = file_typing.file_facts.functions.get(function_index as usize);
    function_fact.is_some_and(|function_fact| {
        let function_name = file_typing.link_index.name_table.text(function_fact.name);
        function_name.contains(' ')
    })
}

/// Says whether a value is the search of a form.
fn is_search_form(file_typing: &FileTyping<'_, '_>, last_value: FactId) -> bool {
    match file_typing.file_facts.expression(last_value) {
        Expression::Call { method_name, .. } => file_typing.link_index.name_table.text(method_name) == SEARCH_METHOD,
        _ => false,
    }
}

/// Says whether an attribute of a class is a call that runs its methods before an action.
fn is_action_filter(file_typing: &FileTyping<'_, '_>, attribute_fact: &AttributeFact) -> bool {
    let macro_name = file_typing.link_index.name_table.text(attribute_fact.class_name);
    let mut filter_ends = FILTER_ENDS.iter();
    filter_ends.any(|filter_end| macro_name.ends_with(filter_end))
}

/// Finds a function of a type by its name. Returns its index in the file.
fn find_own_function(file_facts: &FileFacts, owner_type: FactId, function_name: FactId) -> Option<FactId> {
    let mut function_facts = file_facts.functions.iter();
    let function_index = function_facts
        .position(|function_fact| (function_fact.owner, function_fact.name) == (owner_type, function_name));
    function_index.map(to_fact_id)
}

/// Lists the names that one value or a list of the code holds.
fn list_names<'link>(file_typing: &FileTyping<'link, '_>, name_value: FactId) -> HashSet<&'link str> {
    let file_facts = file_typing.file_facts;
    match file_facts.expression(name_value) {
        Expression::Array(value_list) => {
            // read each item of a list
            let item_values = file_facts.list_values(value_list).iter();
            item_values
                .filter_map(|item_value| read_text_or_symbol(file_typing, *item_value))
                .collect()
        }
        _ => read_text_or_symbol(file_typing, name_value).into_iter().collect(),
    }
}

/// Keeps the first value of each name up to the limit of one template. No value counts as an element of a loop, because
/// the template runs once for an action.
fn keep_first_variable_values(named_values: impl Iterator<Item = (FactId, ValueType)>) -> TemplateVariables {
    let mut known_names = HashSet::new();
    let first_values = named_values.filter(|(variable_name, _)| known_names.insert(*variable_name));
    first_values
        .take(MAXIMUM_TEMPLATE_VARIABLES)
        .map(|(variable_name, value_type)| {
            let single_type = ValueType {
                is_item: false,
                ..value_type
            };
            (variable_name, single_type)
        })
        .collect()
}
