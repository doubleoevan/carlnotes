//! Holds the request that the source reader takes on standard input.

use serde::Deserialize;
use thiserror::Error;

use crate::rules::RULES_VERSION;

/// Names the version of the request and the result.
pub const CONTRACT_VERSION: u32 = 1;

/// Limits how many threads one request can ask for.
const MAXIMUM_THREADS: usize = 16;

/// Holds one validated read request.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ReadRequest {
    /// Names the contract version.
    version: u32,
    /// Names the rules version that the caller expects.
    rules_version: u32,
    /// Picks the static checks to run.
    pub inspection_kind: InspectionKind,
    /// Request independent checks before linking, leaving older callers unchanged.
    #[serde(default)]
    pub hint_kinds: Vec<InspectionKind>,
    /// Names the file that holds the snapshot stream. A `-` means the rest of standard input.
    pub snapshot_path: String,
    /// Lists every selected path.
    pub paths: Vec<String>,
    /// Lists the files of the stream that the read does not return. The reader takes only what they declare.
    #[serde(default)]
    pub declaration_paths: Vec<String>,
    /// Holds the time, memory and thread limits.
    pub limits: ReadLimits,
}

/// Names the inspection kind that a read is for.
#[derive(Clone, Copy, Debug, Deserialize, serde::Serialize, Eq, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum InspectionKind {
    /// Reads for Performance.
    Performance,
    /// Reads for Quality.
    Quality,
    /// Reads for upgrades.
    Upgrades,
    /// Reads for Security.
    Security,
}

/// Holds what one read can spend before the source reader ends itself.
#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ReadLimits {
    /// Limits the time of the whole read in milliseconds.
    pub time_ms: u64,
    /// Limits the process's resident memory.
    pub memory_bytes: u64,
    /// Sets how many files parse at once.
    pub threads: usize,
}

/// Says why a request was refused before anything was read.
#[derive(Debug, Error)]
pub enum ReadRequestError {
    /// Reports a request that is not the contract's JSON.
    #[error("invalid read request: {0}")]
    InvalidJson(#[from] serde_json::Error),
    /// Reports a request of another contract version.
    #[error("read request version {requested_version} does not match the reader's version {supported_version}")]
    ContractVersion {
        /// Holds the request's version.
        requested_version: u32,
        /// Holds the source reader's version.
        supported_version: u32,
    },
    /// Reports a caller built with other rules.
    #[error(
        "requested rules version {requested_version} does not match the reader's rules version {supported_version}"
    )]
    RulesVersion {
        /// Holds the request's rules version.
        requested_version: u32,
        /// Holds the source reader's rules version.
        supported_version: u32,
    },
    /// Reports a limit of zero or too many threads.
    #[error("invalid read limits")]
    InvalidLimits,
}

impl ReadRequest {
    /// Parses a request and checks its versions and limits.
    pub fn parse(request_json: &str) -> Result<Self, ReadRequestError> {
        let read_request: Self = serde_json::from_str(request_json)?;
        if read_request.version != CONTRACT_VERSION {
            return Err(ReadRequestError::ContractVersion {
                requested_version: read_request.version,
                supported_version: CONTRACT_VERSION,
            });
        }

        // refuse a request built for other rules
        if read_request.rules_version != RULES_VERSION {
            return Err(ReadRequestError::RulesVersion {
                requested_version: read_request.rules_version,
                supported_version: RULES_VERSION,
            });
        }

        // refuse a zero limit or a thread count outside 1 to MAXIMUM_THREADS
        let ReadLimits {
            time_ms,
            memory_bytes,
            threads,
        } = read_request.limits;
        if time_ms == 0 || memory_bytes == 0 || !(1..=MAXIMUM_THREADS).contains(&threads) {
            return Err(ReadRequestError::InvalidLimits);
        }
        Ok(read_request)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Writes a request with one part replaced.
    fn to_request_json(replaced_part: &str, replacement: &str) -> String {
        r#"{"version":1,"rulesVersion":9,"inspectionKind":"quality","snapshotPath":"-","paths":["index.ts"],
        "limits":{"timeMs":90000,"memoryBytes":805306368,"threads":2}}"#
            .replace(replaced_part, replacement)
    }

    #[test]
    fn parses_a_valid_request() {
        let read_request = ReadRequest::parse(&to_request_json("", "")).unwrap();
        assert_eq!(read_request.inspection_kind, InspectionKind::Quality);
        assert_eq!(read_request.paths, ["index.ts"]);
        assert!(read_request.declaration_paths.is_empty());

        // a request can name the files that only declare names
        let split_json = to_request_json(r#""limits""#, r#""declarationPaths":["src/Visits.cs"],"limits""#);
        let split_request = ReadRequest::parse(&split_json).unwrap();
        assert_eq!(split_request.declaration_paths, ["src/Visits.cs"]);
    }

    #[test]
    fn names_both_rules_versions() {
        let version_error =
            ReadRequest::parse(&to_request_json(r#""rulesVersion":9"#, r#""rulesVersion":99"#)).unwrap_err();
        assert_eq!(
            version_error.to_string(),
            format!("requested rules version 99 does not match the reader's rules version {RULES_VERSION}")
        );
    }

    #[test]
    fn refuses_an_unknown_kind_an_unknown_field_and_an_empty_limit() {
        for (replaced_part, replacement) in [
            ("quality", "spelling"),
            (r#""paths""#, r#""extra":1,"paths""#),
            (r#""timeMs":90000"#, r#""timeMs":0"#),
            (r#""threads":2"#, r#""threads":99"#),
            (r#""version":1"#, r#""version":2"#),
        ] {
            assert!(ReadRequest::parse(&to_request_json(replaced_part, replacement)).is_err());
        }
    }
}
