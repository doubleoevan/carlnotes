//! Embeds the rule files in the binary. The binary needs no other file.

use ast_grep_config::from_str;
use serde::de::DeserializeOwned;
use thiserror::Error;

/// Names the version of the embedded static check rules. `packages/contracts/sourceReader.ts` pins the same version.
pub const RULES_VERSION: u32 = 2;

/// Holds one embedded rule file.
#[derive(Clone, Copy, Debug)]
pub struct RuleFile {
    /// Holds the file's path below `rules/`.
    pub path: &'static str,
    /// Holds the file's text.
    pub text: &'static str,
}

/// Reports a rule file that the source reader cannot load.
#[derive(Debug, Error)]
#[error("the rule file {path} is invalid: {reason}")]
pub struct RuleError {
    /// Holds the file's path.
    pub path: String,
    /// Says what is wrong.
    pub reason: String,
}

/// Embeds files of the `rules/` folder.
macro_rules! embed_rules {
    ($($path:literal),+ $(,)?) => {
        &[$(RuleFile { path: $path, text: include_str!(concat!("../rules/", $path)) }),+]
    };
}

/// Lists every rule file. A check's rules run in this order.
const RULE_FILES: &[RuleFile] = embed_rules![
    "performance/go/modelCall.yml",
    "performance/go/workerQueue.yml",
    "performance/go/blockingRequest.yml",
    "performance/go/loopQuery.yml",
    "performance/go/unboundedRead.yml",
    "performance/text/modelCall.yml",
    "performance/text/workerQueue.yml",
    "performance/typescript/workerQueue.yml",
    "performance/text/release.yml",
    "performance/text/blockingRequest.yml",
    "performance/text/loopQuery.yml",
    "performance/text/unboundedRead.yml",
    "quality/go/functionStructure.yml",
    "quality/python/functionStructure.yml",
    "security/python/operations.yml",
    "performance/python/operations.yml",
    "quality/typescript/functionStructure.yml",
    "security/go/shellCommand.yml",
    "security/go/rawQuery.yml",
    "security/go/rawHtml.yml",
    "security/go/fileSystemPath.yml",
    "security/go/requestUrl.yml",
    "security/typescript/shellCommand.yml",
    "security/typescript/dynamicCode.yml",
    "security/typescript/rawQuery.yml",
    "security/typescript/rawHtml.yml",
    "security/typescript/fileSystemPath.yml",
    "security/typescript/requestUrl.yml",
    "text/patterns.yml",
];

/// Holds the named text patterns. `RULE_FILES` lists the same file.
pub const TEXT_PATTERNS_FILE: RuleFile = RuleFile {
    path: "text/patterns.yml",
    text: include_str!("../rules/text/patterns.yml"),
};

/// Lists the rule files of one folder.
pub fn list_rule_files(folder: &str) -> impl Iterator<Item = &'static RuleFile> {
    RULE_FILES.iter().filter(move |rule_file| {
        rule_file
            .path
            .strip_prefix(folder)
            .is_some_and(|path_after_folder| path_after_folder.starts_with('/'))
    })
}

impl RuleFile {
    /// Parses the file.
    pub fn parse<Content: DeserializeOwned>(&self) -> Result<Content, RuleError> {
        from_str(self.text).map_err(|error| self.to_error(error))
    }

    /// Names the file in an error.
    pub fn to_error(&self, reason: impl ToString) -> RuleError {
        RuleError {
            path: self.path.to_owned(),
            reason: reason.to_string(),
        }
    }
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::path::Path;

    use sha2::{Digest, Sha256};

    use super::*;

    /// Pins the rule files of the current rules version.
    const RULES_DIGEST: &str = "0213cbb093d9779fdf3dc372cce2cfc7dabd6a9364e91ccc6e2edf3be8ecccba";

    /// Lists the files on disk below a folder of `rules/`.
    fn list_files_on_disk(folder: &Path) -> Vec<String> {
        fs::read_dir(folder)
            .unwrap()
            .flat_map(|entry| {
                let path = entry.unwrap().path();
                // every folder below counts
                if path.is_dir() {
                    list_files_on_disk(&path)
                } else {
                    vec![path.to_str().unwrap().to_owned()]
                }
            })
            .collect()
    }

    #[test]
    fn embeds_every_rule_file() {
        let rules_folder = concat!(env!("CARGO_MANIFEST_DIR"), "/rules/");
        let mut paths_on_disk: Vec<_> = list_files_on_disk(Path::new(rules_folder))
            .iter()
            .map(|path| path.strip_prefix(rules_folder).unwrap().to_owned())
            .collect();

        // compare the embedded paths with the paths on disk in one order
        let mut embedded_paths: Vec<_> = RULE_FILES.iter().map(|rule_file| rule_file.path.to_owned()).collect();
        paths_on_disk.sort();
        embedded_paths.sort();
        assert_eq!(embedded_paths, paths_on_disk);
    }

    #[test]
    fn needs_a_new_version_for_every_rule_edit() {
        let mut hasher = Sha256::new();
        hasher.update(RULES_VERSION.to_be_bytes());
        // a renamed file changes the digest too
        for rule_file in RULE_FILES {
            hasher.update(rule_file.path);
            hasher.update(rule_file.text);
        }
        let digest: String = hasher.finalize().iter().map(|byte| format!("{byte:02x}")).collect();
        assert_eq!(
            digest, RULES_DIGEST,
            "raise RULES_VERSION in both languages and pin the new digest"
        );
    }
}
