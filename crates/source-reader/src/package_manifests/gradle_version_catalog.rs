//! Reads the versions, libraries, bundles and plugins of a Gradle version catalog, `gradle/libs.versions.toml`, each
//! with the line of its name. A name stays as written. `jackson-databind` is not yet the accessor `jackson.databind`.

use toml::Spanned;
use toml::de::{DeTable, DeValue};

use crate::package_manifests::line_counter::LineCounter;
use crate::read_result::PackageManifest;
use crate::read_result::build_files::gradle_version_catalog_rows::{
    CatalogBundle, CatalogLibrary, CatalogPlugin, CatalogVersion, GradleVersionCatalog,
};
use crate::repository_path::{to_file_name, to_folder};

/// Limits the bytes of a catalog that the reader parses because the parsed tables take many times the file's size
/// in memory. A real catalog is a few kilobytes.
const MAXIMUM_CATALOG_BYTES: usize = 1024 * 1024;

/// Names the tables of a catalog that the reader reads.
const CATALOG_TABLE_NAMES: [&str; 4] = ["versions", "libraries", "bundles", "plugins"];

/// Names the parts of a rich version that hold a version. The reader prefers an earlier part to a later part.
const RICH_VERSION_KEYS: [&str; 3] = ["strictly", "require", "prefer"];

/// Holds one entry of a catalog table.
struct CatalogEntry<'catalog> {
    /// Holds the entry's name as written.
    alias: &'catalog str,
    /// Holds the entry's value.
    value: &'catalog DeValue<'catalog>,
    /// Holds the line of the entry's name.
    line: usize,
}

/// Reads a `gradle/libs.versions.toml`. Returns nothing for a file in another folder, for a file past the byte
/// limit and for a file that is no TOML.
pub fn read_gradle_version_catalog(catalog_path: &str, catalog_text: &str) -> Option<PackageManifest> {
    let is_catalog =
        to_file_name(catalog_path) == "libs.versions.toml" && to_file_name(to_folder(catalog_path)) == "gradle";
    if !is_catalog || catalog_text.len() > MAXIMUM_CATALOG_BYTES {
        return None;
    }
    let catalog_tables = DeTable::parse(catalog_text).ok()?;

    // list the entries of the four tables with the offset of each name
    let mut catalog_entries = Vec::new();
    for table_name in CATALOG_TABLE_NAMES {
        let catalog_table = catalog_tables.get_ref().get(table_name);
        let catalog_table = catalog_table.and_then(|catalog_table| catalog_table.get_ref().as_table());
        for (entry_alias, entry_value) in catalog_table.into_iter().flatten() {
            catalog_entries.push((entry_alias.span().start, table_name, entry_alias, entry_value));
        }
    }

    // read the entries in file order with the line of each name. a parsed table sorts its entries by name
    catalog_entries.sort_unstable_by_key(|(entry_offset, ..)| *entry_offset);
    let mut line_counter = LineCounter::new(catalog_text);
    let mut version_catalog = GradleVersionCatalog {
        path: catalog_path.to_owned(),
        ..GradleVersionCatalog::default()
    };
    for (entry_offset, table_name, entry_alias, entry_value) in catalog_entries {
        let catalog_entry = CatalogEntry {
            alias: entry_alias.get_ref(),
            value: entry_value.get_ref(),
            line: line_counter.to_line(entry_offset),
        };
        match table_name {
            "versions" => version_catalog.versions.extend(to_version(&catalog_entry)),
            "libraries" => version_catalog.libraries.extend(to_library(&catalog_entry)),
            "bundles" => version_catalog.bundles.extend(to_bundle(&catalog_entry)),
            _ => version_catalog.plugins.extend(to_plugin(&catalog_entry)),
        }
    }
    Some(PackageManifest::GradleVersionCatalog(Box::new(version_catalog)))
}

/// Reads an entry of `[versions]`.
fn to_version(catalog_entry: &CatalogEntry<'_>) -> Option<CatalogVersion> {
    Some(CatalogVersion {
        name: catalog_entry.alias.to_owned(),
        version: to_version_text(catalog_entry.value)?,
        line: catalog_entry.line,
    })
}

