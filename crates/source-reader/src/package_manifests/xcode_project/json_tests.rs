use crate::package_manifests::read_budget::ReadBudget;
use crate::package_manifests::swift_package::{SwiftPackageSource, SwiftRequirement};
use crate::package_manifests::xcode_project::{XcodeProject, XcodeSourceFolder, read_xcode_project};

/// Counts the rows that a test can read.
const TEST_ROWS: usize = 100_000;

/// Reads a project `apps/Shop.xcodeproj` with the given entries.
fn read_entries(project_entries: &str) -> XcodeProject {
    let source_text = format!("{{\n  \"default-configuration\": \"Release\",\n{project_entries}\n}}\n");
    let mut row_budget = ReadBudget::new(TEST_ROWS);
    read_xcode_project("apps/Shop.xcodeproj/project.xcproj", &source_text, &mut row_budget).unwrap()
}

/// Lists the texts of a list, so that a test can compare it with plain texts.
fn to_texts(list_texts: &[String]) -> Vec<&str> {
    list_texts.iter().map(String::as_str).collect()
}

/// Writes a folder as its path and what it leaves out.
fn to_folder_text(folder: &XcodeSourceFolder) -> String {
    format!("{} without {}", folder.path, folder.excluded_paths.join(", "))
}

#[test]
fn joins_the_groups_around_a_file() {
    let xcode_project = read_entries(
        r#"
  "files": [
    {
      "kind": "group",
      "path": "Shop",
      "children": [
        // a group without a path only sorts files
        {
          "kind": "group",
          "name": "Views",
          "children": [
            { "path": "Order List.swift", "target-membership": [ "Shop/compile-sources", "ShopTests/compile-sources/Extra" ] },
            { "path": "Order.xib", "target-membership": [ "Shop/resources" ] },
            { "path": "Hidden.swift" },
          ],
        },
        { "path": "../../shared/Order.swift", "target-membership": [ { "build-phase": "Shop/compile-sources", "arguments": "-O" } ] },
        { "path": "<PROJECT>/Tools/Main.swift", "target-membership": [ [ { "name": "Shop/Tool" }, "compile-sources" ] ] },
        { "path": "<SDK>/System/Order.swift", "target-membership": [ "Shop/compile-sources" ] },
        { "path": "Copied.swift", "target-membership": [ "Shop/copy/Embed Samples" ] },
      ],
    }, {
      "kind": "group",
      "path": "/Library",
      "children": [
        { "path": "Lost.swift", "target-membership": [ "Shop/compile-sources" ] },
        { "path": "<PROJECT>/Found.swift", "target-membership": [ "Shop/compile-sources" ] },
      ],
    },
  ],
  "targets": [
    { "name": "Shop", "id": "A1", "product-type": "application", "dependencies": [ "Lint", "Shop/Tool" ] },
    { "name": "ShopTests", "id": "A2", "product-type": "bundle.unit-test", "dependencies": [ { "target": "Shop" } ] },
    { "name": "Shop/Tool", "id": "A3", "product-type": "tool" },
    { "name": "Lint", "id": "A4", "kind": "aggregate" },
  ],"#,
    );

    // a file of Apple's SDK, a copied file and a target that only runs a script are left out
    let [app_target, test_target, tool_target] = xcode_project.targets.as_slice() else {
        panic!("three targets expected");
    };
    assert_eq!(
        to_texts(&app_target.swift_files),
        ["apps/Shop/Order List.swift", "shared/Order.swift", "apps/Found.swift"]
    );
    assert_eq!(to_texts(&test_target.swift_files), ["apps/Shop/Order List.swift"]);
    assert_eq!(to_texts(&tool_target.swift_files), ["apps/Tools/Main.swift"]);
    assert_eq!(app_target.product_type.as_deref(), Some("application"));
    assert_eq!(to_texts(&app_target.target_names), ["Shop/Tool"]);
    assert_eq!(to_texts(&test_target.target_names), ["Shop"]);
}

