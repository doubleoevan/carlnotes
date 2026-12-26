//! Holds the rule file that lists the language's own namespaces and classes.

use serde::Deserialize;

/// Lists the names that a language itself has.
#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields, default)]
pub struct PlatformRule {
    /// Lists the namespaces of the language's own classes.
    pub platform_namespaces: Vec<String>,
    /// Lists the language's own classes with no namespace.
    pub platform_classes: Vec<String>,
}
