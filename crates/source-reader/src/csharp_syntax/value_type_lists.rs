//! Holds what a member of a type outside the repository returns, as a rule file lists it for C#.

use std::collections::{BTreeMap, HashMap};

use serde::Deserialize;

use crate::linked_checks::NameSet;
use crate::name_table::{FactId, NameTable};
use crate::rules::{RuleError, parse_rule_file};
use crate::typed_languages::facts::{METHOD_PARAMETER_NAME, TYPE_PARAMETER_NAME};
use crate::typed_languages::linked_rules::{ListedNames, to_name_set};
use crate::typed_languages::value_types::{TypeRef, ValueType};

/// Holds the path of the rule file.
const VALUE_RULE_PATH: &str = "csharp/valueTypes.yml";

/// Ends the name of a call that returns a task.
pub(super) const TASK_CALL_ENDING: &str = "Async";

/// Names the type of .NET that every list is.
const ENUMERABLE_TYPE_NAME: &str = "IEnumerable`1";

/// Names the list in memory that has every type of .NET that an array has.
const LIST_TYPE_NAME: &str = "List`1";

/// Lists the names of the rule file.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ValueRule {
    /// Lists the types of a task.
    task_types: Vec<String>,
    /// Lists the types that an attribute class extends.
    attribute_types: Vec<String>,
    /// Lists the calls of a task that return the task.
    same_task_operations: Vec<String>,
    /// Lists the members of a task that return what it yields.
    task_result_members: Vec<String>,
    /// Lists the calls that return a value of the receiver's own type.
    same_type_operations: Vec<String>,
    /// Lists the calls that return a list in memory with the elements of the receiver.
    list_operations: Vec<String>,
    /// Lists the calls and the members that return one element.
    element_members: Vec<String>,
    /// Lists the calls that return a value of the type between their angle brackets.
    type_argument_operations: Vec<String>,
    /// Lists the calls that return a list of values of the type between their angle brackets.
    type_argument_list_operations: Vec<String>,
    /// Lists the members of a type that return a value of another type.
    member_types: Vec<MemberTypeRule>,
    /// Lists the types that count as another type too.
    subtypes: Vec<SubtypeRule>,
    /// Lists the direct supertypes of .NET's own types.
    platform_types: BTreeMap<String, Vec<String>>,
    /// Lists the types of .NET that a call can make of any list.
    changed_list_types: Vec<String>,
    /// Finds the listed name of a type of .NET by another name of it.
    platform_names: BTreeMap<String, String>,
    /// Names what a value of a type of .NET holds if no type argument tells.
    platform_elements: BTreeMap<String, String>,
    /// Lists the members that a type of .NET has itself, with the most arguments that each takes.
    platform_members: BTreeMap<String, BTreeMap<String, u8>>,
    /// Lists the names of members that values outside the repository often have.
    common_members: Vec<String>,
}

impl ValueRule {
    /// Loads the rule file.
    pub fn load() -> Result<Self, RuleError> {
        parse_rule_file(VALUE_RULE_PATH)?.ok_or_else(|| RuleError {
            path: VALUE_RULE_PATH.to_owned(),
            reason: "no rule file has this path".to_owned(),
        })
    }
}

/// Names the type of the values that some members of a type return.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct MemberTypeRule {
    /// Names the type that has the members.
    #[serde(rename = "type")]
    type_name: String,
    /// Lists the members.
    members: Vec<String>,
    /// Names the type of the values.
    value_type: String,
    /// Gives the values the first type argument of the receiver, as `UserManager<User>.Users` has.
    #[serde(default)]
    has_receiver_type_argument: bool,
}

/// Names a type with the types whose values are values of the type too.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct SubtypeRule {
    /// Names the type.
    #[serde(rename = "type")]
    type_name: String,
    /// Lists the other types.
    subtypes: Vec<String>,
}

/// Says what a member of a type outside the repository returns.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(super) struct MemberType {
    /// Names the type of the value.
    value_type: FactId,
    /// Gives the value the first type argument of the receiver.
    has_receiver_type_argument: bool,
}