#[test]
fn takes_folders_from_the_disk_with_their_exceptions() {
    let xcode_project = read_entries(
        r#"
  "files": [
    {
      "kind": "folder",
      "path": "Shop",
      "opaque-folders": [ "Samples" ],
      "target-membership": [ "Shop" ],
      "membership-exceptions": [
        { "target": "Shop", "exclusions": [ "Info.plist", "Debug/Tools.swift" ] },
        { "target": "ShopWidget", "inclusions": [ "Models/Order.swift", "Shared", "Colors.xcassets" ] },
        { "build-phase": "Shop/copy/Embed Samples", "inclusions": [ "Models/Sample.swift" ] },
      ],
    },
  ],
  "targets": [ { "name": "Shop", "id": "A1" }, { "name": "ShopWidget", "id": "A2" } ],"#,
    );
    let [app_target, widget_target] = xcode_project.targets.as_slice() else {
        panic!("two targets expected");
    };

    // the folder's own target leaves the listed paths out, and another target takes only the listed ones
    let app_folders: Vec<String> = app_target.source_folders.iter().map(to_folder_text).collect();
    assert_eq!(
        app_folders,
        ["apps/Shop without apps/Shop/Info.plist, apps/Shop/Debug/Tools.swift, apps/Shop/Samples"]
    );
    assert_eq!(to_texts(&widget_target.swift_files), ["apps/Shop/Models/Order.swift"]);
    let widget_folders: Vec<String> = widget_target.source_folders.iter().map(to_folder_text).collect();
    assert_eq!(widget_folders, ["apps/Shop/Shared without "]);
}

#[test]
fn reads_the_packages_with_their_lines_and_products() {
    let xcode_project = read_entries(
        r#"
  "packages": [
    { "kind": "remote", "repository": "https://github.com/groue/GRDB.swift", "version": { "up-to-next-major-version": "7.12.0" } },
    { "kind": "remote", "repository": "https://github.com/apple/swift-nio.git", "version": { "version-range": "2.0.0..<2.60.0" } },
    { "kind": "remote", "repository": "https://github.com/shop/beta", "version": { "version-range-min": "1.0.0-beta.1", "version-range-max": "1.0.0" } },
    { "kind": "remote", "repository": "https://github.com/shop/branch/", "version": { "branch": "main" } },
    { "kind": "local", "path": "../packages/Models", "traits": [ "Fast" ] },
    { "kind": "local", "path": "../../outside" },
  ],
  "files": [],
  "targets": [
    {
      "name": "Shop",
      "id": "A1",
      "dependencies": [
        { "kind": "package", "package": "branch", "product-name": "BranchTool", "product-type": "build-tool-plugin" },
        { "kind": "package", "product-name": "Models" },
      ],
      "package-product-members": [
        { "package": "GRDB", "product-name": "GRDB", "build-phase": { "build-phase": "frameworks" } },
        { "package": "swift-nio", "product-name": "NIOCore", "build-phase": { "build-phase": "frameworks" } },
        { "package": "Models", "product-name": "Models", "build-phase": { "build-phase": "frameworks" } },
        { "package": "gone", "product-name": "Gone", "build-phase": { "build-phase": "frameworks" } },
      ],
    },
  ],"#,
    );

    // a folder outside the repository is no package that can be read
    let requirements: Vec<&SwiftRequirement> = xcode_project
        .packages
        .iter()
        .map(|package| &package.requirement)
        .collect();

    // name the packages in the order of the file
    let [grdb_package, _, _, _, models_package] = xcode_project.packages.as_slice() else {
        panic!("five packages expected");
    };
    assert_eq!(
        requirements,
        [
            &SwiftRequirement::UpToNextMajor("7.12.0".to_owned()),
            &SwiftRequirement::Range("2.0.0".to_owned(), "2.60.0".to_owned(), false),
            &SwiftRequirement::Range("1.0.0-beta.1".to_owned(), "1.0.0".to_owned(), false),
            &SwiftRequirement::Branch("main".to_owned()),
            &SwiftRequirement::Unknown,
        ]
    );
    let grdb_source = SwiftPackageSource::Repository("https://github.com/groue/GRDB.swift".to_owned());
    assert_eq!((&grdb_package.source, grdb_package.line), (&grdb_source, 5));
    let models_source = SwiftPackageSource::Folder("packages/Models".to_owned());
    assert_eq!((&models_package.source, models_package.line), (&models_source, 9));

    // a product finds its package by the name that Xcode gives it, with or without the ending
    let products = xcode_project.targets[0].package_products.iter();
    let products: Vec<(&str, Option<usize>)> = products
        .map(|product| (product.name.as_str(), product.package_index))
        .collect();
    assert_eq!(
        products,
        [
            ("BranchTool", Some(3)),
            ("GRDB", Some(0)),
            ("Gone", None),
            ("Models", Some(4)),
            ("NIOCore", Some(1))
        ]
    );
}

