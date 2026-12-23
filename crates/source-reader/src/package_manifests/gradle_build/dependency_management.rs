//! Reads the BOMs that a `dependencyManagement` block of the Spring dependency management plugin imports, and the
//! properties that the file sets for an imported BOM.

use crate::package_manifests::gradle_build::BuildReader;
use crate::package_manifests::gradle_dependencies::is_spring_boot_bom;
use crate::package_manifests::gradle_statements::statement_parts::{
    split_arguments, split_call, split_leading_path, strip_square_brackets, to_accessor_path, to_call,
    to_named_argument, to_written_value,
};
use crate::package_manifests::gradle_tokens::GradleToken;
use crate::read_result::build_files::BuildConstant;
use crate::read_result::build_files::gradle_build_rows::GradleBomImport;

/// Reads `mavenBom("g:a:v")` of the `imports` block. The BOM is a coordinate as written, a catalog accessor or
/// Spring Boot's BOM. Any other import is computed and holds its line alone.
pub(super) fn to_bom_import(statement_tokens: &[GradleToken<'_>]) -> Option<GradleBomImport> {
    let (callee_path, call_tokens) = split_leading_path(statement_tokens);
    if callee_path != "mavenBom" {
        return None;
    }
    let (bom_tokens, _) = split_call(call_tokens);
    let line = statement_tokens.first()?.line;

    // read a coordinate as written
    if let [coordinate_token] = bom_tokens
        && coordinate_token.is_text()
    {
        return Some(GradleBomImport {
            coordinate: Some(coordinate_token.text.to_owned()),
            line,
            ..GradleBomImport::default()
        });
    }

    // read an accessor of a catalog entry or of Spring Boot's BOM
    let accessor_path = to_accessor_path(bom_tokens).unwrap_or_default();
    Some(GradleBomImport {
        catalog_accessor: accessor_path.strip_prefix("libs.").map(str::to_owned),
        is_spring_boot_bom: is_spring_boot_bom(&accessor_path),
        line,
        ..GradleBomImport::default()
    })
}

impl BuildReader<'_> {
    /// Reads `bomProperty("name", "value")` and `bomProperties(...)` of a `mavenBom` block.
    pub(super) fn read_bom_properties(&mut self, statement_tokens: &[GradleToken<'_>]) {
        // list each property as its name and the tokens of its value
        let (callee_path, call_tokens) = split_leading_path(statement_tokens);
        let (property_tokens, _) = split_call(call_tokens);
        let bom_properties = match (callee_path.as_str(), property_tokens) {
            ("bomProperty", [name_token, comma_token, value_tokens @ ..])
                if name_token.is_text() && comma_token.is_symbol(",") =>
            {
                vec![(name_token, value_tokens)]
            }
            ("bomProperties", _) => list_map_entries(property_tokens),
            _ => return,
        };

        // keep each property. a value that is no quoted text is kept as a template
        for (name_token, value_tokens) in bom_properties {
            let Some(property_value) = to_written_value(self.build_text, value_tokens) else {
                continue;
            };
            self.gradle_build.bom_properties.push(BuildConstant {
                name: name_token.text.to_owned(),
                value: property_value,
                line: name_token.line,
            });
        }
    }
}

/// Lists the entries of `mapOf("name" to "value")` or of a Groovy map as each name and the tokens of its value.
pub(super) fn list_map_entries<'tokens, 'text>(
    map_tokens: &'tokens [GradleToken<'text>],
) -> Vec<(&'tokens GradleToken<'text>, &'tokens [GradleToken<'text>])> {
    let entry_tokens = match to_call(map_tokens) {
        Some(("mapOf" | "mutableMapOf", entry_tokens)) => entry_tokens,
        _ => strip_square_brackets(map_tokens),
    };
    let map_entries = split_arguments(entry_tokens);
    map_entries.into_iter().filter_map(to_named_argument).collect()
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use crate::package_manifests::gradle_build::tests::read_build;

    #[test]
    fn reads_the_boms_and_the_properties_of_the_dependency_management() {
        let gradle_build = read_build(
            "build.gradle",
            "dependencyManagement {\n    imports {\n        \
             mavenBom \"org.springframework.cloud:spring-cloud-dependencies:${springCloudVersion}\"\n        \
             mavenBom(computeBom())\n        mavenBom(\"com.acme:platform:1\") {\n            \
             bomProperties(mapOf(\"a.version\" to \"1\", \"b.version\" to bVersion))\n            \
             bomProperties([c: '3'])\n            bomProperty(\"d.version\", libs.versions.d.get())\n        }\n    \
             }\n    dependencies {\n        dependency 'never:read:1'\n    }\n}",
        );
        assert_eq!(
            gradle_build["bomImports"],
            json!([
                {
                    "coordinate": "org.springframework.cloud:spring-cloud-dependencies:${springCloudVersion}",
                    "line": 3,
                },
                { "line": 4 },
                { "coordinate": "com.acme:platform:1", "line": 5 },
            ])
        );
        assert_eq!(
            gradle_build["bomProperties"],
            json!([
                { "name": "a.version", "value": "1", "line": 6 },
                { "name": "b.version", "value": "${bVersion}", "line": 6 },
                { "name": "c", "value": "3", "line": 7 },
                { "name": "d.version", "value": "${libs.versions.d.get()}", "line": 8 },
            ])
        );
        assert_eq!(
            (&gradle_build["dependencies"], &gradle_build["unreadableDependencies"]),
            (&json!([]), &json!([]))
        );
    }
}