impl MemberType {
    /// Returns the type of what the member of a receiver returns.
    pub(super) fn to_value_type(self, receiver_type: ValueType) -> ValueType {
        let value_type = ValueType::of(TypeRef::outside(self.value_type));
        if !self.has_receiver_type_argument {
            return value_type;
        }
        ValueType {
            argument_type: receiver_type.argument_type,
            argument_count: 1,
            ..value_type
        }
    }
}

/// Holds the lists of the rule file with the index of each name.
#[derive(Debug, Default)]
pub struct ValueTypeLists {
    /// Holds the types of a task.
    pub(super) task_types: NameSet,
    /// Holds the types that an attribute class extends.
    pub(super) attribute_types: NameSet,
    /// Holds the calls of a task that return the task.
    same_task_operations: NameSet,
    /// Holds the members of a task that return what it yields.
    pub(super) task_result_members: NameSet,
    /// Holds the calls that return a value of the receiver's own type.
    pub(super) same_type_operations: NameSet,
    /// Holds the calls that return a list in memory with the elements of the receiver.
    pub(super) list_operations: NameSet,
    /// Holds the calls and the members that return one element.
    pub(super) element_members: NameSet,
    /// Holds the calls that return a value of the type between their angle brackets.
    pub(super) type_argument_operations: NameSet,
    /// Holds the calls that return a list of values of the type between their angle brackets.
    pub(super) type_argument_list_operations: NameSet,
    /// Finds what a member returns, by the member's type and name.
    member_types: HashMap<(FactId, FactId), MemberType>,
    /// Finds the type that another type counts as too.
    base_types: HashMap<FactId, FactId>,
    /// Lists every supertype of a type of .NET, the nearest first.
    platform_types: HashMap<FactId, Vec<FactId>>,
    /// Holds the types of .NET that a call can make of any list.
    pub(super) changed_list_types: NameSet,
    /// Finds the listed name of a type of .NET by another name of it.
    platform_names: HashMap<FactId, FactId>,
    /// Finds what a value of a type of .NET holds if no type argument tells.
    platform_elements: HashMap<FactId, FactId>,
    /// Finds the most arguments that a member of a type of .NET takes, by the type and the member's name.
    platform_members: HashMap<(FactId, FactId), u8>,
    /// Names the first type parameter of a type in what the members of the type declare.
    pub(super) type_parameter: FactId,
    /// Names the first type parameter of a method in what the method declares.
    pub(super) method_parameter: FactId,
    /// Names the type of .NET that every list is.
    pub(super) enumerable_type: FactId,
    /// Names the type of .NET that a value counts as if only its elements are known: an array or a list in memory.
    pub(super) list_type: FactId,
    /// Holds the names of members that values outside the repository often have.
    pub(super) common_members: NameSet,
}

