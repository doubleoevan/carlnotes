//! Holds what a member of a type outside the repository returns, as a rule file lists it for Swift.

use std::collections::{BTreeMap, HashMap};

use serde::Deserialize;

use crate::linked_checks::NameSet;
use crate::name_table::{FactId, NameTable};
use crate::rules::{RuleError, parse_rule_file};
use crate::swift_syntax::platform_members::{PlatformMemberRule, PlatformMembers, load_platform_members};
use crate::typed_languages::linked_rules::to_name_set;
use crate::typed_languages::value_types::{TypeRef, ValueType};

/// Holds the path of the rule file.
const VALUE_RULE_PATH: &str = "swift/valueTypes.yml";

/// Lists the names of the type of a list, which the code writes as `[Order]`. The reader keeps a dictionary as the list
/// of its values.
const LIST_TYPE_NAMES: [&str; 2] = ["Array", "Dictionary"];

/// Names the type of a value that can be missing. The reader takes such a value for the one inside it.
const OPTIONAL_TYPE_NAME: &str = "Optional";

/// Names what an operator adds to a value. Its type stands for the one of the value after the operator.
pub(super) const ADDED_VALUE_NAME: &str = "+";

/// Limits the types above one type of a framework.
const MAXIMUM_PLATFORM_SUPERTYPES: usize = 16;

/// Lists the names of the rule file.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SwiftValueRule {
    /// Lists the members of a list or of a query that return one with the same rows.
    same_type_operations: Vec<String>,
    /// Lists the members that return a list in memory with the rows of the receiver.
    list_operations: Vec<String>,
    /// Lists the members that return one row.
    element_members: Vec<String>,
    /// Lists the members of a type's name that return a value of the type.
    type_members: Vec<String>,
    /// Lists the ones that return a list of the type's values.
    type_list_operations: Vec<String>,
    /// Names the type of the query that a member of a type's name returns for the type's rows.
    type_query_operations: BTreeMap<String, String>,
    /// Lists the calls that return the rows of the query that is their first argument.
    argument_list_operations: Vec<String>,
    /// Lists the names of members that values outside the repository often have.
    common_members: Vec<String>,
    /// Lists the types below each type of the language and of Apple's frameworks.
    platform_subtypes: BTreeMap<String, Vec<String>>,
    /// Names the type that another name of the platform stands for, as `TimeInterval` does for `Double`.
    platform_aliases: BTreeMap<String, String>,
    /// Names the type of what an operator adds to a value of each type, as in `Date() + .hours(2)`.
    added_types: BTreeMap<String, String>,
    /// Lists the members of the platform's types, which have a file of their own.
    #[serde(skip)]
    platform_members: PlatformMemberRule,
}

impl SwiftValueRule {
    /// Loads the rule file.
    pub fn load() -> Result<Self, RuleError> {
        let value_rule: Self = parse_rule_file(VALUE_RULE_PATH)?.ok_or_else(|| RuleError {
            path: VALUE_RULE_PATH.to_owned(),
            reason: "no rule file has this path".to_owned(),
        })?;
        Ok(Self {
            platform_members: load_platform_members()?,
            ..value_rule
        })
    }
}

/// Holds the lists of the rule file with the index of each name.
#[derive(Debug, Default)]
pub struct SwiftValueLists {
    /// Holds the members that return a list or a query with the same rows.
    same_type_operations: NameSet,
    /// Holds the members that return a list in memory with the rows of the receiver.
    list_operations: NameSet,
    /// Holds the members that return one row.
    element_members: NameSet,
    /// Holds the members of a type's name that return a value of the type.
    type_members: NameSet,
    /// Holds the ones that return a list of the type's values.
    type_list_operations: NameSet,
    /// Finds the type of a query by the member that starts it.
    type_query_operations: HashMap<FactId, FactId>,
    /// Holds the calls that return the rows of the query that is their first argument.
    argument_list_operations: NameSet,
    /// Holds the names of members that values outside the repository often have.
    pub(super) common_members: NameSet,
    /// Lists the types right above a type of the language or of a framework.
    platform_supertypes: HashMap<FactId, Vec<FactId>>,
    /// Holds the types of the platform that stand above another one.
    platform_ancestors: NameSet,
    /// Finds the type that another name of the platform stands for.
    platform_aliases: HashMap<FactId, FactId>,
    /// Finds the type of what an operator adds to a value of a type.
    added_types: HashMap<FactId, FactId>,
    /// Holds the name of what an operator adds to a value.
    added_value_name: Option<FactId>,
    /// Knows the members that the platform's types declare themselves.
    pub(super) platform_members: PlatformMembers,
    /// Holds the names of the type of a list.
    list_types: Vec<FactId>,
    /// Holds the name of the type of a value that can be missing.
    optional_type: Option<FactId>,
}

