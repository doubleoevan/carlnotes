//! Reads the statements of the `plugins` block and each `apply` statement as plugin rows.

use crate::package_manifests::gradle_statements::statement_parts::{
    split_arguments, split_call, split_leading_path, to_accessor_path, to_literal, to_named_argument, to_written_value,
};
use crate::package_manifests::gradle_tokens::{GradleToken, TokenKind};
use crate::read_result::build_files::gradle_build_rows::GradlePlugin;

/// Reads one statement of the `plugins` block: `id("x") version "1"`, `kotlin("jvm")`, `alias(libs.plugins.x)` or
/// a plugin's name alone, such as `java`.
pub(super) fn to_plugin(build_text: &str, statement_tokens: &[GradleToken<'_>]) -> Option<GradlePlugin> {
    let [callee_token, call_tokens @ ..] = statement_tokens else {
        return None;
    };
    if callee_token.kind != TokenKind::Name {
        return None;
    }

    // read a name alone as a core plugin, such as `java` or `application apply false`
    if !matches!(callee_token.text, "id" | "kotlin" | "alias") {
        return Some(GradlePlugin {
            id: Some(callee_token.text.to_owned()),
            version: to_plugin_version(build_text, call_tokens),
            line: callee_token.line,
            ..GradlePlugin::default()
        });
    }

    // split the plugin from what follows it. a Groovy command names the plugin with its first token
    let is_call = call_tokens.first()?.is_symbol("(");
    let (plugin_tokens, after_plugin) = if is_call {
        split_call(call_tokens)
    } else {
        call_tokens.split_at(1)
    };
    let (plugin_id, catalog_accessor) = match callee_token.text {
        "id" => (Some(to_literal(plugin_tokens)?.to_owned()), None),
        "kotlin" => (
            Some(format!("org.jetbrains.kotlin.{}", to_literal(plugin_tokens)?)),
            None,
        ),
        _ => {
            let accessor_path = to_accessor_path(plugin_tokens)?;
            (None, Some(accessor_path.strip_prefix("libs.plugins.")?.to_owned()))
        }
    };
    Some(GradlePlugin {
        id: plugin_id,
        catalog_accessor,
        version: to_plugin_version(build_text, after_plugin),
        line: callee_token.line,
        ..GradlePlugin::default()
    })
}

/// Reads `apply plugin: 'x'` or `apply(plugin = "x")` as the plugin that a project applies. The statement names no
/// version. The build file that loads the plugin sets it.
pub(super) fn to_applied_plugin(statement_tokens: &[GradleToken<'_>]) -> Option<GradlePlugin> {
    let (callee_path, call_tokens) = split_leading_path(statement_tokens);
    if callee_path != "apply" {
        return None;
    }

    // read the one argument that names the plugin
    let call_arguments = split_arguments(split_call(call_tokens).0);
    let [call_argument] = call_arguments.as_slice() else {
        return None;
    };
    let (argument_name, id_tokens) = to_named_argument(call_argument)?;

    // skip `apply from: 'other.gradle'`, which applies a script
    if argument_name.text != "plugin" {
        return None;
    }
    Some(GradlePlugin {
        id: Some(to_literal(id_tokens)?.to_owned()),
        line: argument_name.line,
        ..GradlePlugin::default()
    })
}

/// Returns the version after a plugin as written: `version "1"` or `.version("1")`, up to `apply false`.
fn to_plugin_version(build_text: &str, after_plugin: &[GradleToken<'_>]) -> Option<String> {
    let find_word = |script_tokens: &[GradleToken<'_>], word: &str| {
        let mut every_token = script_tokens.iter();
        every_token.position(|script_token| script_token.is_name(word))
    };

    // take the tokens between the two words
    let version_tokens = &after_plugin[find_word(after_plugin, "version")? + 1..];
    let apply_index = find_word(version_tokens, "apply");
    let version_tokens = &version_tokens[..apply_index.unwrap_or(version_tokens.len())];
    to_written_value(build_text, split_call(version_tokens).0)
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use crate::package_manifests::gradle_build::tests::read_build;

    #[test]
    fn reads_the_plugins_of_the_plugins_block() {
        let kotlin_build = read_build(
            "build.gradle.kts",
            "plugins {\n    `java-library`\n    application apply false\n    \
             id(\"org.springframework.boot\") version \"3.5.0\" apply false\n    \
             id(\"io.spring.dependency-management\").version(\"1.1.7\")\n    \
             kotlin(\"plugin.spring\") version libs.versions.kotlin\n    \
             alias(libs.plugins.spring.boot) apply false\n    id(\"com.acme.conventions\")\n    id(pluginId)\n}\n\
             subprojects {\n    plugins {\n        id(\"never.read\")\n    }\n}",
        );
        let groovy_build = read_build(
            "build.gradle",
            "plugins { id 'a' version '1' apply false; id \"b\" version \"${bVersion}\" }",
        );
        assert_eq!(
            kotlin_build["plugins"],
            json!([
                { "id": "java-library", "line": 2 },
                { "id": "application", "line": 3 },
                { "id": "org.springframework.boot", "version": "3.5.0", "line": 4 },
                { "id": "io.spring.dependency-management", "version": "1.1.7", "line": 5 },
                { "id": "org.jetbrains.kotlin.plugin.spring", "version": "${libs.versions.kotlin}", "line": 6 },
                { "catalogAccessor": "spring.boot", "line": 7 },
                { "id": "com.acme.conventions", "line": 8 },
            ])
        );
        assert_eq!(
            groovy_build["plugins"],
            json!([
                { "id": "a", "version": "1", "line": 1 },
                { "id": "b", "version": "${bVersion}", "line": 1 },
            ])
        );
    }

    #[test]
    fn reads_the_plugins_that_a_project_applies() {
        let gradle_build = read_build(
            "build.gradle",
            "apply plugin: 'java'\napply from: 'never.gradle'\napply plugin: SomePlugin\nsubprojects {\n    \
             apply plugin: 'org.springframework.boot'\n    apply(plugin = \"io.spring.dependency-management\")\n    \
             java {\n        apply plugin: 'never.read'\n    }\n}\nproject(':api') {\n    apply plugin: 'never.read'\n}",
        );
        assert_eq!(
            gradle_build["plugins"],
            json!([
                { "id": "java", "line": 1 },
                { "id": "org.springframework.boot", "appliesTo": "subprojects", "line": 5 },
                { "id": "io.spring.dependency-management", "appliesTo": "subprojects", "line": 6 },
            ])
        );
    }
}
