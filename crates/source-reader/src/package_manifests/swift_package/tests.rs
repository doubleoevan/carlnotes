use super::*;

/// Reads a manifest that must hold a package.
fn read(source_text: &str) -> SwiftPackage {
    read_swift_package(source_text).expect("the text creates a package")
}

/// Lists the names of the targets with the words that declare them.
fn target_names(swift_package: &SwiftPackage) -> Vec<String> {
    let targets = swift_package.targets.iter();
    targets
        .map(|target| format!("{} {}", target.kind, target.name))
        .collect()
}

/// Lists the names of the products with their targets.
fn product_names(swift_package: &SwiftPackage) -> Vec<String> {
    let products = swift_package.products.iter();
    products
        .map(|product| format!("{}: {}", product.name, product.targets.join(" ")))
        .collect()
}

/// Lists the addresses and the folders of the packages.
fn package_sources(swift_package: &SwiftPackage) -> Vec<&str> {
    let dependencies = swift_package.dependencies.iter();
    dependencies
        .map(|dependency| match &dependency.source {
            SwiftPackageSource::Repository(source_text)
            | SwiftPackageSource::Folder(source_text)
            | SwiftPackageSource::Registry(source_text) => source_text.as_str(),
        })
        .collect()
}

#[test]
fn reads_a_plain_manifest() {
    let swift_package = read(
        r#"// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "Shop",
    platforms: [.macOS(.v14)],
    products: [
        .library(name: "ShopKit", type: .dynamic, targets: ["Orders", "Prices"]),
        .executable(name: "shop", targets: ["App"]),
    ],
    dependencies: [
        // the web server
        .package(url: "https://github.com/vapor/vapor.git", from: "4.99.3"),
        .package(path: "../ShopModels"),
        .package(id: "mona.LinkedList", .upToNextMinor(from: "1.1.0")),
    ],
    targets: [
        .executableTarget(
            name: "App",
            dependencies: [
                "Orders",
                .target(name: "Prices"),
                .product(name: "Vapor", package: "vapor"),
                .byName(name: "ShopModels"),
            ],
            exclude: ["Notes.md"],
            swiftSettings: [.enableUpcomingFeature("ExistentialAny")]
        ),
        .target(name: "Orders", path: "Source/Orders", sources: ["Code", "Main.swift"]),
        .target(name: "Prices"),
        .testTarget(name: "AppTests", dependencies: ["App"]),
        .macro(name: "ShopMacros"),
    ]
)
"#,
    );
    assert_eq!(swift_package.tools_version.as_deref(), Some("6.0"));
    assert_eq!(swift_package.name.as_deref(), Some("Shop"));
    assert!(!swift_package.has_unknown_parts);
    assert_eq!(product_names(&swift_package), ["ShopKit: Orders Prices", "shop: App"]);
    assert_eq!(
        target_names(&swift_package),
        [
            "executableTarget App",
            "target Orders",
            "target Prices",
            "testTarget AppTests",
            "macro ShopMacros"
        ]
    );

    // read what a target builds on, with the package of a product
    let app_target = &swift_package.targets[0];
    let dependency_names: Vec<&str> = app_target
        .dependencies
        .iter()
        .map(|dependency| dependency.name.as_str())
        .collect();

    // compare the names, one package and the files that are left out
    assert_eq!(dependency_names, ["Orders", "Prices", "Vapor", "ShopModels"]);
    assert_eq!(app_target.dependencies[2].package.as_deref(), Some("vapor"));
    assert_eq!(app_target.exclude, ["Notes.md"]);

    // read the folder and the files of a target
    assert_eq!(swift_package.targets[1].path.as_deref(), Some("Source/Orders"));
    assert_eq!(swift_package.targets[1].sources, ["Code", "Main.swift"]);

    // read the declared packages with their lines
    assert_eq!(
        swift_package.dependencies,
        [
            SwiftPackageDependency {
                source: SwiftPackageSource::Repository("https://github.com/vapor/vapor.git".to_owned()),
                requirement: SwiftRequirement::UpToNextMajor("4.99.3".to_owned()),
                name: None,
                line: 13,
            },
            SwiftPackageDependency {
                source: SwiftPackageSource::Folder("../ShopModels".to_owned()),
                requirement: SwiftRequirement::Unknown,
                name: None,
                line: 14,
            },
            SwiftPackageDependency {
                source: SwiftPackageSource::Registry("mona.LinkedList".to_owned()),
                requirement: SwiftRequirement::UpToNextMinor("1.1.0".to_owned()),
                name: None,
                line: 15,
            },
        ]
    );
}

