//! Reads the manifests that name a repository's packages: `package.json`, `go.mod` and `go.work`.

pub mod go_mod;
pub mod json_document;
pub mod package_json;