impl ValueTypeLists {
    /// Gives every name of the rule file its index.
    pub fn new(value_rule: &ValueRule, listed_names: &mut ListedNames, name_table: &mut NameTable) -> Self {
        let member_types = list_member_types(value_rule, listed_names, name_table);
        let base_types = list_base_types(value_rule, listed_names, name_table);
        let platform_members = list_platform_members(value_rule, name_table);

        // list what each type of .NET extends
        let platform_type_names = value_rule.platform_types.keys();
        let platform_types = platform_type_names
            .map(|type_name| {
                let type_supertypes = list_every_supertype(value_rule, name_table, type_name);
                (name_table.intern(type_name), type_supertypes)
            })
            .collect();

        // give the names of each pair and of each list their indexes
        let mut to_name_pairs = |name_pairs: &BTreeMap<String, String>| -> HashMap<FactId, FactId> {
            let name_pairs = name_pairs.iter();
            name_pairs
                .map(|(first_name, second_name)| (name_table.intern(first_name), name_table.intern(second_name)))
                .collect()
        };
        let platform_names = to_name_pairs(&value_rule.platform_names);
        let platform_elements = to_name_pairs(&value_rule.platform_elements);

        // the types of these lists can stand in the code without their namespace
        let task_types = listed_names.add_names(name_table, &value_rule.task_types);
        let attribute_types = listed_names.add_names(name_table, &value_rule.attribute_types);

        // mark the names that the reader itself uses
        Self {
            task_types,
            attribute_types,
            same_task_operations: to_name_set(name_table, &value_rule.same_task_operations),
            task_result_members: to_name_set(name_table, &value_rule.task_result_members),
            same_type_operations: to_name_set(name_table, &value_rule.same_type_operations),
            list_operations: to_name_set(name_table, &value_rule.list_operations),
            element_members: to_name_set(name_table, &value_rule.element_members),
            type_argument_operations: to_name_set(name_table, &value_rule.type_argument_operations),
            type_argument_list_operations: to_name_set(name_table, &value_rule.type_argument_list_operations),
            changed_list_types: to_name_set(name_table, &value_rule.changed_list_types),
            common_members: to_name_set(name_table, &value_rule.common_members),
            member_types,
            base_types,
            platform_types,
            platform_names,
            platform_elements,
            platform_members,
            type_parameter: name_table.intern(TYPE_PARAMETER_NAME),
            method_parameter: name_table.intern(METHOD_PARAMETER_NAME),
            enumerable_type: name_table.intern(ENUMERABLE_TYPE_NAME),
            list_type: name_table.intern(LIST_TYPE_NAME),
        }
    }

    /// Returns the listed name of a type of .NET. Code can write the type with its namespace.
    pub(super) fn to_platform_type(&self, name_table: &NameTable, type_name: FactId) -> Option<FactId> {
        let to_listed_name = |type_name: FactId| {
            let listed_name = self.platform_names.get(&type_name).copied().unwrap_or(type_name);
            self.platform_types.contains_key(&listed_name).then_some(listed_name)
        };

        // the listed name has no namespace
        to_listed_name(type_name).or_else(|| {
            let (_, own_text) = name_table.text(type_name).rsplit_once('.')?;
            to_listed_name(name_table.find(own_text)?)
        })
    }

    /// Lists every supertype of a listed type of .NET, the nearest first. A value of the type is of no other type.
    pub(super) fn list_platform_supertypes(&self, platform_type: FactId) -> &[FactId] {
        self.platform_types.get(&platform_type).map_or(&[], Vec::as_slice)
    }

    /// Says whether a listed type of .NET has a member itself that takes the arguments of a call.
    pub(super) fn has_platform_member(
        &self,
        platform_type: FactId,
        member_name: FactId,
        argument_count: Option<u8>,
    ) -> bool {
        self.platform_members
            .get(&(platform_type, member_name))
            .is_some_and(|maximum_count| argument_count.is_none_or(|argument_count| argument_count <= *maximum_count))
    }

    /// Returns what a value of a listed type of .NET holds if no type argument tells, such as the characters of a text.
    pub(super) fn find_platform_element(&self, platform_type: FactId) -> Option<FactId> {
        self.platform_elements.get(&platform_type).copied()
    }

    /// Says whether a call returns the task that it is called on.
    pub(super) fn is_same_task_call(&self, called_name: FactId) -> bool {
        self.same_task_operations.contains(&called_name)
    }

    /// Says whether a type is a task.
    pub fn is_task_type(&self, type_name: FactId) -> bool {
        self.task_types.contains(&type_name)
    }

    /// Returns the type that a type counts as too.
    pub fn find_base_type(&self, type_name: FactId) -> Option<FactId> {
        self.base_types.get(&type_name).copied()
    }

    /// Says what a member of a type or of its base type returns.
    pub(super) fn find_member_type(&self, type_name: FactId, member_name: FactId) -> Option<MemberType> {
        let find_type = |type_name: FactId| self.member_types.get(&(type_name, member_name)).copied();
        find_type(type_name).or_else(|| find_type(self.find_base_type(type_name)?))
    }
}

