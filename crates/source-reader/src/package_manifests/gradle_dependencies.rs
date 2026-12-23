//! Reads the dependencies that a `dependencies` block of a Gradle build file declares. A dependency names a literal
//! coordinate, another project of the build, a version catalog accessor or Spring Boot's BOM. Any other dependency
//! is computed. The reader never guesses a coordinate.

mod dependency_coordinates;

use crate::package_manifests::gradle_dependencies::dependency_coordinates::{
    to_coordinate, to_kotlin_coordinate, to_parts_coordinate,
};
use crate::package_manifests::gradle_statements::statement_parts::{
    split_arguments, strip_brackets, strip_square_brackets, to_accessor_path, to_call, to_literal, to_named_argument,
};
use crate::package_manifests::gradle_tokens::{GradleToken, TokenKind};
use crate::read_result::build_files::gradle_build_rows::{GradleDependency, GradlePlatform};

/// Lists the names that start a statement of a `dependencies` block and name no configuration. They are the keywords of
/// both languages and the methods of the block that declare no dependency.
const OTHER_STATEMENT_NAMES: &[&str] = &[
    "add",
    "apply",
    "artifactTypes",
    "assert",
    "attributesSchema",
    "because",
    "catch",
    "check",
    "class",
    "components",
    "constraints",
    "create",
    "def",
    "do",
    "else",
    "enforcedPlatform",
    "exclude",
    "fileTree",
    "files",
    "finally",
    "for",
    "fun",
    "gradleApi",
    "if",
    "import",
    "module",
    "modules",
    "new",
    "platform",
    "print",
    "println",
    "project",
    "registerTransform",
    "require",
    "return",
    "switch",
    "testFixtures",
    "throw",
    "try",
    "val",
    "var",
    "when",
    "while",
];

/// Lists the calls that add a part of Gradle itself. They name no package.
const GRADLE_DISTRIBUTION_CALLS: &[&str] = &["gradleApi", "gradleKotlinDsl", "gradleTestKit", "localGroovy"];

/// Limits the length of a configuration's name. Every row of a declaration holds the name, so a long name would be
/// copied once for each dependency. A real name is far shorter.
const MAXIMUM_CONFIGURATION_LENGTH: usize = 128;

/// Limits the calls around one dependency that the reader unwraps, such as `testFixtures(platform(...))`.
const MAXIMUM_WRAPPER_CALLS: usize = 4;

