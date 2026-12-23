//! Tests the index of Cargo packages through whole manifests.

use super::*;
use crate::import_resolver::to_selection;

/// Indexes the packages of a selection. A file that is not a manifest needs no text.
fn read_packages(package_files: &[(&str, &str)]) -> CargoPackages {
    let (paths, manifest_texts) = to_selection(package_files, |path| path.ends_with("Cargo.toml"));
    CargoPackages::read(&manifest_texts, &paths, &SelectedPaths::new(&paths))
}

/// Finds one dependency of a package by its key and its table.
fn find_dependency<'packages>(
    cargo_package: &'packages CargoPackage,
    dependency_key: &str,
    dependency_group: &str,
) -> &'packages CargoDependency {
    cargo_package
        .dependencies
        .iter()
        .find(|dependency| dependency.dependency_key == dependency_key && dependency.group == dependency_group)
        .unwrap()
}

#[test]
fn reads_the_package_and_its_library_name() {
    let cargo_packages = read_packages(&[
        (
            "Cargo.toml",
            "[package]\nname = \"parcel-tracker\"\nedition = \"2021\"\nrust-version = \"1.85\"\n",
        ),
        (
            "store/Cargo.toml",
            "[package]\nname = \"parcel-store\"\npublish = false\n[lib]\nname = \"store\"\n",
        ),
        ("store/src/lib.rs", ""),
    ]);
    let root_package = cargo_packages.package_of_manifest("Cargo.toml").unwrap();
    assert_eq!(root_package.name.as_deref(), Some("parcel-tracker"));
    assert_eq!(root_package.library_name, "parcel_tracker");
    assert_eq!(
        (root_package.is_2015_edition, root_package.is_publishable),
        (false, true)
    );
    assert_eq!(root_package.rust_version.as_deref(), Some("1.85"));

    // a library table can give the library another name, and no edition means 2015
    let store_package = cargo_packages.package_of_manifest("store/Cargo.toml").unwrap();
    assert_eq!(store_package.library_name, "store");
    assert_eq!(
        (store_package.is_2015_edition, store_package.is_publishable),
        (true, false)
    );
    assert_eq!(store_package.library_root.as_deref(), Some("store/src/lib.rs"));
}

#[test]
fn inherits_the_edition_the_rust_version_and_the_publish_setting_from_the_workspace_root() {
    let cargo_packages = read_packages(&[
        (
            "Cargo.toml",
            "[workspace]\nmembers = [\"api\"]\n[workspace.package]\nedition = \"2021\"\nrust-version = \"1.80\"\npublish = false\n",
        ),
        (
            "api/Cargo.toml",
            "[package]\nname = \"api\"\nedition.workspace = true\nrust-version = { workspace = true }\npublish.workspace = true\n",
        ),
        ("cli/Cargo.toml", "[package]\nname = \"cli\"\n"),
        (
            "old/Cargo.toml",
            "[package]\nname = \"old\"\nedition.workspace = true\npublish.workspace = true\nworkspace = \"../legacy\"\n",
        ),
        ("legacy/Cargo.toml", "[workspace]\n"),
    ]);
    let api_package = cargo_packages.package_of_manifest("api/Cargo.toml").unwrap();
    assert!(!api_package.is_2015_edition);
    assert_eq!(api_package.rust_version.as_deref(), Some("1.80"));
    assert_eq!(api_package.workspace_path.as_deref(), Some("Cargo.toml"));
    assert!(!api_package.is_publishable);

    // a member that does not inherit the publish setting can still go to a registry
    assert!(
        cargo_packages
            .package_of_manifest("cli/Cargo.toml")
            .unwrap()
            .is_publishable
    );

    // a root that sets neither for its members leaves an inheriting member on 2015 and publishable
    let old_package = cargo_packages.package_of_manifest("old/Cargo.toml").unwrap();
    assert!(old_package.is_2015_edition);
    assert!(old_package.is_publishable);
    assert_eq!(old_package.workspace_path.as_deref(), Some("legacy/Cargo.toml"));
    assert_eq!(cargo_packages.package_of_manifest("Cargo.toml").unwrap().name, None);
}