#[test]
fn names_the_modules_as_an_import_does() {
    let xcode_project = read_entries(
        r#"
  "configurations": [ "Debug", { "name": "Release", "file": { "anchor": "Shop", "relative-path": "Release.xcconfig" } } ],
  "build-settings": { "PRODUCT_NAME": "ShopKit" },
  "files": [],
  "targets": [
    {
      "name": "Shop",
      "id": "A1",
      "build-settings": {
        "APP_NAME": "Shop",
        "PRODUCT_MODULE_NAME[config=Debug]": "$(PRODUCT_NAME:c99extidentifier)",
        "PRODUCT_NAME[config=Debug]": "$(APP_NAME) Dev",
        "PRODUCT_NAME": "$(TARGET_NAME)",
        "LD_RUNPATH_SEARCH_PATHS": [ "$(inherited)", "@executable_path/Frameworks" ],
      },
    },
    { "name": "Shop-iOS Tests", "id": "A2", "build-settings": { "PRODUCT_NAME": "$(SET_IN_ANOTHER_FILE)" } },
    { "name": "Kit (iOS)", "id": "A3", "build-settings": { "PRODUCT_NAME": "$(inherited)" } },
  ],"#,
    );
    let targets = xcode_project.targets.iter();
    let module_names: Vec<Vec<&str>> = targets.map(|target| to_texts(&target.module_names)).collect();
    assert_eq!(
        module_names,
        [vec!["Shop_Dev", "Shop"], vec!["Shop_iOS_Tests"], vec!["ShopKit"]]
    );
}

#[test]
fn ends_with_the_budget_and_on_another_text() {
    let read_text = |source_text: &str, row_count: usize| {
        read_xcode_project(
            "Shop.xcodeproj/project.xcproj",
            source_text,
            &mut ReadBudget::new(row_count),
        )
    };
    for other_text in ["", "[]", "{ \"targets\": [] }", "// !$*UTF8*$!\n{ objects = {}; }"] {
        assert_eq!(read_text(other_text, TEST_ROWS), None, "{other_text}");
    }

    // groups in groups, and more files than the budget allows
    let group_start = "{ \"kind\": \"group\", \"path\": \"a\", \"children\": [";
    let nested_text = format!(
        "{{ \"files\": [{}{}] }}",
        group_start.repeat(2_000),
        "] }".repeat(2_000)
    );
    assert_eq!(read_text(&nested_text, TEST_ROWS), Some(XcodeProject::default()));

    // two hundred files fit the larger budget and not the smaller one
    let file_texts = "{ \"path\": \"Order.swift\", \"target-membership\": [ \"Shop/compile-sources\" ] },".repeat(200);
    let long_text = format!("{{ \"files\": [{file_texts}], \"targets\": [ {{ \"name\": \"Shop\" }} ] }}");

    // count the files that a budget allows
    let read_files = |row_count| {
        read_text(&long_text, row_count)
            .unwrap()
            .targets
            .first()
            .map(|target| target.swift_files.len())
    };

    // a used up budget gives fewer files or nothing
    assert_eq!(read_files(TEST_ROWS), Some(200));
    assert!(read_files(100).is_none_or(|file_count| file_count < 200));
}