/// Reads an entry of `[libraries]` in one of its three forms: `"group:name:version"`, a table with `module` or a
/// table with `group` and `name`.
fn to_library(catalog_entry: &CatalogEntry<'_>) -> Option<CatalogLibrary> {
    // find the module. the short form holds the version after the module
    let library_value = catalog_entry.value;
    let short_form = library_value
        .as_str()
        .and_then(|coordinate_text| coordinate_text.rsplit_once(':'));
    let module_text = short_form
        .map(|(module_text, _)| module_text)
        .or_else(|| to_field_text(library_value, "module"));
    let (group_id, artifact_id) = match module_text {
        Some(module_text) => module_text.split_once(':')?,
        None => (
            to_field_text(library_value, "group")?,
            to_field_text(library_value, "name")?,
        ),
    };
    if group_id.is_empty() || artifact_id.is_empty() || artifact_id.contains(':') {
        return None;
    }

    // find the version or the `[versions]` entry that names it
    let (library_version, version_ref) = match short_form {
        Some((_, library_version)) => (Some(library_version.to_owned()), None),
        None => to_version_and_reference(library_value),
    };
    Some(CatalogLibrary {
        alias: catalog_entry.alias.to_owned(),
        group_id: group_id.to_owned(),
        artifact_id: artifact_id.to_owned(),
        version: library_version,
        version_ref,
        line: catalog_entry.line,
    })
}

/// Reads the names of the libraries that an entry of `[bundles]` holds.
fn to_bundle(catalog_entry: &CatalogEntry<'_>) -> Option<CatalogBundle> {
    let library_aliases = catalog_entry.value.as_array()?;
    let to_alias = |alias_value: &Spanned<DeValue<'_>>| alias_value.get_ref().as_str().map(str::to_owned);
    Some(CatalogBundle {
        alias: catalog_entry.alias.to_owned(),
        libraries: library_aliases.iter().filter_map(to_alias).collect(),
        line: catalog_entry.line,
    })
}

/// Reads an entry of `[plugins]`: `"id:version"` or a table with `id` and a version.
fn to_plugin(catalog_entry: &CatalogEntry<'_>) -> Option<CatalogPlugin> {
    let plugin_value = catalog_entry.value;
    let short_form = plugin_value
        .as_str()
        .and_then(|id_and_version| id_and_version.split_once(':'));
    let (plugin_id, (plugin_version, version_ref)) = match short_form {
        Some((plugin_id, plugin_version)) => (plugin_id, (Some(plugin_version.to_owned()), None)),
        None => (
            to_field_text(plugin_value, "id")?,
            to_version_and_reference(plugin_value),
        ),
    };
    (!plugin_id.is_empty()).then(|| CatalogPlugin {
        alias: catalog_entry.alias.to_owned(),
        id: plugin_id.to_owned(),
        version: plugin_version,
        version_ref,
        line: catalog_entry.line,
    })
}

/// Reads the `version` of a library's or a plugin's table. The table holds the version, or `version.ref` names an entry
/// of `[versions]`.
fn to_version_and_reference(entry_table: &DeValue<'_>) -> (Option<String>, Option<String>) {
    let version_value = entry_table.get("version").map(Spanned::get_ref);
    let version_ref = version_value.and_then(|version_value| to_field_text(version_value, "ref"));
    let version_text = version_value
        .filter(|_| version_ref.is_none())
        .and_then(to_version_text);
    (version_text, version_ref.map(str::to_owned))
}

/// Reads a version from a text or from the first of `strictly`, `require` and `prefer` that a rich version holds.
fn to_version_text(version_value: &DeValue<'_>) -> Option<String> {
    let rich_version = RICH_VERSION_KEYS
        .iter()
        .find_map(|version_key| to_field_text(version_value, version_key));
    version_value.as_str().or(rich_version).map(str::to_owned)
}

/// Returns the text of a field of a table, such as the `module` of a library.
fn to_field_text<'catalog>(field_table: &'catalog DeValue<'_>, field_name: &str) -> Option<&'catalog str> {
    field_table.get(field_name)?.get_ref().as_str()
}

