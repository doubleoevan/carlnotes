//! Reads the coordinate of a Gradle dependency that is written in one text, in parts or as the `kotlin(...)` call of
//! the Kotlin DSL. The group and the artifact are literals. The version stays as written.

use crate::package_manifests::gradle_statements::statement_parts::{
    split_arguments, to_literal, to_named_argument, to_written_value,
};
use crate::package_manifests::gradle_tokens::GradleToken;
use crate::read_result::build_files::gradle_build_rows::GradleCoordinate;

/// Lists the parts of a coordinate in the order that a call without names passes the parts.
const COORDINATE_PART_NAMES: [&str; 3] = ["group", "name", "version"];

/// Limits the length of a coordinate in one text. A real coordinate is far shorter.
pub(super) const MAXIMUM_COORDINATE_LENGTH: usize = 1024;

/// Reads `kotlin("stdlib")` or `kotlin("stdlib", "2.1.0")`. The Kotlin DSL defines the call as the coordinate
/// `org.jetbrains.kotlin:kotlin-stdlib` with the version after it.
pub(super) fn to_kotlin_coordinate(build_text: &str, module_tokens: &[GradleToken<'_>]) -> Option<GradleCoordinate> {
    let call_arguments = split_arguments(module_tokens);
    let (module_tokens, version_tokens) = match call_arguments.as_slice() {
        [module_tokens] => (*module_tokens, &[][..]),
        [module_tokens, version_tokens] => (*module_tokens, *version_tokens),
        _ => return None,
    };
    Some(GradleCoordinate {
        group_id: "org.jetbrains.kotlin".to_owned(),
        artifact_id: to_coordinate_part(&format!("kotlin-{}", to_literal(module_tokens)?))?,
        version: to_written_value(build_text, version_tokens),
    })
}

/// Reads a coordinate in one text: `group:artifact`, `group:artifact:version` or with a classifier after the
/// version. The version stays as written. Returns nothing if the group or the artifact is no literal.
pub(super) fn to_coordinate(coordinate_text: &str) -> Option<GradleCoordinate> {
    if coordinate_text.len() > MAXIMUM_COORDINATE_LENGTH {
        return None;
    }

    // drop an artifact type after the coordinate, such as `@aar`
    let coordinate_text = match coordinate_text.rsplit_once('@') {
        Some((coordinate_text, artifact_type)) if is_literal_part(artifact_type) => coordinate_text,
        _ => coordinate_text,
    };
    let (group_id, artifact_id, coordinate_version) = match split_coordinate(coordinate_text).as_slice() {
        [group_id, artifact_id] => (*group_id, *artifact_id, ""),
        [group_id, artifact_id, coordinate_version] | [group_id, artifact_id, coordinate_version, _] => {
            (*group_id, *artifact_id, *coordinate_version)
        }
        _ => return None,
    };
    Some(GradleCoordinate {
        group_id: to_coordinate_part(group_id)?,
        artifact_id: to_coordinate_part(artifact_id)?,
        version: (!coordinate_version.is_empty()).then(|| coordinate_version.to_owned()),
    })
}

/// Splits a coordinate at its colons. A colon inside a template, such as `${property("a:b")}`, splits nothing.
fn split_coordinate(coordinate_text: &str) -> Vec<&str> {
    let mut coordinate_parts = Vec::new();
    let mut open_brace_count = 0_usize;
    let mut part_start = 0;
    for (byte_offset, coordinate_byte) in coordinate_text.bytes().enumerate() {
        // end a part at each colon outside braces
        match coordinate_byte {
            b'{' => open_brace_count += 1,
            b'}' => open_brace_count = open_brace_count.saturating_sub(1),
            b':' if open_brace_count == 0 => {
                coordinate_parts.push(coordinate_text[part_start..byte_offset].trim());
                part_start = byte_offset + 1;
            }
            _ => {}
        }
    }

    // end the last part at the end of the text
    coordinate_parts.push(coordinate_text[part_start..].trim());
    coordinate_parts
}

/// Reads a coordinate that the file writes in parts: `group: 'g', name: 'a', version: 'v'`, the same parts with
/// `=`, or `"g", "a", "v"`. The group and the name are literals. The version stays as written.
pub(super) fn to_parts_coordinate(build_text: &str, plain_tokens: &[GradleToken<'_>]) -> Option<GradleCoordinate> {
    // find the tokens of the group, of the name and of the version
    let mut part_tokens: [&[GradleToken<'_>]; 3] = [&[]; 3];
    for (argument_index, call_argument) in split_arguments(plain_tokens).into_iter().enumerate() {
        // name a part by its name or by its place in a call without names
        let named_part =
            to_named_argument(call_argument).map(|(name_token, value_tokens)| (name_token.text, value_tokens));
        let part_in_order = COORDINATE_PART_NAMES
            .get(argument_index)
            .map(|part_name| (*part_name, call_argument));
        let Some((part_name, value_tokens)) = named_part.or(part_in_order) else {
            continue;
        };

        // keep the tokens of a part of the coordinate. a classifier is no part of it
        if let Some(part_index) = COORDINATE_PART_NAMES
            .iter()
            .position(|listed_name| *listed_name == part_name)
        {
            part_tokens[part_index] = value_tokens;
        }
    }

    // read the group and the name as literals and keep the version as written
    let [group_tokens, name_tokens, version_tokens] = part_tokens;
    Some(GradleCoordinate {
        group_id: to_coordinate_part(to_literal(group_tokens)?)?,
        artifact_id: to_coordinate_part(to_literal(name_tokens)?)?,
        version: to_written_value(build_text, version_tokens),
    })
}

/// Returns a group or an artifact if the text is a literal one.
fn to_coordinate_part(coordinate_part: &str) -> Option<String> {
    is_literal_part(coordinate_part).then(|| coordinate_part.to_owned())
}

/// Says whether a text is a literal group, artifact or artifact type. Such a text holds only letters, digits, points,
/// hyphens and underscores.
fn is_literal_part(coordinate_part: &str) -> bool {
    let is_part_byte = |part_byte: u8| part_byte.is_ascii_alphanumeric() || matches!(part_byte, b'.' | b'-' | b'_');
    !coordinate_part.is_empty() && coordinate_part.bytes().all(is_part_byte)
}

#[cfg(test)]
mod tests {
    use crate::package_manifests::gradle_dependencies::tests::{read_dependency, to_coordinate_dependency};
    use crate::read_result::build_files::gradle_build_rows::{GradleDependency, GradlePlatform};

    #[test]
    fn reads_a_coordinate_in_one_text() {
        for (statement_text, expected_version) in [
            ("implementation(\"g.h:a-b:1.2\")", Some("1.2")),
            ("implementation 'g.h:a-b:1.2'", Some("1.2")),
            ("implementation('g.h:a-b')", None),
            ("implementation(\"g.h:a-b:\")", None),
            ("implementation(\"g.h:a-b:$version\")", Some("$version")),
            (
                "implementation(\"g.h:a-b:${libs.versions.x.get()}\")",
                Some("${libs.versions.x.get()}"),
            ),
            (
                "implementation(\"g.h:a-b:${property(\"a:b\")}\")",
                Some("${property(\"a:b\")}"),
            ),
            ("implementation(\"g.h:a-b:1.2:sources@jar\")", Some("1.2")),
            ("implementation(\"g.h:a-b:[1.0,2.0)\")", Some("[1.0,2.0)")),
            ("add(\"implementation\", \"g.h:a-b:1.2\")", Some("1.2")),
            ("\"implementation\"(\"g.h:a-b:1.2\")", Some("1.2")),
        ] {
            let expected_dependency = to_coordinate_dependency("g.h", "a-b", expected_version);
            assert_eq!(
                read_dependency(statement_text),
                Some(("implementation".to_owned(), Some(expected_dependency))),
                "{statement_text}"
            );
        }
    }

    #[test]
    fn reads_a_coordinate_in_parts() {
        for (statement_text, expected_version) in [
            ("api group: 'g', name: 'a', version: '1'", Some("1")),
            ("api(group = \"g\", name = \"a\", version = \"1\")", Some("1")),
            ("api([group: 'g', name: 'a', version: '1'])", Some("1")),
            ("api(\"g\", \"a\", \"1\")", Some("1")),
            ("api(group = \"g\", name = \"a\")", None),
            (
                "api group: 'g', name: 'a', version: jacksonVersion, classifier: 'x'",
                Some("${jacksonVersion}"),
            ),
            ("api(platform(group = \"g\", name = \"a\", version = \"1\"))", Some("1")),
            ("api(kotlin(\"a\", \"1\"))", Some("1")),
        ] {
            let Some((configuration_name, Some(gradle_dependency))) = read_dependency(statement_text) else {
                panic!("expected a dependency: {statement_text}");
            };

            // expect the coordinate that the Kotlin DSL defines for its own call
            let (group_id, artifact_id) = if statement_text.contains("kotlin") {
                ("org.jetbrains.kotlin", "kotlin-a")
            } else {
                ("g", "a")
            };
            let expected_dependency = GradleDependency {
                platform: statement_text.contains("platform").then_some(GradlePlatform::Platform),
                ..to_coordinate_dependency(group_id, artifact_id, expected_version)
            };
            assert_eq!(
                (configuration_name.as_str(), gradle_dependency),
                ("api", expected_dependency),
                "{statement_text}"
            );
        }
    }
}
