//! Checks which declarations a file can use, by the modules that it imports.

use crate::support::{list_calls, list_references, read_files};

/// Holds a package with four modules. The app imports only the core.
const PACKAGE_FILE: (&str, &str) = (
    "Package.swift",
    "// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: \"Shop\",
    targets: [
        .target(name: \"TextTools\"),
        .target(name: \"Core\", dependencies: [\"TextTools\"]),
        .target(name: \"Reports\"),
        .executableTarget(name: \"App\", dependencies: [\"Core\"]),
    ]
)
",
);

/// Holds an item with a method.
const ITEM_TEXT: &str = "public struct Item { public init() {}\npublic func save() {} }\n";

/// Reads a file of the app beside the other files of the package and lists its calls.
fn list_app_calls(app_text: &str, other_files: &[(&str, &str)]) -> Vec<String> {
    let mut source_files = vec![PACKAGE_FILE, ("Sources/App/main.swift", app_text)];
    source_files.extend(other_files);
    list_calls(&read_files("performance", &source_files), "Sources/App/main.swift")
}

#[test]
fn a_name_means_the_type_of_an_imported_module() {
    let app_text = "import Core\n\nfunc run(item: Item) { item.save() }\n";
    let core_file = ("Sources/Core/Item.swift", ITEM_TEXT);
    let report_file = ("Sources/Reports/Item.swift", ITEM_TEXT);
    assert_eq!(
        list_app_calls(app_text, &[core_file, report_file]),
        ["save Sources/Core/Item.swift:3"]
    );

    // the app doesn't import the only module that has the type
    assert_eq!(list_app_calls(app_text, &[report_file]), [""; 0]);
}

#[test]
fn a_type_of_the_own_module_comes_first() {
    let app_text = "import Core\n\nfunc run(item: Item) { item.save() }\n";
    let core_file = ("Sources/Core/Item.swift", ITEM_TEXT);
    assert_eq!(
        list_app_calls(app_text, &[core_file, ("Sources/App/Item.swift", ITEM_TEXT)]),
        ["save Sources/App/Item.swift:3"]
    );

    // the name of the module leads to the other one
    let named_text = "import Core\n\nfunc run(item: Core.Item) { item.save() }\n";
    assert_eq!(
        list_app_calls(named_text, &[core_file, ("Sources/App/Item.swift", ITEM_TEXT)]),
        ["save Sources/Core/Item.swift:3"]
    );
}

#[test]
fn the_member_of_an_extension_counts_through_other_modules() {
    // the app imports the core, and only the core imports the text tools
    let app_text = "import Core\n\nfunc run(name: String) { print(name.withoutSpaces()) }\n";
    let extension_text = "extension String { public func withoutSpaces() -> String { self } }\n";
    let core_file = ("Sources/Core/Item.swift", "import TextTools\n");
    let tools_file = ("Sources/TextTools/Text.swift", extension_text);
    assert_eq!(
        list_app_calls(app_text, &[core_file, tools_file]),
        ["withoutSpaces Sources/TextTools/Text.swift:3"]
    );

    // the member of an imported module comes first
    let core_file = (
        "Sources/Core/Item.swift",
        "import TextTools\nextension String { public func withoutSpaces() -> String { self } }\n",
    );
    assert_eq!(
        list_app_calls(app_text, &[core_file, tools_file]),
        ["withoutSpaces Sources/Core/Item.swift:3"]
    );

    // no file between them imports the reports
    let core_file = ("Sources/Core/Item.swift", "import TextTools\n");
    let report_file = ("Sources/Reports/Text.swift", extension_text);
    assert_eq!(list_app_calls(app_text, &[core_file, report_file]), [""; 0]);
}

#[test]
fn a_module_hands_on_what_it_exports() {
    let app_text = "import Core\n\nfunc run(item: Item) { item.save() }\n";
    let tools_file = ("Sources/TextTools/Item.swift", ITEM_TEXT);
    for (core_text, item_calls) in [
        ("import TextTools\n", vec![]),
        (
            "@_exported import TextTools\n",
            vec!["save Sources/TextTools/Item.swift:3"],
        ),
        (
            "import TextTools\npublic typealias Item = TextTools.Item\n",
            vec!["save Sources/TextTools/Item.swift:3"],
        ),
    ] {
        assert_eq!(
            list_app_calls(app_text, &[("Sources/Core/Item.swift", core_text), tools_file]),
            item_calls,
            "{core_text}"
        );
    }
}

#[test]
fn a_file_references_what_it_names() {
    let app_text = "import Core\n\nlet items: [Item] = []\n";
    let read_result = read_files(
        "quality",
        &[
            PACKAGE_FILE,
            ("Sources/App/main.swift", app_text),
            ("Sources/Core/Item.swift", ITEM_TEXT),
            ("Sources/Reports/Item.swift", ITEM_TEXT),
        ],
    );
    assert_eq!(
        list_references(&read_result, "Sources/App/main.swift"),
        ["Sources/Core/Item.swift"]
    );
}

#[test]
fn a_testable_import_only_exposes_its_own_internal_members() {
    let core = ("Sources/Core/Shop.swift", "extension String { func shopCode() {} }\n");
    let reports = (
        "Sources/Reports/Sales.swift",
        "extension String { func salesCode() {} }\n",
    );
    let app =
        "@testable import Core\nimport Reports\nfunc display(title: String) { title.shopCode(); title.salesCode() }\n";
    assert_eq!(
        list_app_calls(app, &[core, reports]),
        ["shopCode Sources/Core/Shop.swift:3"]
    );
}
