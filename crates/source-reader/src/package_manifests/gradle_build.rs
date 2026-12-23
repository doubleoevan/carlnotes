//! Reads what a `build.gradle` or a `build.gradle.kts` declares with a literal. Both DSLs go through one token
//! reader, so the same declarations give the same rows.

mod dependencies_block;
mod dependency_management;
mod managed_dependencies;
mod plugins_block;
mod project_properties;

use crate::package_manifests::gradle_build::dependency_management::to_bom_import;
use crate::package_manifests::gradle_build::managed_dependencies::DependencySet;
use crate::package_manifests::gradle_build::plugins_block::{to_applied_plugin, to_plugin};
use crate::package_manifests::gradle_statements::statement_parts::split_leading_path;
use crate::package_manifests::gradle_statements::{GradleStatements, ScriptEvent};
use crate::package_manifests::gradle_tokens::{GradleToken, TokenKind};
use crate::read_result::PackageManifest;
use crate::read_result::build_files::gradle_build_rows::{
    GradleBomImport, GradleBuild, GradlePlugin, GradleProjectGroup, ManagedVersionSource,
};

/// Lists the blocks that set a project's own properties by their dotted path from the top of the project. An extra
/// property that `buildscript` sets is the project's own.
const PROPERTY_BLOCKS: [&str; 7] = [
    "java",
    "java.toolchain",
    "kotlin",
    "kotlin.jvmToolchain",
    "ext",
    "buildscript",
    "buildscript.ext",
];

/// Lists the blocks of a `dependencies` block that hold rules for dependencies and declare none.
const DEPENDENCY_RULE_BLOCKS: [&str; 5] = [
    "components",
    "modules",
    "artifactTypes",
    "attributesSchema",
    "registerTransform",
];

/// Names the blocks whose statements the reader reads.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
enum BlockKind {
    /// Holds statements that set a project's own properties. The path names the property blocks around the
    /// statements, such as `java.toolchain`. The path is empty at the top of a project.
    Project(&'static str),
    /// Holds the dependencies of a project.
    Dependencies,
    /// Holds the plugins of the build file.
    Plugins,
    /// Holds the settings of the Spring dependency management plugin.
    DependencyManagement,
    /// Holds the BOMs that the Spring dependency management plugin imports.
    BomImports,
    /// Holds the properties that the file sets for one imported BOM.
    MavenBom,
    /// Holds the versions that the file sets for dependencies that name none.
    ManagedDependencies(ManagedVersionSource),
    /// Holds the artifacts of one group that the Spring dependency management plugin manages at one version.
    DependencySet,
    /// Holds statements that the reader skips, with every block inside.
    Skipped,
}

/// Holds one open block.
#[derive(Clone, Copy)]
struct GradleBlock {
    /// Says what the block holds.
    kind: BlockKind,
    /// Names the projects that the block declares for inside an `allprojects` or a `subprojects` block.
    applies_to: Option<GradleProjectGroup>,
}

/// Holds what the reader knows while it reads one build file.
struct BuildReader<'text> {
    /// Holds the build file's text.
    build_text: &'text str,
    /// Holds the rows that the reader has read.
    gradle_build: GradleBuild,
    /// Lists the open blocks from the outermost to the innermost.
    open_blocks: Vec<GradleBlock>,
    /// Holds what the entries of the latest `dependencySet` block share.
    dependency_set: Option<DependencySet>,
}

/// Reads a `build.gradle` or a `build.gradle.kts`.
pub fn read_gradle_build(build_path: &str, build_text: &str) -> Option<PackageManifest> {
    let mut gradle_statements = GradleStatements::new(build_path, build_text);
    let mut build_reader = BuildReader {
        build_text,
        gradle_build: GradleBuild {
            path: build_path.to_owned(),
            ..GradleBuild::default()
        },
        open_blocks: Vec::new(),
        dependency_set: None,
    };

    // read each statement inside the blocks that are open around it
    while let Some(script_event) = gradle_statements.next_event() {
        match script_event {
            ScriptEvent::Statement(statement_tokens) => {
                build_reader.read_statement(statement_tokens);
            }
            ScriptEvent::BlockStart(header_tokens) => build_reader.open_block(header_tokens),
            ScriptEvent::BlockEnd => {
                build_reader.open_blocks.pop();
            }
        }
    }
    Some(PackageManifest::GradleBuild(Box::new(build_reader.gradle_build)))
}

