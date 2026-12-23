//! Reads the statements of a `dependencies` block as dependency rows.

use crate::package_manifests::gradle_build::BuildReader;
use crate::package_manifests::gradle_dependencies::{split_dependency_statement, to_dependency};
use crate::package_manifests::gradle_tokens::GradleToken;
use crate::read_result::build_files::gradle_build_rows::{GradleDependency, GradleProjectGroup, UnreadableDependency};

impl BuildReader<'_> {
    /// Reads a statement of a `dependencies` block. Says whether the statement declares a dependency.
    pub(super) fn read_dependencies(
        &mut self,
        statement_tokens: &[GradleToken<'_>],
        applies_to: Option<GradleProjectGroup>,
    ) -> bool {
        let Some((configuration_name, dependency_token_lists)) = split_dependency_statement(statement_tokens) else {
            return false;
        };
        for dependency_tokens in dependency_token_lists {
            // add a row. a dependency that the file computes gets a row with no coordinate
            let Some(first_token) = dependency_tokens.first() else {
                continue;
            };
            let configuration_name = configuration_name.to_owned();
            let line = first_token.line;
            match to_dependency(self.build_text, dependency_tokens) {
                Some(gradle_dependency) => self.gradle_build.dependencies.push(GradleDependency {
                    configuration: configuration_name,
                    line,
                    applies_to,
                    ..gradle_dependency
                }),
                None => self.gradle_build.unreadable_dependencies.push(UnreadableDependency {
                    configuration: configuration_name,
                    line,
                }),
            }
        }
        true
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use crate::package_manifests::gradle_build::tests::{read_build, to_coordinate_row};

    #[test]
    fn reads_a_computed_coordinate_as_unreadable_with_its_line() {
        let gradle_build = read_build(
            "build.gradle.kts",
            "dependencies {\n    implementation(\"g:a:\" + version)\n    implementation(\n        \
             libs.findLibrary(\"x\").get()\n    )\n    api(files(\"libs/a.jar\"))\n    \
             listOf(\"g:b:1\").forEach { implementation(it) }\n    \
             listOf(\"b\").forEach { name -> runtimeOnly(\"g:$name:1\") }\n    when (flavor) {\n        \
             \"full\" -> api(\"g:full:1\")\n    }\n}",
        );
        assert_eq!(
            gradle_build["dependencies"],
            json!([to_coordinate_row("api", 10, "g:full:1")])
        );
        assert_eq!(
            gradle_build["unreadableDependencies"],
            json!([
                { "configuration": "implementation", "line": 2 },
                { "configuration": "implementation", "line": 4 },
                { "configuration": "api", "line": 6 },
                { "configuration": "implementation", "line": 7 },
                { "configuration": "runtimeOnly", "line": 8 },
            ])
        );
    }

    #[test]
    fn marks_the_rows_of_allprojects_and_subprojects_and_skips_other_projects() {
        let gradle_build = read_build(
            "build.gradle",
            r#"buildscript {
    ext.kotlinVersion = '2.1.0'
    ext {
        springBootVersion = '3.5.0'
    }
    def localVersion = '1'
    dependencies {
        classpath "org.jetbrains.kotlin:kotlin-gradle-plugin:$kotlinVersion"
    }
}

allprojects {
    dependencies {
        implementation platform("org.springframework.boot:spring-boot-dependencies:$springBootVersion")
    }
}

subprojects {
    ext.sharedVersion = '2'
    dependencies {
        testImplementation 'org.junit.jupiter:junit-jupiter:5.12.0'
        if (project.name != 'bom') {
            implementation project(':core')
        }
    }
}

project(':api') {
    dependencies {
        implementation 'never:read:1'
    }
}

dependencies {
    implementation 'com.acme:own:1'
}
"#,
        );

        // mark each row with the projects that its block declares for
        let boot_bom = "org.springframework.boot:spring-boot-dependencies:$springBootVersion";
        let mut all_projects_row = to_coordinate_row("implementation", 14, boot_bom);
        all_projects_row["platform"] = json!("platform");
        all_projects_row["appliesTo"] = json!("allprojects");
        let mut subprojects_row = to_coordinate_row("testImplementation", 21, "org.junit.jupiter:junit-jupiter:5.12.0");
        subprojects_row["appliesTo"] = json!("subprojects");
        assert_eq!(
            gradle_build["dependencies"],
            json!([
                all_projects_row,
                subprojects_row,
                { "configuration": "implementation", "line": 23, "projectPath": ":core", "appliesTo": "subprojects" },
                to_coordinate_row("implementation", 35, "com.acme:own:1"),
            ])
        );

        // keep the extra properties that `buildscript` sets and no other row of it
        assert_eq!(
            gradle_build["constants"],
            json!([
                { "name": "kotlinVersion", "value": "2.1.0", "line": 2 },
                { "name": "springBootVersion", "value": "3.5.0", "line": 4 },
                { "name": "sharedVersion", "value": "2", "line": 19 },
            ])
        );
        assert_eq!(gradle_build["unreadableDependencies"], json!([]));
    }
}