#[cfg(test)]
mod tests {
    use serde_json::{Value, json};

    use super::*;

    /// Holds a catalog with every form of entry.
    const CATALOG: &str = r#"[versions]
jackson = "2.19.0"
guava = { strictly = "[32.0, 34.0[", prefer = "33.4.0-jre" }
slf4j = { require = "2.0.17", prefer = "2.0.16" }
kotlin = { prefer = "2.1.0" }

[libraries]
jackson-databind = { module = "com.fasterxml.jackson.core:jackson-databind", version.ref = "jackson" }
guava = { group = "com.google.guava", name = "guava", version.ref = "guava" }
commons-lang3 = "org.apache.commons:commons-lang3:3.17.0"
junit-jupiter = { module = "org.junit.jupiter:junit-jupiter", version = "5.12.0" }
spring-boot-starter-web = { module = "org.springframework.boot:spring-boot-starter-web" }
slf4j-api = { module = "org.slf4j:slf4j-api", version = { strictly = "2.0.17" } }

[bundles]
json = ["jackson-databind", "commons-lang3"]

[plugins]
spring-boot = { id = "org.springframework.boot", version.ref = "springBoot" }
kotlin-jvm = "org.jetbrains.kotlin.jvm:2.1.0"
versions = { id = "com.github.ben-manes.versions", version = "0.52.0" }
"#;

    /// Reads a catalog and returns its rows as the JSON that the reader writes.
    fn read_catalog(catalog_text: &str) -> Value {
        serde_json::to_value(read_gradle_version_catalog("gradle/libs.versions.toml", catalog_text)).unwrap()
    }

    /// Returns a library with no version as JSON. The module is the group and the artifact around a colon.
    fn to_library_row(library_alias: &str, line: usize, module_text: &str) -> Value {
        let (group_id, artifact_id) = module_text.split_once(':').unwrap();
        json!({ "alias": library_alias, "groupId": group_id, "artifactId": artifact_id, "line": line })
    }

    #[test]
    fn reads_the_versions_the_libraries_the_bundles_and_the_plugins() {
        // name each library by its alias, its line and its module
        let mut jackson_databind = to_library_row("jackson-databind", 8, "com.fasterxml.jackson.core:jackson-databind");
        let mut guava_row = to_library_row("guava", 9, "com.google.guava:guava");
        let mut commons_lang3 = to_library_row("commons-lang3", 10, "org.apache.commons:commons-lang3");
        let mut junit_jupiter = to_library_row("junit-jupiter", 11, "org.junit.jupiter:junit-jupiter");
        let mut slf4j_api = to_library_row("slf4j-api", 13, "org.slf4j:slf4j-api");

        // add the version or the version reference that each library holds
        jackson_databind["versionRef"] = json!("jackson");
        guava_row["versionRef"] = json!("guava");
        commons_lang3["version"] = json!("3.17.0");
        junit_jupiter["version"] = json!("5.12.0");
        slf4j_api["version"] = json!("2.0.17");
        assert_eq!(
            read_catalog(CATALOG),
            json!({
                "manifestKind": "gradleVersionCatalog",
                "path": "gradle/libs.versions.toml",
                "versions": [
                    { "name": "jackson", "version": "2.19.0", "line": 2 },
                    { "name": "guava", "version": "[32.0, 34.0[", "line": 3 },
                    { "name": "slf4j", "version": "2.0.17", "line": 4 },
                    { "name": "kotlin", "version": "2.1.0", "line": 5 },
                ],
                "libraries": [
                    jackson_databind,
                    guava_row,
                    commons_lang3,
                    junit_jupiter,
                    to_library_row("spring-boot-starter-web", 12, "org.springframework.boot:spring-boot-starter-web"),
                    slf4j_api,
                ],
                "bundles": [{ "alias": "json", "libraries": ["jackson-databind", "commons-lang3"], "line": 16 }],
                "plugins": [
                    {
                        "alias": "spring-boot",
                        "id": "org.springframework.boot",
                        "versionRef": "springBoot",
                        "line": 19,
                    },
                    { "alias": "kotlin-jvm", "id": "org.jetbrains.kotlin.jvm", "version": "2.1.0", "line": 20 },
                    { "alias": "versions", "id": "com.github.ben-manes.versions", "version": "0.52.0", "line": 21 },
                ],
            })
        );
    }