/// Lists what each listed member returns, by the type that has it and by its name.
fn list_member_types(
    value_rule: &ValueRule,
    listed_names: &mut ListedNames,
    name_table: &mut NameTable,
) -> HashMap<(FactId, FactId), MemberType> {
    let mut member_types = HashMap::new();
    for member_rule in &value_rule.member_types {
        let type_name = listed_names.add_name(name_table, &member_rule.type_name);
        let member_type = MemberType {
            value_type: listed_names.add_name(name_table, &member_rule.value_type),
            has_receiver_type_argument: member_rule.has_receiver_type_argument,
        };

        // several members of a type can return the same
        for member_name in &member_rule.members {
            member_types.insert((type_name, name_table.intern(member_name)), member_type);
        }
    }
    member_types
}

/// Lists the type that each narrower type counts as too.
fn list_base_types(
    value_rule: &ValueRule,
    listed_names: &mut ListedNames,
    name_table: &mut NameTable,
) -> HashMap<FactId, FactId> {
    let mut base_types = HashMap::new();
    for subtype_rule in &value_rule.subtypes {
        let base_type = listed_names.add_name(name_table, &subtype_rule.type_name);

        // a narrower type counts as one other type only
        for subtype_name in listed_names.add_names(name_table, &subtype_rule.subtypes) {
            base_types.insert(subtype_name, base_type);
        }
    }
    base_types
}

/// Lists the most arguments that each member of a type of .NET takes, by the type and by the member's name.
fn list_platform_members(value_rule: &ValueRule, name_table: &mut NameTable) -> HashMap<(FactId, FactId), u8> {
    let mut platform_members = HashMap::new();
    for (type_name, own_members) in &value_rule.platform_members {
        let type_name = name_table.intern(type_name);

        // the same name can take more arguments in another type
        for (member_name, maximum_count) in own_members {
            platform_members.insert((type_name, name_table.intern(member_name)), *maximum_count);
        }
    }
    platform_members
}

/// Lists the supertypes of a type of .NET and those above them, the nearest first.
fn list_every_supertype(value_rule: &ValueRule, name_table: &mut NameTable, type_name: &str) -> Vec<FactId> {
    let mut supertype_names: Vec<&str> = vec![type_name];
    let mut next_index = 0;

    // go through the supertypes of each type that the list already has
    while let Some(current_name) = supertype_names.get(next_index).copied() {
        next_index += 1;
        for supertype_name in value_rule.platform_types.get(current_name).into_iter().flatten() {
            if !supertype_names.contains(&supertype_name.as_str()) {
                supertype_names.push(supertype_name);
            }
        }
    }

    // leave out the type itself
    let supertype_names = supertype_names.into_iter().skip(1);
    supertype_names
        .map(|supertype_name| name_table.intern(supertype_name))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_a_member_through_the_base_type() {
        let mut name_table = NameTable::default();
        let mut listed_names = ListedNames::of_csharp();
        let value_rule = ValueRule::load().unwrap();
        let value_type_lists = ValueTypeLists::new(&value_rule, &mut listed_names, &mut name_table);
        let find_name = |name_text: &str| name_table.find(name_text).unwrap();

        // a connection of one database creates a command as every connection does
        let connection_type = find_name("Npgsql.NpgsqlConnection");
        let command_type = value_type_lists.find_member_type(connection_type, find_name("CreateCommand"));
        assert_eq!(
            command_type.map(|member_type| member_type.to_value_type(ValueType::NONE)),
            Some(ValueType::of(TypeRef::outside(find_name("System.Data.IDbCommand"))))
        );
        assert_eq!(
            value_type_lists.find_member_type(connection_type, find_name("Set")),
            None
        );
        assert!(value_type_lists.is_task_type(find_name("System.Threading.Tasks.Task`1")));

        // a generic type is listed under its name with the number of type parameters
        let set_type = listed_names.find(find_name("Microsoft.EntityFrameworkCore"), find_name("DbSet`1"));
        assert_eq!(set_type, name_table.find("Microsoft.EntityFrameworkCore.DbSet`1"));
    }
}
