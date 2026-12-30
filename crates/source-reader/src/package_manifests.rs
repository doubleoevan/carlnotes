//! Reads the manifests that name a repository's packages: `package.json`, `composer.json`, `go.mod`, `go.work`, the
//! build files and solutions of .NET, `pom.xml`, the Gradle build and settings files of both DSLs, the Gradle version
//! catalog, `Package.swift` and the project files of Xcode.

// the manifests of JavaScript, PHP and Go
pub mod composer_json;
pub mod go_mod;
pub mod json_document;
pub mod package_json;

// the build files and the solutions of .NET
pub mod dotnet_build_file;
pub mod dotnet_solution;

// the build files of Maven and Gradle
pub mod gradle_build;
pub mod gradle_dependencies;
pub mod gradle_settings;
pub mod gradle_statements;
pub mod gradle_tokens;
pub mod gradle_version_catalog;
pub mod maven_pom;

// the manifests of Swift packages and the project files of Xcode
pub mod property_list;
pub mod swift_package;
pub mod xcode_project;

// what the readers of several build files share
pub mod line_counter;
pub mod read_budget;