#[test]
fn reads_every_form_of_a_requirement() {
    let version = |text: &str| text.to_owned();
    let forms = [
        (r#"from: "1.2.0""#, SwiftRequirement::UpToNextMajor(version("1.2.0"))),
        (
            r#".upToNextMajor(from: "1.2.0")"#,
            SwiftRequirement::UpToNextMajor(version("1.2.0")),
        ),
        (
            r#".upToNextMinor(from: "1.2.0")"#,
            SwiftRequirement::UpToNextMinor(version("1.2.0")),
        ),
        (r#"exact: "1.2.0""#, SwiftRequirement::Exact(version("1.2.0"))),
        (r#".exact("1.2.0")"#, SwiftRequirement::Exact(version("1.2.0"))),
        (r#"branch: "main""#, SwiftRequirement::Branch(version("main"))),
        (r#".branch("main")"#, SwiftRequirement::Branch(version("main"))),
        (r#"revision: "4a1f""#, SwiftRequirement::Revision(version("4a1f"))),
        (r#".revision("4a1f")"#, SwiftRequirement::Revision(version("4a1f"))),
        (
            r#""1.2.0"..<"3.0.0""#,
            SwiftRequirement::Range(version("1.2.0"), version("3.0.0"), false),
        ),
        (
            r#""1.2.0"..."1.4.9""#,
            SwiftRequirement::Range(version("1.2.0"), version("1.4.9"), true),
        ),
        (
            r#"from: Version(1, 2, 0)"#,
            SwiftRequirement::UpToNextMajor(version("1.2.0")),
        ),
        (r#"majorVersion: 3"#, SwiftRequirement::UpToNextMajor(version("3.0.0"))),
        (r#"from: newestVersion"#, SwiftRequirement::Unknown),
    ];
    for (form, requirement) in forms {
        let swift_package = read(&format!(
            r#"let package = Package(name: "Shop", dependencies: [.package(url: "https://github.com/a/b", {form})])"#
        ));
        assert_eq!(swift_package.dependencies[0].requirement, requirement, "{form}");
    }
}

#[test]
fn follows_lists_that_grow() {
    let swift_package = read(
        r#"
let names = ["Orders", "Prices"]
var extraTargets: [Target] = [.target(name: "Extra")]
extraTargets += [.target(name: "More")]

let package = Package(
    name: "Shop",
    products: names.map { .library(name: $0, targets: [$0]) },
    targets: names.map { name in
        .target(name: name, path: "Sources/\(name)")
    } + extraTargets
)
package.targets.append(.testTarget(name: "ShopTests"))
package.dependencies.append(contentsOf: [.package(url: "https://github.com/apple/swift-log", from: "1.0.0")])
for name in names {
    package.targets.append(.testTarget(name: name + "Tests"))
}
names.forEach { package.products.append(.library(name: "\($0)Dynamic", type: .dynamic, targets: [$0])) }
"#,
    );
    assert_eq!(
        target_names(&swift_package),
        [
            "target Orders",
            "target Prices",
            "target Extra",
            "target More",
            "testTarget ShopTests",
            "testTarget OrdersTests",
            "testTarget PricesTests",
        ]
    );
    assert_eq!(swift_package.targets[1].path.as_deref(), Some("Sources/Prices"));
    assert_eq!(
        product_names(&swift_package),
        [
            "Orders: Orders",
            "Prices: Prices",
            "OrdersDynamic: Orders",
            "PricesDynamic: Prices"
        ]
    );
    assert_eq!(package_sources(&swift_package), ["https://github.com/apple/swift-log"]);
}

#[test]
fn counts_both_sides_of_a_condition() {
    let swift_package = read(
        r#"
import Foundation
let usesLocalFolders = ProcessInfo.processInfo.environment["LOCAL"] != nil

#if os(Linux)
let systemTargets: [Target] = [.systemLibrary(name: "CSQLite")]
#else
let systemTargets: [Target] = [.target(name: "MacParts")]
#endif

let package = Package(
    name: "Shop",
    dependencies: [
        usesLocalFolders ? .package(path: "../swift-log") : .package(url: "https://github.com/apple/swift-log", from: "1.0.0"),
    ],
    targets: [.target(name: "Shop")] + systemTargets
)
if usesLocalFolders {
    package.dependencies += [.package(path: "../swift-nio")]
} else {
    package.dependencies += [.package(url: "https://github.com/apple/swift-nio", from: "2.0.0")]
}
"#,
    );
    assert_eq!(
        target_names(&swift_package),
        ["target Shop", "systemLibrary CSQLite", "target MacParts"]
    );
    assert_eq!(
        package_sources(&swift_package),
        [
            "../swift-log",
            "https://github.com/apple/swift-log",
            "../swift-nio",
            "https://github.com/apple/swift-nio",
        ]
    );
}

#[test]
fn takes_the_side_that_the_manifest_decides() {
    let swift_package = read(
        r#"
let buildsTests = false
enum Kind { case regular, tests }

func shopTarget(_ name: String, kind: Kind = .regular) -> Target {
    switch kind {
    case .regular:
        return .target(name: name)
    case .tests:
        return .testTarget(name: "\(name)Tests")
    }
}

let package = Package(
    name: "Shop",
    products: buildsTests ? [.executable(name: "AllTests", targets: ["AllTests"])] : [],
    targets: [shopTarget("Orders"), shopTarget("Orders", kind: .tests)]
)
if buildsTests {
    package.targets.append(.target(name: "AllTests"))
}
"#,
    );
    assert_eq!(
        target_names(&swift_package),
        ["target Orders", "testTarget OrdersTests"]
    );
    assert!(swift_package.products.is_empty());
}

#[test]
fn follows_the_types_and_extensions_of_the_manifest() {
    let swift_package = read(
        r#"
extension String {
    static let orders = "ShopOrders"
}
extension Target.Dependency {
    static let orders: Self = .target(name: .orders)
    static var vapor: Self { .product(name: "Vapor", package: "vapor") }
}
struct Module {
    let name: String
    let dependencies: [Target.Dependency]
    var target: Target { .target(name: name, dependencies: dependencies) }
}
var modules: [Module] {
    [.init(name: .orders, dependencies: []), Module(name: "Server", dependencies: [.orders, .vapor])]
}
extension Package {
    func addingTools() -> Package {
        targets.append(.executableTarget(name: "tool"))
        self.products.append(.executable(name: "tool", targets: ["tool"]))
        return self
    }
}
let package: Package = .init(name: "Shop", targets: modules.map(\.target)).addingTools()
"#,
    );
    assert_eq!(
        target_names(&swift_package),
        ["target ShopOrders", "target Server", "executableTarget tool"]
    );
    let server_dependencies = &swift_package.targets[1].dependencies;
    assert_eq!(server_dependencies[0].name, "ShopOrders");
    assert_eq!(server_dependencies[1].package.as_deref(), Some("vapor"));
    assert_eq!(product_names(&swift_package), ["tool: tool"]);
}

#[test]
fn takes_a_value_from_a_condition_or_an_enum() {
    let swift_package = read(
        r#"
enum Part: String, CaseIterable {
    case orders = "ShopOrders"
    case prices
    var target: Target { .target(name: rawValue) }
}
extension Target {
    static func macTargets() -> [Target] {
        if isMac {
            [.target(name: "MacParts")]
        } else {
            []
        }
    }
}
let isMac = Context.environment["MAC"] != nil
_ = Package(
    name: "Shop",
    targets: ([[Part.orders.target, Part.prices.target], Target.macTargets()] as [[Target]]).flatMap(\.self)
)
"#,
    );
    assert_eq!(
        target_names(&swift_package),
        ["target ShopOrders", "target prices", "target MacParts"]
    );
}

#[test]
fn says_when_a_list_has_unknown_parts() {
    let swift_package = read(
        r#"
import Foundation
let folderNames = try FileManager.default.contentsOfDirectory(atPath: "Sources")
let package = Package(name: "Shop", targets: folderNames.map { .target(name: $0) } + [.target(name: "Shop")])
"#,
    );
    assert!(swift_package.has_unknown_parts);
    assert_eq!(target_names(&swift_package), ["target Shop"]);
}

#[test]
fn finds_no_package_in_other_code() {
    assert_eq!(
        read_swift_package("struct Package { let name: String }\nlet box = Box(name: \"a\")\n"),
        None
    );
    assert_eq!(read_swift_package(""), None);
}

#[test]
fn stops_at_a_manifest_that_never_ends() {
    // each line doubles the text, the list or the calls of the one before
    let mut doubled_text = "let text0 = \"abcdefgh\"\n".to_owned();
    let mut doubled_list = "let list0 = [\"a\", \"b\"]\n".to_owned();
    let mut doubled_calls = "func call0() -> [String] { [\"a\"] }\n".to_owned();

    // write 60 lines, whose last value would be longer than any memory
    for index in 1..60 {
        let earlier_index = index - 1;
        doubled_text += &format!("let text{index} = \"\\(text{earlier_index})\\(text{earlier_index})\"\n");
        doubled_list += &format!("let list{index} = list{earlier_index} + list{earlier_index}\n");
        doubled_calls +=
            &format!("func call{index}() -> [String] {{ call{earlier_index}() + call{earlier_index}() }}\n");
    }

    // loops inside loops, brackets inside brackets and a helper that calls itself
    let nested_loops =
        "for a in list { ".repeat(12) + "package.targets.append(.target(name: \"a\"))" + &" }".repeat(12);
    let nested_loops = format!("let list = [1, 2, 3, 4, 5, 6, 7, 8]\n{nested_loops}\n");
    let deep_brackets = format!("let deep = {}{}\n", "[".repeat(20_000), "]".repeat(20_000));
    let own_calls =
        "func again(name: String) -> String { again(name: name) + again(name: name) }\nlet name = again(name: \"a\")\n";

    // every crafted manifest ends within the limit
    for crafted_code in [
        &doubled_text,
        &doubled_list,
        &doubled_calls,
        &nested_loops,
        &deep_brackets,
        own_calls,
    ] {
        let start_time = std::time::Instant::now();
        let package_code = "let package = Package(name: \"Shop\", products: list59, targets: call59())\n";
        read_swift_package(&format!("{package_code}{crafted_code}{package_code}"));
        assert!(start_time.elapsed().as_secs() < 5, "{}", &crafted_code[..60]);
    }
}

#[test]
fn follows_package_helpers_and_mutations_of_the_target_in_a_loop() {
    let manifest = read(
        r#"
        let package=Package(name:"Kit",targets:[.target(name:"Core")])
        func addTools() { package.targets.append(.target(name:"Tools")) }
        addTools()
        for target in package.targets {
            target.dependencies.append(.product(name:"Log",package:"log"))
        }
    "#,
    );
    assert_eq!(target_names(&manifest), ["target Core", "target Tools"]);
    for target in manifest.targets {
        assert_eq!(target.dependencies[0].name, "Log");
    }
}

#[test]
fn distinguishes_overloads_and_negated_conditions() {
    let manifest = read(
        r#"
        func make(_ name:String) -> Target { .target(name:name) }
        func make() -> Target { .target(name:"Default") }
        let isServer = false
        let package=Package(name:"Kit",targets:[make(),make("Tools")])
        if !isServer { package.targets.append(.target(name:"Client")) }
        else { package.targets.append(.target(name:"Server")) }
    "#,
    );
    assert_eq!(
        target_names(&manifest),
        ["target Default", "target Tools", "target Client"]
    );
}

#[test]
fn resolve_stored_properties_outside_the_callers_local_scope() {
    let manifest = read(
        r#"
        let moduleName = "Core"
        enum Settings { static let product = moduleName }
        func build(_ moduleName: String) -> Target { .target(name: Settings.product) }
        let package = Package(name: "Kit", targets: [build("Other")])
        "#,
    );
    assert_eq!(target_names(&manifest), ["target Core"]);
}