impl BuildReader<'_> {
    /// Returns the innermost open block. The top of the file is the build file's own project.
    fn to_innermost_block(&self) -> GradleBlock {
        self.open_blocks.last().copied().unwrap_or(GradleBlock {
            kind: BlockKind::Project(""),
            applies_to: None,
        })
    }

    /// Opens a block. The statement before the block's brace says what the block holds.
    fn open_block(&mut self, header_tokens: &[GradleToken<'_>]) {
        // read the statement before the brace. `mavenBom("g:a:v") { }` and `implementation("g:a:v") { }` are rows
        let is_dependency = self.read_statement(header_tokens);
        let outer_block = self.to_innermost_block();
        let (header_path, after_path) = split_leading_path(header_tokens);
        let header_name = if after_path.is_empty() {
            header_path.as_str()
        } else {
            ""
        };

        // find what the block holds from the block around it
        let is_top_block = self.open_blocks.is_empty();
        let can_hold_dependencies = !is_dependency && !is_dependency_rule(header_tokens);
        let block_kind = match (outer_block.kind, header_name) {
            (BlockKind::Project(""), "dependencies") => BlockKind::Dependencies,
            (BlockKind::Project(""), "allprojects" | "subprojects") => BlockKind::Project(""),
            (BlockKind::Project(""), "plugins") if is_top_block => BlockKind::Plugins,
            (BlockKind::Project(""), "dependencyManagement") => BlockKind::DependencyManagement,
            (BlockKind::Project(block_path), _) => to_property_block(block_path, header_name),
            (BlockKind::Dependencies, "constraints") => {
                BlockKind::ManagedDependencies(ManagedVersionSource::Constraint)
            }
            (BlockKind::Dependencies, _) if can_hold_dependencies => BlockKind::Dependencies,
            (BlockKind::DependencyManagement, "imports") => BlockKind::BomImports,
            (BlockKind::BomImports, _) if header_path == "mavenBom" => BlockKind::MavenBom,
            (BlockKind::DependencyManagement, "dependencies") => {
                BlockKind::ManagedDependencies(ManagedVersionSource::DependencyManagement)
            }
            (BlockKind::ManagedDependencies(_), _) if header_path == "dependencySet" => BlockKind::DependencySet,
            _ => BlockKind::Skipped,
        };
        let applies_to = match header_name {
            "allprojects" if block_kind == BlockKind::Project("") => Some(GradleProjectGroup::Allprojects),
            "subprojects" if block_kind == BlockKind::Project("") => Some(GradleProjectGroup::Subprojects),
            _ => outer_block.applies_to,
        };
        self.open_blocks.push(GradleBlock {
            kind: block_kind,
            applies_to,
        });
    }

    /// Reads one statement of the innermost open block. Says whether the statement declares a dependency.
    fn read_statement(&mut self, statement_tokens: &[GradleToken<'_>]) -> bool {
        let open_block = self.to_innermost_block();
        match open_block.kind {
            BlockKind::Project(block_path) => match to_applied_plugin(statement_tokens) {
                Some(gradle_plugin) if block_path.is_empty() => self.gradle_build.plugins.push(GradlePlugin {
                    applies_to: open_block.applies_to,
                    ..gradle_plugin
                }),
                _ => self.read_project_statement(block_path, statement_tokens),
            },
            BlockKind::Dependencies if !self.read_declared_constant(statement_tokens) => {
                return self.read_dependencies(statement_tokens, open_block.applies_to);
            }
            BlockKind::Plugins => self
                .gradle_build
                .plugins
                .extend(to_plugin(self.build_text, statement_tokens)),
            BlockKind::BomImports => {
                let bom_import = to_bom_import(statement_tokens).map(|bom_import| GradleBomImport {
                    applies_to: open_block.applies_to,
                    ..bom_import
                });
                self.gradle_build.bom_imports.extend(bom_import);
            }
            BlockKind::MavenBom => self.read_bom_properties(statement_tokens),
            BlockKind::ManagedDependencies(version_source) => {
                self.read_managed_dependencies(statement_tokens, version_source, open_block.applies_to);
            }
            BlockKind::DependencySet => self.read_dependency_set_entry(statement_tokens, open_block.applies_to),
            BlockKind::Dependencies | BlockKind::DependencyManagement | BlockKind::Skipped => {}
        }
        false
    }
}

/// Says whether the statement before a block's brace opens rules for dependencies.
fn is_dependency_rule(header_tokens: &[GradleToken<'_>]) -> bool {
    let first_token = header_tokens.first();
    first_token.is_some_and(|name_token| {
        name_token.kind == TokenKind::Name && DEPENDENCY_RULE_BLOCKS.contains(&name_token.text)
    })
}

/// Returns the property block that a name opens inside another property block, such as `toolchain` inside `java`.
/// Any other block is skipped.
fn to_property_block(outer_path: &str, header_name: &str) -> BlockKind {
    let block_path = join_path(outer_path, header_name);
    let block_path = block_path.strip_prefix("project.").unwrap_or(&block_path);

    // open a block that sets properties and skip any other block
    let property_block = PROPERTY_BLOCKS
        .iter()
        .copied()
        .find(|property_block| *property_block == block_path);
    property_block.map_or(BlockKind::Skipped, BlockKind::Project)
}

/// Joins the path of the blocks around a statement with the statement's own path.
fn join_path(block_path: &str, statement_path: &str) -> String {
    if block_path.is_empty() {
        statement_path.to_owned()
    } else {
        format!("{block_path}.{statement_path}")
    }
}

#[cfg(test)]
mod tests {
    use serde_json::{Value, json};

    use super::*;

    /// Holds a Groovy build file. Each declaration is on the line of the same declaration of the Kotlin build file.
    const GROOVY_BUILD: &str = r#"import org.springframework.boot.gradle.plugin.SpringBootPlugin

plugins {
    id 'java'
    id 'org.springframework.boot' version '3.5.0'
    id 'org.jetbrains.kotlin.jvm' version '2.1.0'
    alias(libs.plugins.spring.dependency.management)
}

def jacksonVersion = '2.19.0'
ext['junit.version'] = '5.12.0'
ext.guavaVersion = '33.4.0-jre'

java {
    toolchain {
        languageVersion = JavaLanguageVersion.of(21)
    }
}

dependencyManagement {
    imports {
        mavenBom 'org.springframework.cloud:spring-cloud-dependencies:2025.0.0'
        mavenBom(SpringBootPlugin.BOM_COORDINATES) {
            bomProperty 'jackson.version', '2.19.1'
            bomProperties(['kotlin.version': '2.1.0'])
        }
        mavenBom libs.testcontainers.bom
    }
}

dependencies {
    implementation 'com.fasterxml.jackson.core:jackson-databind:2.19.0'
    implementation "com.google.guava:guava:$guavaVersion"
    implementation "org.slf4j:slf4j-api:${libs.versions.slf4j.get()}"
    implementation 'org.springframework.boot:spring-boot-starter-web'
    implementation group: 'org.apache.commons', name: 'commons-lang3', version: '3.17.0'
    implementation platform('org.springframework.cloud:spring-cloud-dependencies:2025.0.0')
    implementation enforcedPlatform(SpringBootPlugin.BOM_COORDINATES)
    implementation project(':core')
    implementation project(path: ':shared')
    implementation projects.services.worker
    implementation libs.jackson.kotlin
    testImplementation libs.bundles.json
    integrationTestImplementation 'org.testcontainers:postgresql:1.21.0'
    runtimeOnly 'org.postgresql:postgresql:' + postgresVersion
    constraints {
        implementation 'org.yaml:snakeyaml:2.4'
    }
}
"#;

    /// Holds a Kotlin build file with the declarations of the Groovy build file.
    const KOTLIN_BUILD: &str = r#"import org.springframework.boot.gradle.plugin.SpringBootPlugin

plugins {
    java
    id("org.springframework.boot") version "3.5.0"
    kotlin("jvm") version "2.1.0"
    alias(libs.plugins.spring.dependency.management)
}

val jacksonVersion = "2.19.0"
extra["junit.version"] = "5.12.0"
val guavaVersion by extra("33.4.0-jre")

java {
    toolchain {
        languageVersion.set(JavaLanguageVersion.of(21))
    }
}

dependencyManagement {
    imports {
        mavenBom("org.springframework.cloud:spring-cloud-dependencies:2025.0.0")
        mavenBom(SpringBootPlugin.BOM_COORDINATES) {
            bomProperty("jackson.version", "2.19.1")
            bomProperties(mapOf("kotlin.version" to "2.1.0"))
        }
        mavenBom(libs.testcontainers.bom)
    }
}

dependencies {
    implementation("com.fasterxml.jackson.core:jackson-databind:2.19.0")
    implementation("com.google.guava:guava:$guavaVersion")
    implementation("org.slf4j:slf4j-api:${libs.versions.slf4j.get()}")
    implementation("org.springframework.boot:spring-boot-starter-web")
    implementation(group = "org.apache.commons", name = "commons-lang3", version = "3.17.0")
    implementation(platform("org.springframework.cloud:spring-cloud-dependencies:2025.0.0"))
    implementation(enforcedPlatform(SpringBootPlugin.BOM_COORDINATES))
    implementation(project(":core"))
    implementation(project(path = ":shared"))
    implementation(projects.services.worker)
    implementation(libs.jackson.kotlin)
    testImplementation(libs.bundles.json)
    "integrationTestImplementation"("org.testcontainers:postgresql:1.21.0")
    runtimeOnly("org.postgresql:postgresql:" + postgresVersion)
    constraints {
        implementation("org.yaml:snakeyaml:2.4")
    }
}
"#;

    /// Reads a build file and returns its rows as the JSON that the reader writes.
    pub(super) fn read_build(build_path: &str, build_text: &str) -> Value {
        serde_json::to_value(read_gradle_build(build_path, build_text)).unwrap()
    }

    /// Returns a dependency on a coordinate as JSON.
    pub(super) fn to_coordinate_row(configuration_name: &str, line: usize, coordinate_text: &str) -> Value {
        let coordinate_parts: Vec<_> = coordinate_text.split(':').collect();
        let mut coordinate_row = json!({ "groupId": coordinate_parts[0], "artifactId": coordinate_parts[1] });
        if let Some(coordinate_version) = coordinate_parts.get(2) {
            coordinate_row["version"] = json!(coordinate_version);
        }
        json!({ "configuration": configuration_name, "line": line, "coordinate": coordinate_row })
    }

    #[test]
    fn gives_the_same_rows_for_a_groovy_file_and_a_kotlin_file() {
        // read the same declarations from both DSLs. the path alone differs
        let mut groovy_build = read_build("build.gradle", GROOVY_BUILD);
        let kotlin_build = read_build("build.gradle.kts", KOTLIN_BUILD);
        groovy_build["path"] = json!("build.gradle.kts");
        assert_eq!(groovy_build, kotlin_build);

        // list the dependencies that the files name with a literal
        let cloud_bom = "org.springframework.cloud:spring-cloud-dependencies:2025.0.0";
        let mut cloud_platform = to_coordinate_row("implementation", 37, cloud_bom);
        cloud_platform["platform"] = json!("platform");
        let dependency_rows = json!([
            to_coordinate_row("implementation", 32, "com.fasterxml.jackson.core:jackson-databind:2.19.0"),
            to_coordinate_row("implementation", 33, "com.google.guava:guava:$guavaVersion"),
            to_coordinate_row("implementation", 34, "org.slf4j:slf4j-api:${libs.versions.slf4j.get()}"),
            to_coordinate_row("implementation", 35, "org.springframework.boot:spring-boot-starter-web"),
            to_coordinate_row("implementation", 36, "org.apache.commons:commons-lang3:3.17.0"),
            cloud_platform,
            { "configuration": "implementation", "line": 38, "platform": "enforcedPlatform", "isSpringBootBom": true },
            { "configuration": "implementation", "line": 39, "projectPath": ":core" },
            { "configuration": "implementation", "line": 40, "projectPath": ":shared" },
            { "configuration": "implementation", "line": 41, "projectPath": ":services:worker" },
            { "configuration": "implementation", "line": 42, "catalogAccessor": "jackson.kotlin" },
            { "configuration": "testImplementation", "line": 43, "catalogAccessor": "bundles.json" },
            to_coordinate_row("integrationTestImplementation", 44, "org.testcontainers:postgresql:1.21.0"),
        ]);
        assert_eq!(
            kotlin_build,
            json!({
                "manifestKind": "gradleBuild",
                "path": "build.gradle.kts",
                "dependencies": dependency_rows,
                "unreadableDependencies": [{ "configuration": "runtimeOnly", "line": 45 }],
                "managedDependencies": [{
                    "source": "constraint",
                    "configuration": "implementation",
                    "coordinate": { "groupId": "org.yaml", "artifactId": "snakeyaml", "version": "2.4" },
                    "line": 47,
                }],
                "plugins": [
                    { "id": "java", "line": 4 },
                    { "id": "org.springframework.boot", "version": "3.5.0", "line": 5 },
                    { "id": "org.jetbrains.kotlin.jvm", "version": "2.1.0", "line": 6 },
                    { "catalogAccessor": "spring.dependency.management", "line": 7 },
                ],
                "constants": [
                    { "name": "jacksonVersion", "value": "2.19.0", "line": 10 },
                    { "name": "junit.version", "value": "5.12.0", "line": 11 },
                    { "name": "guavaVersion", "value": "33.4.0-jre", "line": 12 },
                ],
                "bomImports": [
                    { "coordinate": cloud_bom, "line": 22 },
                    { "isSpringBootBom": true, "line": 23 },
                    { "catalogAccessor": "testcontainers.bom", "line": 27 },
                ],
                "bomProperties": [
                    { "name": "jackson.version", "value": "2.19.1", "line": 24 },
                    { "name": "kotlin.version", "value": "2.1.0", "line": 25 },
                ],
                "javaRelease": { "value": "21", "source": "javaToolchain", "line": 16 },
            })
        );
    }

    #[test]
    fn keeps_the_rows_before_hostile_nesting() {
        let deep_build = format!("dependencies {{\n  api 'g:a:1'\n{}", "x {\n".repeat(1_000_000));
        let deep_call = format!(
            "dependencies {{\n  api 'g:a:1'\n  api {}",
            "platform(".repeat(1_000_000)
        );
        for build_text in [deep_build, deep_call] {
            let gradle_build = read_build("build.gradle", &build_text);
            assert_eq!(
                gradle_build["dependencies"],
                json!([to_coordinate_row("api", 2, "g:a:1")])
            );
        }
    }
}
