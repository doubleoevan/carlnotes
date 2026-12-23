//! Loads the Rust rules of an inspection kind and says which operations a rule names.

use serde::Deserialize;

use super::names::has_path_prefix;
use super::operations::Operation;
use crate::read_request::InspectionKind;
use crate::rules::{RuleError, parse_rule_file, to_rules_folder};

/// Holds the Rust rules of one inspection kind.
#[derive(Debug, Default)]
pub struct RustChecks {
    /// Lists the rules in the order that they run.
    pub(super) rules: Vec<RustRule>,
}

/// Holds one rule as its file writes it. A rule keeps the name of an existing check and its subject.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct RustRule {
    /// Names the check.
    pub check_name: String,
    /// Names the subject that the check belongs to.
    pub subject: String,
    /// Lists the paths that the operation's path or its receiver has to start with.
    pub crate_paths: Vec<String>,
    /// Names the methods, the functions, the types and the macros that are the operation.
    #[serde(default)]
    operations: Vec<String>,
    /// Names the functions that are the operation only as a call to their path, never as a method.
    #[serde(default)]
    functions: Vec<String>,
    /// Marks queries that run on the connection itself, as in `client.query("...")`.
    #[serde(default)]
    pub is_called_on_connection: bool,
    /// Holds the place of the argument that the check reads.
    #[serde(default)]
    pub argument_index: usize,
}

impl RustChecks {
    /// Loads the rules of an inspection kind. A kind without Rust rules has none.
    pub fn load(inspection_kind: InspectionKind) -> Result<Self, RuleError> {
        let rules_path = format!("{}/rust/operations.yml", to_rules_folder(inspection_kind));
        let rules = parse_rule_file(&rules_path)?.unwrap_or_default();
        Ok(Self { rules })
    }
}

impl RustRule {
    /// Says whether the rule names the operation.
    pub(super) fn names_operation(&self, operation: &Operation<'_, '_>) -> bool {
        // compare a name with the operation's own name and, for a call to a path, with the type before it
        let is_path = operation.qualified_path.is_some();
        let is_named = |operation_name: &String| {
            operation_name == operation.name || (is_path && Some(operation_name.as_str()) == operation.type_name)
        };

        // a function's name fits only a call to a path
        let names_function = || {
            self.functions
                .iter()
                .any(|function_name| function_name == operation.name)
        };
        self.operations.iter().any(is_named) || (is_path && names_function())
    }

    /// Says whether a path starts with one of the rule's crates.
    pub(super) fn names_crate(&self, operation_path: &str) -> bool {
        self.crate_paths
            .iter()
            .any(|crate_path| has_path_prefix(operation_path, crate_path))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn loads_the_rules_of_each_kind() {
        assert!(!RustChecks::load(InspectionKind::Performance).unwrap().rules.is_empty());
        assert!(!RustChecks::load(InspectionKind::Security).unwrap().rules.is_empty());
        assert!(RustChecks::load(InspectionKind::Quality).unwrap().rules.is_empty());
    }
}
