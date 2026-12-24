//! Reads the PHP rule files as their lists of names. `linked_rules` gives each name its index.

// the lists that every inspection kind reads
mod background_rule;
mod database_rule;
mod library_types_rule;
mod platform_rule;
mod repository_map_rule;
mod request_rule;
mod template_rule;

// the lists of one kind
mod changing_values_rule;
mod performance_rule;
mod security_rule;

use serde::de::DeserializeOwned;

use crate::read_request::InspectionKind;
use crate::rules::{RuleError, parse_rule_file};
pub use background_rule::BackgroundRule;
pub use changing_values_rule::ChangingValuesRule;
pub use database_rule::DatabaseRule;
pub use library_types_rule::{LibraryTypesRule, MemberTypesRule};
pub use performance_rule::{PerformanceRule, TableReadMethodsRule};
pub use platform_rule::PlatformRule;
pub use repository_map_rule::RepositoryMapRule;
pub use request_rule::RequestRule;
pub use security_rule::{CallsRule, CheckedArgumentRule, SecurityRule, UnsafeValue};
pub use template_rule::TemplateRule;

/// Holds the rule files that one inspection kind reads for PHP files. Every kind reads the ones that are always there.
#[derive(Debug)]
pub struct PhpRuleFiles {
    /// Holds the models, the queries, the rows and the lists.
    pub repository_map: RepositoryMapRule,
    /// Holds the calls that run a database query.
    pub database_rule: DatabaseRule,
    /// Holds the classes of the objects that libraries and frameworks give.
    pub library_types: LibraryTypesRule,
    /// Holds the calls that render a template.
    pub template_rule: TemplateRule,
    /// Holds the code that handles requests.
    pub request_rule: RequestRule,
    /// Holds the code that runs outside a request.
    pub background_rule: BackgroundRule,
    /// Holds the names that PHP itself has.
    pub platform_rule: PlatformRule,
    /// Holds the Performance checks.
    pub performance_rule: Option<PerformanceRule>,
    /// Holds the Security checks.
    pub security_rule: Option<SecurityRule>,
    /// Holds the values that the Security checks count as fixed.
    pub changing_values_rule: Option<ChangingValuesRule>,
}

impl PhpRuleFiles {
    /// Loads the rule files of an inspection kind.
    pub fn load(inspection_kind: InspectionKind) -> Result<Self, RuleError> {
        // parse every file, so an invalid file fails for every kind
        let performance_rule = parse_rule_file("performance/php/operations.yml")?;
        let security_rule = parse_rule_file("security/php/operations.yml")?;
        let changing_values_rule = parse_rule_file("security/php/changingValues.yml")?;
        let is_security_kind = inspection_kind == InspectionKind::Security;

        // keep the files that the kind reads
        Ok(Self {
            repository_map: load_shared_file("php/repositoryMap.yml")?,
            database_rule: load_shared_file("php/databaseCalls.yml")?,
            library_types: load_shared_file("php/libraryTypes.yml")?,
            template_rule: load_shared_file("php/templates.yml")?,
            request_rule: load_shared_file("php/requestCode.yml")?,
            background_rule: load_shared_file("php/backgroundCode.yml")?,
            platform_rule: load_shared_file("php/platformNames.yml")?,
            performance_rule: performance_rule.filter(|_| inspection_kind == InspectionKind::Performance),
            security_rule: security_rule.filter(|_| is_security_kind),
            changing_values_rule: changing_values_rule.filter(|_| is_security_kind),
        })
    }
}

/// Loads a rule file that every inspection kind reads.
fn load_shared_file<Content: DeserializeOwned>(rule_path: &str) -> Result<Content, RuleError> {
    parse_rule_file(rule_path)?.ok_or_else(|| RuleError {
        path: rule_path.to_owned(),
        reason: "no rule file has this path".to_owned(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn loads_the_lists_of_every_kind() {
        let rule_files = PhpRuleFiles::load(InspectionKind::Quality).unwrap();
        assert!(rule_files.library_types.facade_names.contains(&"DB".to_owned()));
        assert_eq!(rule_files.repository_map.project_folder_functions["app_path"], "app");

        // expect the workers for every kind, and the lists of a check only for their own one
        assert!(
            rule_files
                .background_rule
                .worker_functions
                .contains(&"wp_schedule_event".to_owned())
        );
        assert!(rule_files.performance_rule.is_none() && rule_files.security_rule.is_none());
    }

    #[test]
    fn loads_the_performance_checks_of_their_kind() {
        let rule_files = PhpRuleFiles::load(InspectionKind::Performance).unwrap();
        let performance_rule = rule_files.performance_rule.unwrap();
        assert_eq!(performance_rule.loop_query.check_name, "loopQuery");
        assert_eq!(performance_rule.fan_out.limit_name, "concurrency");

        // expect one entry to take the operations that another entry names
        let blocking_operations = &performance_rule.blocking_request.blocking_operations;
        assert_eq!(blocking_operations[0].operations, blocking_operations[1].operations);
    }

    #[test]
    fn loads_the_security_checks_of_their_kind() {
        let rule_files = PhpRuleFiles::load(InspectionKind::Security).unwrap();
        assert!(rule_files.performance_rule.is_none());

        // expect a subject and at least one argument for every check. some have two entries, because an escape that
        // makes a path safe for an `include` leaves a text unsafe for `eval`
        let security_checks = rule_files.security_rule.unwrap().checks;
        let check_names: Vec<&str> = security_checks
            .iter()
            .map(|security_check| security_check.check_name.as_str())
            .collect();
        assert_eq!(
            check_names,
            [
                "shellCommand",
                "shellCommand",
                "dynamicCode",
                "dynamicCode",
                "rawQuery",
                "rawHtml",
                "fileSystemPath",
                "fileSystemPath",
                "requestUrl"
            ]
        );
        for security_check in &security_checks {
            let check_subject = match security_check.check_name.as_str() {
                "fileSystemPath" | "requestUrl" => "inputHandling",
                _ => "injection",
            };
            assert_eq!(security_check.subject, check_subject);
            assert!(!security_check.checked_arguments.is_empty());
        }
    }
}
