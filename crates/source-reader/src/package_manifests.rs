//! Reads the manifests that name a repository's packages: `package.json`, `composer.json`, `go.mod`, `go.work`,
//! `pom.xml`, the Gradle build and settings files of both DSLs and the Gradle version catalog.

// the manifests of JavaScript, PHP and Go
pub mod composer_json;
pub mod go_mod;
pub mod json_document;
pub mod package_json;

// the build files of Maven and Gradle
pub mod gradle_build;
pub mod gradle_dependencies;
pub mod gradle_settings;
pub mod gradle_statements;
pub mod gradle_tokens;
pub mod gradle_version_catalog;
pub mod line_counter;
pub mod maven_pom;
