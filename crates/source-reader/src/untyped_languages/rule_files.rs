//! Reads the rule files of a language as their lists of names. `linked_rules` gives each name its index.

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
pub use security_rule::{
    CallsRule, CheckedArgumentRule, PackageReleaseRule, PageOutput, SecurityCheckRule, SecurityRule, UnsafeValue,
};
pub use template_rule::TemplateRule;

/// Holds the rule files that one inspection kind reads for the files of a language. An optional file is missing if it
/// belongs to another kind.
#[derive(Debug)]
pub struct RuleFiles {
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
    /// Holds the names that the language itself has.
    pub platform_rule: PlatformRule,
    /// Holds the Performance checks.
    pub performance_rule: Option<PerformanceRule>,
    /// Holds the Security checks.
    pub security_rule: Option<SecurityRule>,
    /// Holds the values that the Security checks count as fixed.
    pub changing_values_rule: Option<ChangingValuesRule>,
}

impl RuleFiles {
    /// Loads the rule files of an inspection kind.
    pub fn load(inspection_kind: InspectionKind, rule_folder: &str) -> Result<Self, RuleError> {
        // parse every file, so an invalid file fails for every kind
        let performance_rule = parse_rule_file(&format!("performance/{rule_folder}/operations.yml"))?;
        let security_rule = parse_rule_file(&format!("security/{rule_folder}/operations.yml"))?;
        let changing_values_rule = parse_rule_file(&format!("security/{rule_folder}/changingValues.yml"))?;
        let is_security_kind = inspection_kind == InspectionKind::Security;

        // keep the files that the kind reads
        Ok(Self {
            repository_map: load_shared_file(&format!("{rule_folder}/repositoryMap.yml"))?,
            database_rule: load_shared_file(&format!("{rule_folder}/databaseCalls.yml"))?,
            library_types: load_shared_file(&format!("{rule_folder}/libraryTypes.yml"))?,
            template_rule: load_shared_file(&format!("{rule_folder}/templates.yml"))?,
            request_rule: load_shared_file(&format!("{rule_folder}/requestCode.yml"))?,
            background_rule: load_shared_file(&format!("{rule_folder}/backgroundCode.yml"))?,
            platform_rule: load_shared_file(&format!("{rule_folder}/platformNames.yml"))?,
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
