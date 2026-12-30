//! Tests which modules a file belongs to and which ones an import names.

use super::*;

/// Holds a package with a library, a program and tests.
const PACKAGE_TEXT: &str = r#"
// swift-tools-version:5.9
import PackageDescription
let package = Package(
    name: "shop",
    targets: [
        .target(name: "ShopCore", exclude: ["Legacy"]),
        .executableTarget(name: "shop-server", dependencies: ["ShopCore"], path: "App", sources: ["Main", "Run.swift"]),
        .testTarget(name: "ShopCoreTests", dependencies: ["ShopCore"]),
        .binaryTarget(name: "Engine", path: "Engine.xcframework"),
    ]
)
"#;

/// Reads the modules of a repository with one package.
fn read_modules(package_path: &str, swift_paths: &[&str]) -> SwiftModules {
    let paths: Vec<String> = swift_paths.iter().map(|path| (*path).to_owned()).collect();
    SwiftModules::read(&[(package_path.to_owned(), PACKAGE_TEXT.to_owned())], &paths)
}

/// Lists the full names of a file's modules.
fn list_names<'modules>(swift_modules: &'modules SwiftModules, path: &str) -> Vec<&'modules str> {
    let file_modules = swift_modules.list_file_modules(path).into_iter();
    file_modules
        .map(|module_id| swift_modules.full_name(module_id))
        .collect()
}

#[test]
fn a_file_belongs_to_the_target_of_its_folder() {
    let swift_modules = read_modules(
        "Package.swift",
        &[
            "Sources/ShopCore/Order.swift",
            "Sources/ShopCore/Legacy/Old.swift",
            "App/Main/main.swift",
            "Tests/ShopCoreTests/OrderTests.swift",
        ],
    );
    assert_eq!(
        list_names(&swift_modules, "Sources/ShopCore/Models/Order.swift"),
        ["ShopCore in Package.swift"]
    );
    assert_eq!(
        list_names(&swift_modules, "Tests/ShopCoreTests/OrderTests.swift"),
        ["ShopCoreTests in Package.swift"]
    );

    // the manifest leaves out one folder and names the only sources of the program
    assert!(list_names(&swift_modules, "Sources/ShopCore/Legacy/Old.swift").is_empty());
    assert_eq!(
        list_names(&swift_modules, "App/Main/main.swift"),
        ["shop-server in Package.swift"]
    );
    assert_eq!(
        list_names(&swift_modules, "App/Run.swift"),
        ["shop-server in Package.swift"]
    );
    assert!(list_names(&swift_modules, "App/Other/Tool.swift").is_empty());
}

#[test]
fn an_import_names_the_nearest_module() {
    let manifest_texts: Vec<(String, String)> = ["one/Package.swift", "two/Package.swift"]
        .into_iter()
        .map(|manifest_path| (manifest_path.to_owned(), PACKAGE_TEXT.to_owned()))
        .collect();
    let paths = [
        "one/Sources/ShopCore/A.swift",
        "two/Sources/ShopCore/A.swift",
        "two/App/Run.swift",
    ];
    let swift_modules = SwiftModules::read(&manifest_texts, &paths.map(str::to_owned));

    // list the modules by their full names
    let find_names = |importer_path: &str, import_name: &str| -> Vec<&str> {
        let imported_modules = swift_modules.find_imported(importer_path, import_name).into_iter();
        imported_modules
            .map(|module_id| swift_modules.full_name(module_id))
            .collect()
    };
    assert_eq!(
        find_names("two/App/Run.swift", "ShopCore"),
        ["ShopCore in two/Package.swift"]
    );
    assert_eq!(
        find_names("one/App/Run.swift", "shop_server"),
        ["shop-server in one/Package.swift"]
    );

    // a file outside both packages can mean either one, and a package from outside has no module here
    assert_eq!(find_names("tools/Run.swift", "ShopCore").len(), 2);
    assert!(find_names("two/App/Run.swift", "Vapor").is_empty());
}
