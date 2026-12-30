//! Knows the members that the types of the Swift language, Foundation and Dispatch declare themselves. An app can add a
//! function of the same name to another type, so a call of `folder.appendingPathComponent(name)` alone doesn't say which
//! one it means.

use std::collections::{BTreeMap, HashMap};

use crate::name_table::{FactId, NameTable};
use crate::rules::{RuleError, parse_rule_file};
use crate::swift_syntax::used_members::WantedName;

/// Holds the path of the rule file.
const MEMBER_RULE_PATH: &str = "swift/platformMembers.yml";

/// Lists the members of each type, as the rule file writes them: `count` or `appending(path:directoryHint=:)`.
pub type PlatformMemberRule = BTreeMap<String, Vec<String>>;

/// Loads the rule file.
pub fn load_platform_members() -> Result<PlatformMemberRule, RuleError> {
    parse_rule_file(MEMBER_RULE_PATH)?.ok_or_else(|| RuleError {
        path: MEMBER_RULE_PATH.to_owned(),
        reason: "no rule file has this path".to_owned(),
    })
}

/// Holds one member of a platform's type.
#[derive(Debug)]
struct PlatformMember {
    /// Holds the name of the type that declares it.
    type_name: FactId,
    /// Holds the parameters of a function as a call writes them, and nothing for a property.
    parameter_labels: Option<String>,
}

/// Finds the members of the platform's types by their name.
#[derive(Debug, Default)]
pub struct PlatformMembers {
    /// Lists the members of each name.
    members: HashMap<FactId, Vec<PlatformMember>>,
}

impl PlatformMembers {
    /// Gives every name of the rule file its index.
    pub fn new(member_rule: &PlatformMemberRule, name_table: &mut NameTable) -> Self {
        let mut members: HashMap<FactId, Vec<PlatformMember>> = HashMap::new();
        for (type_name, member_texts) in member_rule {
            let type_name = name_table.intern(type_name);
            for member_text in member_texts {
                // a function has its parameters in parentheses
                let (member_name, parameter_labels) = match member_text.split_once('(') {
                    Some((member_name, labels_text)) => {
                        (member_name, Some(labels_text.trim_end_matches(')').to_owned()))
                    }
                    None => (member_text.as_str(), None),
                };
                members
                    .entry(name_table.intern(member_name))
                    .or_default()
                    .push(PlatformMember {
                        type_name,
                        parameter_labels,
                    });
            }
        }
        Self { members }
    }

    /// Says whether a type of the platform declares a member that an operation can mean. Without a type, the operation
    /// can be on a value of any one.
    pub(super) fn has_member(
        &self,
        type_name: Option<FactId>,
        member_name: FactId,
        wanted_name: WantedName<'_>,
    ) -> bool {
        let mut platform_members = self.members.get(&member_name).into_iter().flatten();
        platform_members.any(|platform_member| {
            wanted_name.takes(platform_member.parameter_labels.as_deref())
                && type_name.is_none_or(|type_name| type_name == platform_member.type_name)
        })
    }
}

#[cfg(test)]
mod tests {
    //! Tests which members count as ones of the platform.

    use super::{PlatformMembers, load_platform_members};
    use crate::name_table::NameTable;
    use crate::swift_syntax::used_members::WantedName;

    /// Says whether a type, or any type, of the rule file has a member.
    fn has_member(type_name: Option<&str>, member_name: &str, wanted_name: WantedName<'_>) -> bool {
        let mut name_table = NameTable::default();
        let platform_members = PlatformMembers::new(&load_platform_members().unwrap(), &mut name_table);
        let type_name = type_name.map(|type_name| name_table.intern(type_name));
        platform_members.has_member(type_name, name_table.intern(member_name), wanted_name)
    }

    #[test]
    fn finds_a_function_by_its_labels() {
        for (type_name, member_name, call_labels, is_known) in [
            (Some("UserDefaults"), "bool", "forKey:", true),
            (Some("UserDefaults"), "bool", "for:", false),
            // a value of no known type can be one of any type
            (None, "bool", "forKey:", true),
            (Some("Date"), "bool", "forKey:", false),
            // a call can leave out what has a value of its own, and a function can follow the parentheses
            (Some("Sequence"), "joined", "", true),
            (Some("Sequence"), "joined", "separator:", true),
            (Some("Sequence"), "map", "{:", true),
            (Some("Sequence"), "map", "_:_:", false),
        ] {
            assert_eq!(
                has_member(type_name, member_name, WantedName::Function(call_labels)),
                is_known,
                "{type_name:?}.{member_name}({call_labels})"
            );
        }
    }

    #[test]
    fn tells_a_property_from_a_function() {
        for (type_name, member_name, is_property, is_function) in [
            ("String", "count", true, false),
            ("String", "hasPrefix", false, true),
            ("String", "withoutSpaces", false, false),
        ] {
            assert_eq!(
                has_member(Some(type_name), member_name, WantedName::Property),
                is_property,
                "{member_name}"
            );
            assert_eq!(
                has_member(Some(type_name), member_name, WantedName::AnyFunction),
                is_function,
                "{member_name}"
            );
        }
    }

    #[test]
    fn each_member_of_the_rule_file_is_a_name_with_its_labels() {
        for (type_name, member_texts) in load_platform_members().unwrap() {
            assert!(member_texts.is_sorted(), "{type_name}");
            for member_text in member_texts {
                // the labels end like the ones that a call writes
                let is_function = member_text.contains('(');
                let has_whole_labels = member_text.ends_with("()") || member_text.ends_with(":)");
                assert_eq!(is_function, has_whole_labels, "{type_name}.{member_text}");
            }
        }
    }
}