    #[test]
    fn reads_tables_of_their_own_and_dotted_names_in_file_order() {
        let version_catalog = read_catalog(
            "[plugins]\nzeta = \"com.acme.zeta:1\"\nalpha.id = \"com.acme.alpha\"\nalpha.version.ref = \"acme\"\n\n\
             [libraries.zeta-core]\nmodule = \"com.acme:zeta-core\"\nversion.ref = \"acme\"\n\n\
             [libraries.alpha-core]\ngroup = \"com.acme\"\nname = \"alpha-core\"\nversion = \"2\"\n\n\
             [versions]\nacme = \"1\"\n",
        );
        assert_eq!(
            version_catalog["plugins"],
            json!([
                { "alias": "zeta", "id": "com.acme.zeta", "version": "1", "line": 2 },
                { "alias": "alpha", "id": "com.acme.alpha", "versionRef": "acme", "line": 3 },
            ])
        );
        assert_eq!(
            version_catalog["libraries"],
            json!([
                {
                    "alias": "zeta-core",
                    "groupId": "com.acme",
                    "artifactId": "zeta-core",
                    "versionRef": "acme",
                    "line": 6,
                },
                {
                    "alias": "alpha-core",
                    "groupId": "com.acme",
                    "artifactId": "alpha-core",
                    "version": "2",
                    "line": 10,
                },
            ])
        );
        assert_eq!(
            version_catalog["versions"],
            json!([{ "name": "acme", "version": "1", "line": 16 }])
        );
    }

    #[test]
    fn skips_an_entry_that_names_nothing() {
        let version_catalog = read_catalog(
            "[versions]\nnumber = 1\nrejected = { reject = \"1\" }\n[libraries]\nno-colon = \"guava\"\n\
             two-parts = \"com.google.guava:guava\"\nfour-parts = \"g:a:1:sources\"\nno-module = { version = \"1\" }\n\
             no-name = { group = \"g\" }\nempty-group = { module = \":a\" }\nlong-module = { module = \"g:a:b\" }\n\
             [bundles]\nno-list = \"guava\"\nmixed = [\"guava\", 1]\n[plugins]\nno-version = \"com.acme.plugin\"\n\
             no-id = { version = \"1\" }\nempty-id = \":1\"\nplain = { id = \"com.acme.plain\" }\n",
        );
        assert_eq!(
            version_catalog,
            json!({
                "manifestKind": "gradleVersionCatalog",
                "path": "gradle/libs.versions.toml",
                "versions": [],
                "libraries": [],
                "bundles": [{ "alias": "mixed", "libraries": ["guava"], "line": 14 }],
                "plugins": [{ "alias": "plain", "id": "com.acme.plain", "line": 19 }],
            })
        );
    }

    #[test]
    fn returns_nothing_for_a_file_that_is_no_catalog() {
        let long_catalog = format!(
            "[versions]\n{}",
            "# a long comment\n".repeat(MAXIMUM_CATALOG_BYTES / 16)
        );
        let deep_catalog = format!("[versions]\nx = {}", "[".repeat(100_000));
        for (catalog_path, catalog_text, is_catalog) in [
            ("gradle/libs.versions.toml", "", true),
            ("services/api/gradle/libs.versions.toml", CATALOG, true),
            ("libs.versions.toml", CATALOG, false),
            ("gradle/wrapper/libs.versions.toml", CATALOG, false),
            ("gradle/libs.versions.toml", "[versions", false),
            ("gradle/libs.versions.toml", long_catalog.as_str(), false),
            ("gradle/libs.versions.toml", deep_catalog.as_str(), false),
        ] {
            let version_catalog = read_gradle_version_catalog(catalog_path, catalog_text);
            assert_eq!(
                version_catalog.is_some(),
                is_catalog,
                "{catalog_path}: {} bytes",
                catalog_text.len()
            );
        }
    }
}