impl SwiftValueLists {
    /// Gives every name of the rule file its index.
    pub fn new(value_rule: &SwiftValueRule, name_table: &mut NameTable) -> Self {
        let mut platform_supertypes: HashMap<FactId, Vec<FactId>> = HashMap::new();

        // list the types above each platform type
        for (supertype_name, subtype_names) in &value_rule.platform_subtypes {
            let supertype = name_table.intern(supertype_name);
            for subtype_name in subtype_names {
                let subtype = name_table.intern(subtype_name);
                platform_supertypes.entry(subtype).or_default().push(supertype);
            }
        }

        // keep the names of the types above another one
        let platform_ancestors = value_rule.platform_subtypes.keys();
        let platform_ancestors = platform_ancestors
            .map(|type_name| name_table.intern(type_name))
            .collect();
        Self {
            same_type_operations: to_name_set(name_table, &value_rule.same_type_operations),
            list_operations: to_name_set(name_table, &value_rule.list_operations),
            element_members: to_name_set(name_table, &value_rule.element_members),
            type_members: to_name_set(name_table, &value_rule.type_members),
            type_list_operations: to_name_set(name_table, &value_rule.type_list_operations),
            type_query_operations: to_name_map(name_table, &value_rule.type_query_operations),
            argument_list_operations: to_name_set(name_table, &value_rule.argument_list_operations),
            common_members: to_name_set(name_table, &value_rule.common_members),
            platform_supertypes,
            platform_ancestors,
            platform_aliases: to_name_map(name_table, &value_rule.platform_aliases),
            added_types: to_name_map(name_table, &value_rule.added_types),
            added_value_name: Some(name_table.intern(ADDED_VALUE_NAME)),
            platform_members: PlatformMembers::new(&value_rule.platform_members, name_table),
            list_types: LIST_TYPE_NAMES.map(|type_name| name_table.intern(type_name)).to_vec(),
            optional_type: Some(name_table.intern(OPTIONAL_TYPE_NAME)),
        }
    }

    /// Returns what a member of a value outside the repository returns, or of a type's name.
    pub(super) fn find_result(
        &self,
        receiver_type: ValueType,
        member_name: FactId,
        first_argument: ValueType,
    ) -> ValueType {
        // the value after an operator has the type of the one before it, or the type that the rule file names
        if Some(member_name) == self.added_value_name {
            let left_name = receiver_type.base_type.to_outside();
            let added_type = left_name.and_then(|left_name| self.added_types.get(&left_name));
            return ValueType {
                is_type_name: true,
                ..added_type.map_or(receiver_type, |added_type| ValueType::of(TypeRef::outside(*added_type)))
            };
        }

        // a member of the type itself makes a value, a list or a query of the type
        if receiver_type.is_type_name {
            let own_type = receiver_type.base_type;
            if self.type_list_operations.contains(&member_name) {
                return ValueType::elements_of(own_type);
            }
            if let Some(query_type) = self.type_query_operations.get(&member_name) {
                return ValueType {
                    argument_type: own_type,
                    argument_count: 1,
                    ..ValueType::of(TypeRef::outside(*query_type))
                };
            }

            // any other member can make a value of the type
            return if self.type_members.contains(&member_name) {
                ValueType::of(own_type)
            } else {
                ValueType::NONE
            };
        }

        // a call can take the query as its argument
        if self.argument_list_operations.contains(&member_name) && first_argument.argument_count == 1 {
            return ValueType::elements_of(first_argument.argument_type);
        }

        // the rows of a list or a query stay the same
        if self.same_type_operations.contains(&member_name) && receiver_type.argument_count == 1 {
            receiver_type
        } else if self.list_operations.contains(&member_name) {
            match receiver_type.to_element() {
                row_type if row_type.is_none() => ValueType::NONE,
                row_type => ValueType::elements_of(row_type.base_type),
            }
        } else if self.element_members.contains(&member_name) {
            receiver_type.to_element()
        } else {
            ValueType::NONE
        }
    }

    /// Returns the type that a name of the platform stands for.
    pub(super) fn to_platform_type(&self, type_name: FactId) -> FactId {
        self.platform_aliases.get(&type_name).copied().unwrap_or(type_name)
    }

    /// Lists the names of a type outside the repository. A list has no written type.
    pub(super) fn list_type_names(&self, value_type: ValueType) -> Vec<FactId> {
        match value_type.base_type.to_outside() {
            Some(type_name) if !value_type.base_type.is_none() => vec![type_name],
            _ if value_type.base_type.is_none() && value_type.argument_count == 1 => self.list_types.clone(),
            _ => Vec::new(),
        }
    }

    /// Says whether the rule file names a type of the platform, below another one or above it.
    fn is_platform_type(&self, type_name: FactId) -> bool {
        self.platform_supertypes.contains_key(&type_name) || self.platform_ancestors.contains(&type_name)
    }

    /// Says whether a value of a type outside the repository can be of another such type that the rule file doesn't
    /// name above it. `is_inherited` says that a type of the repository inherits from the other type.
    pub(super) fn can_inherit(&self, value_type: FactId, other_type: FactId, is_inherited: bool) -> bool {
        // the reader takes an optional value for the one inside it
        if Some(other_type) == self.optional_type {
            return true;
        }

        // the rule file names every type above a listed one, and nothing is below a listed type with no type there
        if self.is_platform_type(other_type) {
            !self.is_platform_type(value_type) && self.platform_ancestors.contains(&other_type)
        } else {
            !self.is_platform_type(value_type) && is_inherited
        }
    }

    /// Lists a type of a framework and the types above it, the nearest first.
    pub(super) fn list_platform_types(&self, value_type: ValueType) -> Vec<FactId> {
        let mut platform_types = self.list_type_names(value_type);
        let mut next_index = 0;
        while let Some(platform_type) = platform_types.get(next_index).copied() {
            next_index += 1;

            // add the types above it once
            for supertype in self.platform_supertypes.get(&platform_type).into_iter().flatten() {
                if platform_types.len() < MAXIMUM_PLATFORM_SUPERTYPES && !platform_types.contains(supertype) {
                    platform_types.push(*supertype);
                }
            }
        }

        // return the nearest type first
        platform_types
    }
}

/// Gives both names of each pair their index.
fn to_name_map(name_table: &mut NameTable, listed_names: &BTreeMap<String, String>) -> HashMap<FactId, FactId> {
    let name_pairs = listed_names.iter();
    name_pairs
        .map(|(first_name, second_name)| (name_table.intern(first_name), name_table.intern(second_name)))
        .collect()
}