#[test]
fn finds_the_root_files_of_a_package() {
    let cargo_packages = read_packages(&[
        (
            "Cargo.toml",
            "[package]\nname = \"app\"\nbuild = \"tools/build.rs\"\n[[bin]]\nname = \"tool\"\npath = \"tools/tool.rs\"\n",
        ),
        ("src/lib.rs", ""),
        ("src/main.rs", ""),
        ("src/store.rs", ""),
        ("src/bin/export.rs", ""),
        ("src/bin/import/main.rs", ""),
        ("src/bin/import/rows.rs", ""),
        ("tests/api.rs", ""),
        ("tests/common/mod.rs", ""),
        ("benches/read/main.rs", ""),
        ("examples/demo.rs", ""),
        ("tools/build.rs", ""),
        ("tools/tool.rs", ""),
    ]);
    let app_package = cargo_packages.package_of_manifest("Cargo.toml").unwrap();
    assert_eq!(
        app_package.root_paths,
        [
            "benches/read/main.rs",
            "examples/demo.rs",
            "src/bin/export.rs",
            "src/bin/import/main.rs",
            "src/lib.rs",
            "src/main.rs",
            "tests/api.rs",
            "tools/build.rs",
            "tools/tool.rs",
        ]
    );
    assert_eq!(app_package.library_root.as_deref(), Some("src/lib.rs"));

    // the package owns every selected Rust file under its folder, a root or not
    assert_eq!(app_package.source_file_count, 12);
}

#[test]
fn counts_each_rust_file_for_the_nearest_package() {
    let cargo_packages = read_packages(&[
        ("Cargo.toml", "[package]\nname = \"app\"\n"),
        ("src/main.rs", ""),
        ("src/store.rs", ""),
        ("src/schema.sql", ""),
        ("tools/lint/Cargo.toml", "[package]\nname = \"lint\"\n"),
        ("tools/lint/src/lib.rs", ""),
        ("tools/lint/tests/ui/missing_field.rs", ""),
        ("tools/lint/empty/Cargo.toml", "[package]\nname = \"empty\"\n"),
    ]);
    let count_files = |manifest_path: &str| {
        cargo_packages
            .package_of_manifest(manifest_path)
            .unwrap()
            .source_file_count
    };

    // a file counts for the nearest manifest above it, and a file of another language counts for none
    assert_eq!(count_files("Cargo.toml"), 2);
    assert_eq!(count_files("tools/lint/Cargo.toml"), 2);
    assert_eq!(count_files("tools/lint/empty/Cargo.toml"), 0);
}

#[test]
fn finds_the_crate_root_of_a_file() {
    let cargo_packages = read_packages(&[
        ("Cargo.toml", "[package]\nname = \"app\"\n"),
        ("src/lib.rs", ""),
        ("src/main.rs", ""),
        ("src/store/parcels.rs", ""),
        ("src/bin/import/main.rs", ""),
        ("src/bin/import/rows.rs", ""),
        ("src/bin/export.rs", ""),
        ("src/bin/shared.rs", ""),
        ("tests/api.rs", ""),
        ("tests/store.rs", ""),
        ("tests/common/mod.rs", ""),
        ("docs/sample.rs", ""),
    ]);
    let app_package = cargo_packages.package_of_file("src/store/parcels.rs").unwrap();
    let to_root = |file_path| cargo_packages.crate_root_of(app_package, file_path);

    // a file below a folder with the library root belongs to the library, and a root is its own root
    assert_eq!(to_root("src/store/parcels.rs"), Some(CrateRoot::File("src/lib.rs")));
    assert_eq!(to_root("src/main.rs"), Some(CrateRoot::File("src/main.rs")));
    assert_eq!(
        to_root("src/bin/import/rows.rs"),
        Some(CrateRoot::File("src/bin/import/main.rs"))
    );

    // a folder with several roots and no library root gives a folder to start module paths from
    assert_eq!(to_root("tests/common/mod.rs"), Some(CrateRoot::Folder("tests")));
    assert_eq!(to_root("docs/sample.rs"), None);
}

