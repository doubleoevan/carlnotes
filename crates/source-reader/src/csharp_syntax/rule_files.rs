//! Reads the C# rule files as their lists of names. `linked_rules` gives each name its index.

use crate::csharp_syntax::performance_rule::CSharpPerformanceRule;
use crate::csharp_syntax::security_rule::CSharpSecurityRule;
use crate::csharp_syntax::value_type_lists::ValueRule;
use crate::read_request::InspectionKind;
use crate::rules::{RuleError, parse_rule_file};

/// Holds the rule files that one inspection kind reads for the link of the C# files.
#[derive(Debug)]
pub struct CSharpRuleFiles {
    /// Holds what the members of types outside the repository return.
    pub value_rule: ValueRule,
    /// Holds the Performance checks.
    pub performance_rule: Option<CSharpPerformanceRule>,
    /// Holds the Security checks.
    pub security_rule: Option<CSharpSecurityRule>,
}

impl CSharpRuleFiles {
    /// Loads the rule files of an inspection kind.
    pub fn load(inspection_kind: InspectionKind) -> Result<Self, RuleError> {
        // parse every file, so an invalid file fails for every kind
        let mut performance_rule: Option<CSharpPerformanceRule> = parse_rule_file("performance/csharp/operations.yml")?;
        if let Some(performance_rule) = &mut performance_rule {
            performance_rule.add_task_forms();
        }
        let security_rule = parse_rule_file("security/csharp/operations.yml")?;
        Ok(Self {
            value_rule: ValueRule::load()?,
            performance_rule: performance_rule.filter(|_| inspection_kind == InspectionKind::Performance),
            security_rule: security_rule.filter(|_| inspection_kind == InspectionKind::Security),
        })
    }

    /// Lists the names that say something about the whole read wherever a file writes them, such as the call that turns
    /// lazy loading on.
    pub fn list_setting_names(&self) -> Vec<&str> {
        let loop_rules = self
            .performance_rule
            .iter()
            .map(|performance_rule| &performance_rule.loop_query);

        // a rule names the calls and the members that turn lazy loading on
        let setting_names = loop_rules.flat_map(|loop_rule| {
            let operation_names = loop_rule.lazy_loading_operations.iter();
            operation_names.chain(&loop_rule.lazy_loading_members)
        });
        setting_names.map(String::as_str).collect()
    }
}
