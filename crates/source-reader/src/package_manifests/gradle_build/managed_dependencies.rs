//! Reads the versions that a build file sets for dependencies that name none. The constraints of a `dependencies` block
//! set versions, and so do the dependencies and the dependency sets of the Spring dependency management plugin.

use crate::package_manifests::gradle_build::BuildReader;
use crate::package_manifests::gradle_build::dependency_management::list_map_entries;
use crate::package_manifests::gradle_dependencies::{split_dependency_statement, to_dependency};
use crate::package_manifests::gradle_statements::statement_parts::{
    split_call, split_leading_path, to_literal, to_written_value,
};
use crate::package_manifests::gradle_tokens::GradleToken;
use crate::read_result::build_files::gradle_build_rows::{
    GradleCoordinate, GradleDependency, GradleManagedDependency, GradleProjectGroup, ManagedVersionSource,
};

/// Holds the group and the version that the entries of a `dependencySet` block share.
pub(super) struct DependencySet {
    /// Holds the group.
    group_id: String,
    /// Holds the version as written.
    version: Option<String>,
}

impl BuildReader<'_> {
    /// Reads a statement that sets versions. A `constraints` block writes `implementation("g:a:1")`. The dependency
    /// management writes `dependency "g:a:1"`, or `dependencySet(group: 'g', version: '1')` before its entries.
    pub(super) fn read_managed_dependencies(
        &mut self,
        statement_tokens: &[GradleToken<'_>],
        version_source: ManagedVersionSource,
        applies_to: Option<GradleProjectGroup>,
    ) {
        let Some((statement_name, dependency_token_lists)) = split_dependency_statement(statement_tokens) else {
            return;
        };

        // keep what a dependency set shares for the entries of its block
        if statement_name == "dependencySet" {
            let set_tokens = dependency_token_lists.first().copied().unwrap_or_default();
            self.dependency_set = to_dependency_set(self.build_text, set_tokens);
            return;
        }

        // add a row for each coordinate and each catalog entry that the statement names
        let configuration_name = (version_source == ManagedVersionSource::Constraint).then_some(statement_name);
        for dependency_tokens in dependency_token_lists {
            let gradle_dependency = to_dependency(self.build_text, dependency_tokens).unwrap_or_default();
            let GradleDependency {
                coordinate: gradle_coordinate,
                catalog_accessor,
                ..
            } = gradle_dependency;
            let line = dependency_tokens.first().map_or(0, |first_token| first_token.line);
            if gradle_coordinate.is_some() || catalog_accessor.is_some() {
                self.gradle_build.managed_dependencies.push(GradleManagedDependency {
                    source: version_source,
                    configuration: configuration_name.map(str::to_owned),
                    coordinate: gradle_coordinate,
                    catalog_accessor,
                    applies_to,
                    line,
                });
            }
        }
    }

    /// Reads `entry 'a'` of a `dependencySet` block as an artifact of the set's group at the set's version.
    pub(super) fn read_dependency_set_entry(
        &mut self,
        statement_tokens: &[GradleToken<'_>],
        applies_to: Option<GradleProjectGroup>,
    ) {
        // read the artifact that the entry names
        let (callee_path, call_tokens) = split_leading_path(statement_tokens);
        let artifact_id = to_literal(split_call(call_tokens).0).filter(|_| callee_path == "entry");
        let (Some(dependency_set), Some(artifact_id), Some(first_token)) =
            (&self.dependency_set, artifact_id, statement_tokens.first())
        else {
            return;
        };

        // add a row at the group and the version of the set
        self.gradle_build.managed_dependencies.push(GradleManagedDependency {
            source: ManagedVersionSource::DependencyManagement,
            configuration: None,
            coordinate: Some(GradleCoordinate {
                group_id: dependency_set.group_id.clone(),
                artifact_id: artifact_id.to_owned(),
                version: dependency_set.version.clone(),
            }),
            catalog_accessor: None,
            applies_to,
            line: first_token.line,
        });
    }
}

/// Reads what the entries of a dependency set share: `group: 'g', version: '1'`, the same parts in a map or
/// `'g:1'`. Returns nothing if the group is no literal.
fn to_dependency_set(build_text: &str, set_tokens: &[GradleToken<'_>]) -> Option<DependencySet> {
    // read the group and the version in one text. the version stays as written
    if let [set_text] = set_tokens
        && set_text.is_text()
    {
        let (group_id, set_version) = set_text.text.split_once(':')?;
        return (!group_id.contains('$')).then(|| DependencySet {
            group_id: group_id.to_owned(),
            version: Some(set_version.to_owned()),
        });
    }

    // find the tokens of each part by its name
    let set_parts = list_map_entries(set_tokens);
    let find_part = |part_name: &str| {
        let mut named_parts = set_parts.iter();
        named_parts
            .find(|(name_token, _)| name_token.text == part_name)
            .map(|(_, value_tokens)| *value_tokens)
    };
    Some(DependencySet {
        group_id: to_literal(find_part("group")?)?.to_owned(),
        version: to_written_value(build_text, find_part("version").unwrap_or_default()),
    })
}

#[cfg(test)]
mod tests {
    use serde_json::{Value, json};

    use crate::package_manifests::gradle_build::tests::{read_build, to_coordinate_row};

    /// Returns a managed dependency on a coordinate as JSON.
    fn to_managed_row(version_source: &str, line: usize, coordinate_text: &str) -> Value {
        let coordinate_row = to_coordinate_row("", line, coordinate_text);
        json!({ "source": version_source, "coordinate": coordinate_row["coordinate"], "line": line })
    }

    /// Returns a constraint on a coordinate as JSON.
    fn to_constraint_row(configuration_name: &str, line: usize, coordinate_text: &str) -> Value {
        let mut constraint_row = to_managed_row("constraint", line, coordinate_text);
        constraint_row["configuration"] = json!(configuration_name);
        constraint_row
    }

    #[test]
    fn reads_the_versions_of_a_constraints_block() {
        let gradle_build = read_build(
            "build.gradle.kts",
            "dependencies {\n    implementation(\"g:a\")\n    constraints {\n        implementation(\"g:a:1.2\")\n        \
             api(\"g:b\") {\n            version { strictly(\"1.3\") }\n            because(\"g:never:1\")\n        }\n        \
             testImplementation(libs.jackson.databind)\n        api(project(\":core\"))\n        api(computed())\n    }\n}",
        );
        assert_eq!(
            gradle_build["managedDependencies"],
            json!([
                to_constraint_row("implementation", 4, "g:a:1.2"),
                to_constraint_row("api", 5, "g:b"),
                {
                    "source": "constraint",
                    "configuration": "testImplementation",
                    "catalogAccessor": "jackson.databind",
                    "line": 9,
                },
            ])
        );
        assert_eq!(
            gradle_build["dependencies"],
            json!([to_coordinate_row("implementation", 2, "g:a")])
        );
    }

    #[test]
    fn reads_the_dependencies_and_the_sets_of_the_dependency_management() {
        let gradle_build = read_build(
            "build.gradle",
            "subprojects {\n    dependencyManagement {\n        dependencies {\n            dependency 'g:a:1'\n            \
             dependency(\"g:b:$bVersion\") {\n                exclude 'g:never'\n            }\n            \
             dependency group: 'g', name: 'c', version: '3'\n            \
             dependencySet(group: 'org.slf4j', version: slf4jVersion) {\n                entry 'slf4j-api'\n                \
             entry('slf4j-simple') {\n                    exclude 'g:never'\n                }\n            }\n            \
             dependencySet('io.grpc:1.70.0') { entry 'grpc-netty' }\n            \
             dependencySet(\"$group:1\") { entry 'never' }\n        }\n    }\n}\n\
             dependencyManagement {\n    dependencies {\n        \
             dependencySet(mapOf(\"group\" to \"h\", \"version\" to \"2\")) { entry(\"d\") }\n    }\n}",
        );

        // expect the rows of the first block on every subproject and the last row on the file's own project
        let to_subprojects_row = |line: usize, coordinate_text: &str| {
            let mut managed_row = to_managed_row("dependencyManagement", line, coordinate_text);
            managed_row["appliesTo"] = json!("subprojects");
            managed_row
        };
        assert_eq!(
            gradle_build["managedDependencies"],
            json!([
                to_subprojects_row(4, "g:a:1"),
                to_subprojects_row(5, "g:b:$bVersion"),
                to_subprojects_row(8, "g:c:3"),
                to_subprojects_row(10, "org.slf4j:slf4j-api:${slf4jVersion}"),
                to_subprojects_row(11, "org.slf4j:slf4j-simple:${slf4jVersion}"),
                to_subprojects_row(15, "io.grpc:grpc-netty:1.70.0"),
                to_managed_row("dependencyManagement", 22, "h:d:2"),
            ])
        );
        assert_eq!(gradle_build["dependencies"], json!([]));
    }
}