#[test]
fn resolves_dependencies_through_the_workspace_root() {
    let cargo_packages = read_packages(&[
        (
            "Cargo.toml",
            "[workspace]\n[workspace.dependencies]\nhttp = { package = \"reqwest\", version = \"0.12\" }\n\
             store = { path = \"crates/store\" }\nserde = { version = \"1\", features = [\"derive\"] }\n",
        ),
        (
            "crates/api/Cargo.toml",
            "[package]\nname = \"api\"\n[dependencies]\nhttp = { workspace = true }\nstore.workspace = true\n\
             serde = { workspace = true, optional = true }\nmissing = { workspace = true }\n",
        ),
        (
            "crates/store/Cargo.toml",
            "[package]\nname = \"parcel-store\"\n[lib]\nname = \"store\"\n",
        ),
        ("crates/store/src/lib.rs", ""),
    ]);
    let api_package = cargo_packages.package_of_manifest("crates/api/Cargo.toml").unwrap();
    let http_dependency = find_dependency(api_package, "http", "dependencies");
    assert_eq!(
        (
            http_dependency.package_name.as_str(),
            http_dependency.code_name.as_str()
        ),
        ("reqwest", "http")
    );
    assert_eq!(
        (http_dependency.source, http_dependency.requirement.as_deref()),
        (CargoSource::CratesIo, Some("0.12"))
    );
    assert_eq!((http_dependency.line, http_dependency.workspace_line), (4, Some(3)));

    // a path in the workspace table starts at the workspace root
    let store_dependency = find_dependency(api_package, "store", "dependencies");
    assert_eq!(store_dependency.path_folder.as_deref(), Some("crates/store"));
    assert_eq!(
        (store_dependency.source, store_dependency.code_name.as_str()),
        (CargoSource::Path, "store")
    );
    let serde_dependency = find_dependency(api_package, "serde", "dependencies");
    assert!(serde_dependency.is_optional && serde_dependency.has_features);
    assert_eq!(
        find_dependency(api_package, "missing", "dependencies").source,
        CargoSource::Unresolved
    );

    // each code name stands for a selected library, a declared crate or nothing
    assert_eq!(
        api_package.crates_by_code_name,
        HashMap::from([
            (
                "store".to_owned(),
                CrateResolution::Library("crates/store/src/lib.rs".to_owned())
            ),
            ("http".to_owned(), CrateResolution::Package("reqwest".to_owned())),
            ("serde".to_owned(), CrateResolution::Package("serde".to_owned())),
            ("missing".to_owned(), CrateResolution::Unresolved),
        ])
    );
}

#[test]
fn reads_every_table_that_declares_a_dependency() {
    let cargo_packages = read_packages(&[(
        "Cargo.toml",
        "[package]\nname = \"app\"\n[dependencies]\ntokio-util = \"0.7\"\nprivate = { version = \"1\", registry = \"acme\" }\n\
         forked = { git = \"https://example.test/forked\" }\nlocal = { path = \"../local\" }\n\
         [dev-dependencies]\ntokio-util = { version = \"0.7\", features = [\"codec\"] }\n\
         [build-dependencies]\nprost-build = \"0.13\"\n[target.'cfg(unix)'.dependencies]\nnix = \"0.29\"\n\
         [features]\ntls = [\"dep:rustls\", \"nix?/fs\"]\n[patch.crates-io]\nserde = { path = \"../serde\" }\n\
         [replace]\n\"foo:0.1.0\" = { path = \"../foo\" }\n",
    )]);
    let app_package = cargo_packages.package_of_manifest("Cargo.toml").unwrap();
    let to_source =
        |dependency_key, dependency_group| find_dependency(app_package, dependency_key, dependency_group).source;
    assert_eq!(to_source("private", "dependencies"), CargoSource::Registry);
    assert_eq!(to_source("forked", "dependencies"), CargoSource::Git);
    assert_eq!(to_source("local", "dependencies"), CargoSource::Path);
    assert_eq!(to_source("prost-build", "build-dependencies"), CargoSource::CratesIo);

    // a target's table is the same group, and a features table marks the dependencies that it names
    let nix_dependency = find_dependency(app_package, "nix", "dependencies");
    assert!(nix_dependency.has_features && !nix_dependency.is_optional);
    assert_eq!(app_package.patched_package_names, ["foo", "serde"]);

    // a crate in two tables keeps one code name for one crate from one source
    assert_eq!(
        app_package.crates_by_code_name["tokio_util"],
        CrateResolution::Package("tokio-util".to_owned())
    );
    assert!(find_dependency(app_package, "tokio-util", "dev-dependencies").has_features);
}

#[test]
fn refuses_one_code_name_for_two_crates_or_two_sources() {
    let cargo_packages = read_packages(&[(
        "Cargo.toml",
        "[package]\nname = \"app\"\n[dependencies]\njson = { package = \"serde_json\", version = \"1\" }\n\
         rand = \"0.8\"\n[dev-dependencies]\njson = { package = \"json5\", version = \"0.4\" }\n\
         rand = { git = \"https://example.test/rand\" }\n",
    )]);
    let app_package = cargo_packages.package_of_manifest("Cargo.toml").unwrap();
    assert_eq!(app_package.crates_by_code_name["json"], CrateResolution::Unresolved);
    assert_eq!(app_package.crates_by_code_name["rand"], CrateResolution::Unresolved);
}

#[test]
fn reads_a_manifest_that_does_not_parse_as_a_package_with_no_name() {
    let cargo_packages = read_packages(&[("Cargo.toml", "[package\nname = "), ("src/lib.rs", "")]);
    assert!(cargo_packages.package_of_file("src/lib.rs").is_none());

    // the manifest stays in the index, so no manifest above it takes its files
    let unnamed_package = cargo_packages.package_of_manifest("Cargo.toml").unwrap();
    assert!(!unnamed_package.is_parsed);
    assert!(unnamed_package.dependencies.is_empty());
}
