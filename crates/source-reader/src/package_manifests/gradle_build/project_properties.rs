//! Reads the statements that set a project's constants and its Java release.

use crate::package_manifests::gradle_build::{BuildReader, join_path};
use crate::package_manifests::gradle_statements::statement_parts::{split_call, split_leading_path, to_call};
use crate::package_manifests::gradle_tokens::{GradleToken, TokenKind};
use crate::read_result::build_files::BuildConstant;
use crate::read_result::build_files::gradle_build_rows::{JavaRelease, JavaReleaseSource};

/// Lists the words before the keyword of a declaration.
const DECLARATION_MODIFIERS: [&str; 5] = ["const", "final", "internal", "private", "static"];

/// Lists the keywords that declare a constant. Groovy also declares a text with its type.
const DECLARATION_KEYWORDS: [&str; 4] = ["val", "var", "def", "String"];

impl BuildReader<'_> {
    /// Reads a statement that sets a constant or the Java release of a project.
    pub(super) fn read_project_statement(&mut self, block_path: &str, statement_tokens: &[GradleToken<'_>]) {
        // read a constant that the top of a project declares
        if block_path.is_empty() && self.read_declared_constant(statement_tokens) {
            return;
        }
        let Some(first_token) = statement_tokens.first() else {
            return;
        };

        // name the property by its path from the top of the project
        let (statement_path, after_path) = split_leading_path(statement_tokens);
        let property_path = join_path(block_path, &statement_path);
        let property_path = property_path.strip_prefix("project.").unwrap_or(&property_path);
        if let Some((property_name, property_value)) = to_extra_property(property_path, after_path) {
            self.gradle_build.constants.push(BuildConstant {
                name: property_name.to_owned(),
                value: property_value.to_owned(),
                line: first_token.line,
            });
            return;
        }

        // keep the release of the setting that the reader prefers and the first release of that setting
        let Some((release_source, release_text)) = to_java_release(property_path, after_path) else {
            return;
        };
        let kept_release = self.gradle_build.java_release.as_ref();
        if kept_release.is_none_or(|java_release| release_source < java_release.source) {
            self.gradle_build.java_release = Some(JavaRelease {
                value: release_text,
                source: release_source,
                line: first_token.line,
            });
        }
    }

    /// Reads a constant with a quoted text: `val a = "1"`, `def a = '1'` or `val a by extra("1")`. Says whether the
    /// statement declares a constant.
    pub(super) fn read_declared_constant(&mut self, statement_tokens: &[GradleToken<'_>]) -> bool {
        // skip the words before the keyword, such as `private` or `const`
        let is_modifier = |modifier_token: &&GradleToken<'_>| DECLARATION_MODIFIERS.contains(&modifier_token.text);
        let modifier_count = statement_tokens.iter().take_while(is_modifier).count();

        // find the keyword and the name of the declaration
        let [keyword_token, name_token, value_tokens @ ..] = &statement_tokens[modifier_count..] else {
            return false;
        };
        let has_keyword = keyword_token.kind == TokenKind::Name && DECLARATION_KEYWORDS.contains(&keyword_token.text);
        if !has_keyword || name_token.kind != TokenKind::Name {
            return false;
        }

        // skip a Kotlin type such as `: String` and read the text
        let value_tokens = match value_tokens {
            [colon_token, type_name, value_tokens @ ..]
                if colon_token.is_symbol(":") && type_name.kind == TokenKind::Name =>
            {
                value_tokens
            }
            _ => value_tokens,
        };
        let value_token = match value_tokens {
            [equals_token, value_token] if equals_token.is_symbol("=") => value_token,
            [by_token, delegate_tokens @ ..] if by_token.is_name("by") => match to_call(delegate_tokens) {
                Some(("extra", [value_token])) => value_token,
                _ => return false,
            },
            _ => return false,
        };
        if !value_token.is_text() {
            return false;
        }
        self.gradle_build.constants.push(BuildConstant {
            name: name_token.text.to_owned(),
            value: value_token.text.to_owned(),
            line: name_token.line,
        });
        true
    }
}

/// Reads an extra property with a quoted text as its name and its value: `ext["a"] = "1"`, `ext.a = '1'`,
/// `extra.set("a", "1")` or `a = '1'` inside `ext { }`.
fn to_extra_property<'statement>(
    property_path: &'statement str,
    after_path: &[GradleToken<'statement>],
) -> Option<(&'statement str, &'statement str)> {
    let property_path = property_path.strip_prefix("buildscript.").unwrap_or(property_path);
    let (property_name, value_token) = match (property_path, after_path) {
        // read `ext["a"] = "1"`
        ("ext" | "extra", [open_token, name_token, close_token, equals_token, value_token]) => {
            let is_assignment = open_token.is_symbol("[")
                && name_token.is_text()
                && close_token.is_symbol("]")
                && equals_token.is_symbol("=");
            (is_assignment.then_some(name_token.text)?, value_token)
        }
        // read `extra.set("a", "1")`
        ("ext.set" | "extra.set", [open_token, name_token, comma_token, value_token, close_token]) => {
            let is_call = open_token.is_symbol("(")
                && name_token.is_text()
                && comma_token.is_symbol(",")
                && close_token.is_symbol(")");
            (is_call.then_some(name_token.text)?, value_token)
        }
        // read `ext.a = '1'` and `a = '1'` inside `ext { }`
        (_, [equals_token, value_token]) if equals_token.is_symbol("=") => {
            let property_name = property_path
                .strip_prefix("ext.")
                .filter(|property_name| !property_name.contains('.'))?;
            (property_name, value_token)
        }
        _ => return None,
    };
    value_token.is_text().then_some((property_name, value_token.text))
}

/// Reads the Java release that a statement sets. Returns the setting and the release.
fn to_java_release(property_path: &str, after_path: &[GradleToken<'_>]) -> Option<(JavaReleaseSource, String)> {
    // find the setting. a property is set with `.set(...)` or with `=`
    let release_source = match property_path.strip_suffix(".set").unwrap_or(property_path) {
        "java.toolchain.languageVersion" => JavaReleaseSource::JavaToolchain,
        "kotlin.jvmToolchain" | "kotlin.jvmToolchain.languageVersion" => JavaReleaseSource::KotlinToolchain,
        "sourceCompatibility" | "java.sourceCompatibility" => JavaReleaseSource::SourceCompatibility,
        _ => return None,
    };
    let release_tokens = match after_path {
        [equals_token, release_tokens @ ..] if equals_token.is_symbol("=") => release_tokens,
        _ => split_call(after_path).0,
    };
    Some((release_source, to_release_number(release_tokens)?))
}

/// Reads a release such as `21`, `'17'`, `1.8`, `JavaVersion.VERSION_17` or `JavaLanguageVersion.of(21)` as its
/// number. `1.8` and `VERSION_1_8` are release 8.
fn to_release_number(release_tokens: &[GradleToken<'_>]) -> Option<String> {
    // unwrap `JavaLanguageVersion.of(21)` and `JavaVersion.toVersion("17")`
    let (callee_path, call_tokens) = split_leading_path(release_tokens);
    let is_wrapped = matches!(callee_path.as_str(), "JavaLanguageVersion.of" | "JavaVersion.toVersion");
    let release_tokens = if is_wrapped {
        split_call(call_tokens).0
    } else {
        release_tokens
    };

    // read a number, a quoted number or a constant of `JavaVersion`
    let release_text = match release_tokens {
        [number_token] if matches!(number_token.kind, TokenKind::Number | TokenKind::Text) => {
            number_token.text.to_owned()
        }
        // read `VERSION_1_8` as `1.8`
        [java_version, point_token, constant_token]
            if java_version.is_name("JavaVersion") && point_token.is_symbol(".") =>
        {
            constant_token.text.strip_prefix("VERSION_")?.replace('_', ".")
        }
        _ => return None,
    };
    let release_text = release_text.strip_prefix("1.").unwrap_or(&release_text);
    let is_number = !release_text.is_empty() && release_text.bytes().all(|release_byte| release_byte.is_ascii_digit());
    is_number.then(|| release_text.to_owned())
}

#[cfg(test)]
mod tests {
    use serde_json::{Value, json};

    use crate::package_manifests::gradle_build::tests::read_build;

    #[test]
    fn reads_the_constants_that_hold_a_quoted_text() {
        // mix the forms of both DSLs. the reader reads the same tokens from both
        let gradle_build = read_build(
            "build.gradle.kts",
            "val one = \"1\"\nvar two: String = \"2\"\nconst val THREE = \"3\"\nval four by extra(\"4\")\n\
             extra[\"five.version\"] = \"5\"\nextra.set(\"six\", \"6\")\nproject.ext.seven = \"7\"\next {\n    \
             eight = '8'\n    set('nine', '9')\n}\nval computed = one + two\nval number = 10\nversion = \"1.0.0\"\n\
             tasks.register(\"x\") {\n    val hidden = \"no\"\n}\ndependencies {\n    val ten = \"10\"\n}",
        );
        let to_constant = |constant_name: &str, constant_value: &str, line: usize| json!({ "name": constant_name, "value": constant_value, "line": line });
        assert_eq!(
            gradle_build["constants"],
            json!([
                to_constant("one", "1", 1),
                to_constant("two", "2", 2),
                to_constant("THREE", "3", 3),
                to_constant("four", "4", 4),
                to_constant("five.version", "5", 5),
                to_constant("six", "6", 6),
                to_constant("seven", "7", 7),
                to_constant("eight", "8", 9),
                to_constant("nine", "9", 10),
                to_constant("ten", "10", 19),
            ])
        );
    }

    #[test]
    fn reads_the_java_release_from_each_setting() {
        for (build_text, java_release) in [
            (
                "java { toolchain { languageVersion.set(JavaLanguageVersion.of(21)) } }",
                Some(("21", "javaToolchain")),
            ),
            (
                "java.toolchain.languageVersion = JavaLanguageVersion.of(17)",
                Some(("17", "javaToolchain")),
            ),
            (
                "java {\n  toolchain.languageVersion.set(JavaLanguageVersion.of(11))\n}",
                Some(("11", "javaToolchain")),
            ),
            ("kotlin { jvmToolchain(21) }", Some(("21", "kotlinToolchain"))),
            ("kotlin.jvmToolchain(17)", Some(("17", "kotlinToolchain"))),
            (
                "kotlin { jvmToolchain { languageVersion.set(JavaLanguageVersion.of(11)) } }",
                Some(("11", "kotlinToolchain")),
            ),
            (
                "sourceCompatibility = JavaVersion.VERSION_17",
                Some(("17", "sourceCompatibility")),
            ),
            (
                "sourceCompatibility = JavaVersion.VERSION_1_8",
                Some(("8", "sourceCompatibility")),
            ),
            ("sourceCompatibility = '17'", Some(("17", "sourceCompatibility"))),
            ("sourceCompatibility = 1.8", Some(("8", "sourceCompatibility"))),
            (
                "sourceCompatibility JavaVersion.VERSION_11",
                Some(("11", "sourceCompatibility")),
            ),
            (
                "java.sourceCompatibility = JavaVersion.VERSION_11",
                Some(("11", "sourceCompatibility")),
            ),
            (
                "java { sourceCompatibility = JavaVersion.toVersion(\"17\") }",
                Some(("17", "sourceCompatibility")),
            ),
            ("sourceCompatibility = javaVersion", None),
            (
                "java { toolchain { languageVersion.set(JavaLanguageVersion.of(javaVersion)) } }",
                None,
            ),
            ("targetCompatibility = 17", None),
            ("buildscript { sourceCompatibility = 17 }", None),
        ] {
            // expect the release on the line of its setting. the file with two lines sets it on the second line
            let gradle_build = read_build("build.gradle", build_text);
            let line = 1 + usize::from(build_text.contains('\n'));
            let expected_release = java_release.map_or(
                Value::Null,
                |(release_text, release_source)| json!({ "value": release_text, "source": release_source, "line": line }),
            );
            assert_eq!(
                gradle_build.get("javaRelease").unwrap_or(&Value::Null),
                &expected_release,
                "{build_text}"
            );
        }
    }

    #[test]
    fn prefers_the_java_toolchain_then_the_kotlin_toolchain() {
        let compatibility_settings = "sourceCompatibility = JavaVersion.VERSION_11\nkotlin { jvmToolchain(17) }\n";
        let toolchain_settings = "java { toolchain { languageVersion.set(JavaLanguageVersion.of(21)) } }\n\
                          java { toolchain { languageVersion.set(JavaLanguageVersion.of(25)) } }\n";
        assert_eq!(
            read_build("build.gradle.kts", compatibility_settings)["javaRelease"],
            json!({ "value": "17", "source": "kotlinToolchain", "line": 2 })
        );
        assert_eq!(
            read_build(
                "build.gradle.kts",
                &format!("{compatibility_settings}{toolchain_settings}")
            )["javaRelease"],
            json!({ "value": "21", "source": "javaToolchain", "line": 3 })
        );
        assert_eq!(
            read_build(
                "build.gradle.kts",
                &format!("{toolchain_settings}{compatibility_settings}")
            )["javaRelease"],
            json!({ "value": "21", "source": "javaToolchain", "line": 1 })
        );
    }
}