/// Splits a statement of a `dependencies` block into its configuration and the tokens of each dependency that the
/// statement declares. Returns nothing for a statement that declares no dependency.
pub fn split_dependency_statement<'tokens, 'text>(
    statement_tokens: &'tokens [GradleToken<'text>],
) -> Option<(&'text str, Vec<&'tokens [GradleToken<'text>]>)> {
    let [callee_token, call_tokens @ ..] = statement_tokens else {
        return None;
    };
    let first_call_token = call_tokens.first()?;

    // take the arguments of a call that is the whole statement or of a Groovy command without brackets
    let is_call = first_call_token.is_symbol("(");
    let argument_tokens = if is_call {
        strip_brackets(call_tokens, "(")?
    } else {
        // take a Groovy command only if it assigns nothing and its first argument can name a dependency
        let has_assignment = call_tokens.iter().any(|call_token| call_token.is_symbol("="));
        let names_dependency = matches!(first_call_token.kind, TokenKind::Name | TokenKind::Text);
        let is_command = callee_token.kind == TokenKind::Name && (names_dependency || first_call_token.is_symbol("["));
        (is_command && !has_assignment).then_some(call_tokens)?
    };

    // name the configuration. `add("implementation", "g:a:v")` names the configuration with its first text
    let (configuration_name, dependency_tokens) = match (callee_token.kind, argument_tokens) {
        (TokenKind::Name, [configuration_token, comma_token, dependency_tokens @ ..])
            if callee_token.text == "add" && configuration_token.is_text() && comma_token.is_symbol(",") =>
        {
            (configuration_token.text, dependency_tokens)
        }
        // any other call has the name of its configuration
        (TokenKind::Name, _) if !OTHER_STATEMENT_NAMES.contains(&callee_token.text) => {
            (callee_token.text, argument_tokens)
        }
        (TokenKind::Text, _) if is_call => (callee_token.text, argument_tokens),
        _ => return None,
    };

    // leave out a part of Gradle itself, such as `gradleApi()`
    let mut dependency_token_lists = split_dependencies(dependency_tokens);
    dependency_token_lists.retain(|argument_tokens| {
        !to_call(argument_tokens).is_some_and(|(callee_name, _)| GRADLE_DISTRIBUTION_CALLS.contains(&callee_name))
    });
    let has_configuration =
        !configuration_name.contains('$') && configuration_name.len() <= MAXIMUM_CONFIGURATION_LENGTH;
    (has_configuration && !dependency_token_lists.is_empty()).then_some((configuration_name, dependency_token_lists))
}

/// Reads what one dependency names. Returns nothing for a dependency that the file computes. The configuration, the
/// line and the projects that the dependency is declared for are left for the caller.
pub fn to_dependency(build_text: &str, dependency_tokens: &[GradleToken<'_>]) -> Option<GradleDependency> {
    // unwrap `platform(...)`, `enforcedPlatform(...)` and `testFixtures(...)`
    let mut plain_tokens = dependency_tokens;
    let mut gradle_platform = None;
    for _ in 0..MAXIMUM_WRAPPER_CALLS {
        let Some((wrapper_name, wrapped_tokens)) = to_call(plain_tokens) else {
            break;
        };
        gradle_platform = match wrapper_name {
            "platform" => Some(GradlePlatform::Platform),
            "enforcedPlatform" => Some(GradlePlatform::EnforcedPlatform),
            "testFixtures" => gradle_platform,
            _ => break,
        };
        plain_tokens = wrapped_tokens;
    }
    let gradle_dependency = to_plain_dependency(build_text, strip_square_brackets(plain_tokens))?;
    Some(GradleDependency {
        platform: gradle_platform,
        ..gradle_dependency
    })
}

/// Says whether an accessor names the coordinate of Spring Boot's BOM at the version of the Spring Boot plugin.
pub fn is_spring_boot_bom(accessor_path: &str) -> bool {
    accessor_path == "SpringBootPlugin.BOM_COORDINATES" || accessor_path.ends_with(".SpringBootPlugin.BOM_COORDINATES")
}

/// Lists the tokens of each dependency of a declaration. Parts that together name one dependency, such as
/// `group: 'g', name: 'a'`, stay together.
fn split_dependencies<'tokens, 'text>(
    dependency_tokens: &'tokens [GradleToken<'text>],
) -> Vec<&'tokens [GradleToken<'text>]> {
    let call_arguments = split_arguments(dependency_tokens);
    let has_named_part = call_arguments
        .iter()
        .any(|call_argument| to_named_argument(call_argument).is_some());

    // read `"g", "a", "v"` as the parts of one coordinate. a coordinate in one text holds a colon
    let is_part = |call_argument: &&[GradleToken<'_>]| matches!(call_argument, [part_token] if part_token.is_text() && !part_token.text.contains(':'));
    let has_parts_in_order = call_arguments.len() > 1 && call_arguments.iter().all(is_part);

    // keep the parts of one coordinate together
    if has_named_part || has_parts_in_order {
        vec![dependency_tokens]
    } else {
        call_arguments
    }
}

/// Reads a dependency without the calls around it.
fn to_plain_dependency(build_text: &str, plain_tokens: &[GradleToken<'_>]) -> Option<GradleDependency> {
    // read an accessor, such as `libs.jackson.databind`
    if let Some(accessor_path) = to_accessor_path(plain_tokens) {
        return to_accessor_dependency(&accessor_path);
    }

    // read another project or a coordinate. a coordinate is in a call, in one text or in parts
    let gradle_coordinate = match (to_call(plain_tokens), plain_tokens) {
        (Some(("project", path_tokens)), _) => {
            return Some(GradleDependency {
                project_path: Some(to_project_path(path_tokens)?),
                ..GradleDependency::default()
            });
        }
        (Some(("kotlin", module_tokens)), _) => to_kotlin_coordinate(build_text, module_tokens)?,
        (Some(_), _) => return None,
        (None, [coordinate_text]) if coordinate_text.is_text() => to_coordinate(coordinate_text.text)?,
        (None, _) => to_parts_coordinate(build_text, plain_tokens)?,
    };
    Some(GradleDependency {
        coordinate: Some(gradle_coordinate),
        ..GradleDependency::default()
    })
}

/// Reads an accessor. `libs.` names a catalog entry, `projects.` names another project and
/// `SpringBootPlugin.BOM_COORDINATES` names Spring Boot's BOM. Any other name is a variable.
fn to_accessor_dependency(accessor_path: &str) -> Option<GradleDependency> {
    if let Some(catalog_accessor) = accessor_path.strip_prefix("libs.") {
        return Some(GradleDependency {
            catalog_accessor: Some(catalog_accessor.to_owned()),
            ..GradleDependency::default()
        });
    }
    if let Some(project_accessor) = accessor_path.strip_prefix("projects.") {
        return Some(GradleDependency {
            project_path: Some(format!(":{}", project_accessor.replace('.', ":"))),
            ..GradleDependency::default()
        });
    }
    is_spring_boot_bom(accessor_path).then(|| GradleDependency {
        is_spring_boot_bom: true,
        ..GradleDependency::default()
    })
}

/// Reads the path of `project(":core")`, `project(path: ':core')` or `project(path = ":core")` as written.
fn to_project_path(path_tokens: &[GradleToken<'_>]) -> Option<String> {
    let call_arguments = split_arguments(path_tokens);
    let first_argument = *call_arguments.first()?;
    let path_tokens = match to_named_argument(first_argument) {
        Some((name_token, path_tokens)) if name_token.text == "path" => path_tokens,
        Some(_) => return None,
        None => first_argument,
    };
    to_literal(path_tokens).map(str::to_owned)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::package_manifests::gradle_dependencies::dependency_coordinates::MAXIMUM_COORDINATE_LENGTH;
    use crate::package_manifests::gradle_tokens::GradleTokens;
    use crate::read_result::build_files::gradle_build_rows::GradleCoordinate;

    /// Reads the one dependency of a statement and returns its configuration with what the dependency names.
    pub(super) fn read_dependency(statement_text: &str) -> Option<(String, Option<GradleDependency>)> {
        let statement_tokens: Vec<_> = GradleTokens::new("build.gradle.kts", statement_text).collect();
        let (configuration_name, dependency_token_lists) = split_dependency_statement(&statement_tokens)?;
        assert_eq!(dependency_token_lists.len(), 1, "{statement_text}");
        Some((
            configuration_name.to_owned(),
            to_dependency(statement_text, dependency_token_lists[0]),
        ))
    }

    /// Returns a dependency on a coordinate.
    pub(super) fn to_coordinate_dependency(
        group_id: &str,
        artifact_id: &str,
        coordinate_version: Option<&str>,
    ) -> GradleDependency {
        GradleDependency {
            coordinate: Some(GradleCoordinate {
                group_id: group_id.to_owned(),
                artifact_id: artifact_id.to_owned(),
                version: coordinate_version.map(str::to_owned),
            }),
            ..GradleDependency::default()
        }
    }

    #[test]
    fn reads_a_project_a_catalog_accessor_and_the_spring_boot_bom() {
        let to_project = |project_path: &str| GradleDependency {
            project_path: Some(project_path.to_owned()),
            ..GradleDependency::default()
        };
        let to_accessor = |catalog_accessor: &str| GradleDependency {
            catalog_accessor: Some(catalog_accessor.to_owned()),
            ..GradleDependency::default()
        };
        let spring_boot_bom = |gradle_platform| GradleDependency {
            platform: Some(gradle_platform),
            is_spring_boot_bom: true,
            ..GradleDependency::default()
        };
        for (statement_text, expected_dependency) in [
            ("api(project(\":core\"))", to_project(":core")),
            (
                "api project(path: ':core', configuration: 'shadow')",
                to_project(":core"),
            ),
            (
                "api(project(path = \":services:worker\"))",
                to_project(":services:worker"),
            ),
            ("api(testFixtures(project(\":core\")))", to_project(":core")),
            ("api(projects.core)", to_project(":core")),
            ("api(projects.services.worker)", to_project(":services:worker")),
            ("api(libs.jackson.databind)", to_accessor("jackson.databind")),
            ("api libs.bundles.json", to_accessor("bundles.json")),
            ("api(libs.jackson.databind.get())", to_accessor("jackson.databind")),
            (
                "api(platform(SpringBootPlugin.BOM_COORDINATES))",
                spring_boot_bom(GradlePlatform::Platform),
            ),
            (
                "api enforcedPlatform(org.springframework.boot.gradle.plugin.SpringBootPlugin.BOM_COORDINATES)",
                spring_boot_bom(GradlePlatform::EnforcedPlatform),
            ),
            (
                "api(platform(libs.spring.cloud.bom))",
                GradleDependency {
                    platform: Some(GradlePlatform::Platform),
                    ..to_accessor("spring.cloud.bom")
                },
            ),
        ] {
            assert_eq!(
                read_dependency(statement_text),
                Some(("api".to_owned(), Some(expected_dependency))),
                "{statement_text}"
            );
        }
    }

    #[test]
    fn never_guesses_a_computed_dependency() {
        for statement_text in [
            "api(\"g:a:\" + version)",
            "api(\"$group:a:1\")",
            "api(\"g:${artifact}:1\")",
            "api(\"one-part\")",
            "api(\"g:a:1:classifier:more\")",
            "api(jacksonDatabind)",
            "api(it)",
            "api(files(\"libs/a.jar\"))",
            "api(fileTree(mapOf(\"dir\" to \"libs\")))",
            "api(libs.findLibrary(\"a\").get())",
            "api(project(\":$name\"))",
            "api(project(somePath))",
            "api(group = groupName, name = \"a\")",
            "api(group = \"g\")",
            "api(kotlin(module))",
            "api(deps.jackson)",
        ] {
            assert_eq!(
                read_dependency(statement_text),
                Some(("api".to_owned(), None)),
                "{statement_text}"
            );
        }
    }

    #[test]
    fn splits_the_dependencies_of_one_declaration() {
        let statement_text = "implementation 'g:a:1', 'g:b:2', libs.c";
        let statement_tokens: Vec<_> = GradleTokens::new("build.gradle", statement_text).collect();
        let (configuration_name, dependency_token_lists) = split_dependency_statement(&statement_tokens).unwrap();
        assert_eq!(configuration_name, "implementation");

        // name each dependency by its version or by its accessor
        let to_version_or_accessor = |dependency_tokens: &&[GradleToken<'_>]| {
            let gradle_dependency = to_dependency(statement_text, dependency_tokens).unwrap();
            let gradle_coordinate = gradle_dependency.coordinate.unwrap_or_default();
            gradle_coordinate.version.or(gradle_dependency.catalog_accessor)
        };
        let versions_and_accessors: Vec<_> = dependency_token_lists.iter().map(to_version_or_accessor).collect();
        assert_eq!(
            versions_and_accessors,
            [Some("1".to_owned()), Some("2".to_owned()), Some("c".to_owned())]
        );
    }

    #[test]
    fn skips_a_statement_that_declares_no_dependency() {
        for statement_text in [
            "constraints",
            "implementation()",
            "implementation(gradleApi())",
            "implementation localGroovy()",
            "implementation(gradleKotlinDsl())",
            "testImplementation gradleTestKit()",
            "val jackson = libs.jackson",
            "def jackson = 'g:a:1'",
            "jackson = 'g:a:1'",
            "String jackson = 'g:a:1'",
            "if (project.hasProperty(\"x\"))",
            "else if (isCi)",
            "for (name in names)",
            "println(\"g:a:1\")",
            "exclude group: 'g'",
            "add(configurationName, \"g:a:1\")",
            "\"$configurationName\"(\"g:a:1\")",
            "listOf(\"g:a:1\").forEach",
            "configurations.all",
            "implementation.extendsFrom(api)",
            "return",
            "platform(\"g:a:1\")",
        ] {
            assert_eq!(read_dependency(statement_text), None, "{statement_text}");
        }
    }

    #[test]
    fn refuses_a_coordinate_and_a_configuration_past_their_length_limits() {
        let long_coordinate = format!("api(\"g:a:{}\")", ":".repeat(4 * MAXIMUM_COORDINATE_LENGTH));
        let long_configuration = format!("{}(\"g:a:1\")", "a".repeat(MAXIMUM_CONFIGURATION_LENGTH + 1));
        assert_eq!(read_dependency(&long_coordinate), Some(("api".to_owned(), None)));
        assert_eq!(read_dependency(&long_configuration), None);
        assert!(read_dependency(&long_configuration[1..]).is_some());
    }
}
