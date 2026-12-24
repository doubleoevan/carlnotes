//! Holds the rule file of PHP's own names as its lists of names.

use serde::Deserialize;

/// Lists the names that PHP itself has.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PlatformRule {
    /// Lists the namespaces of PHP's own classes.
    pub platform_namespaces: Vec<String>,
    /// Lists PHP's own classes with no namespace.
    pub platform_classes: Vec<String>,
}
