use super::*;

/// Counts the rows that a test can read.
const TEST_ROWS: usize = 100_000;

/// Reads a project `apps/Shop.xcodeproj` that holds the given objects. Its groups start at `MAIN`.
fn read_objects(project_entries: &str, object_texts: &str) -> XcodeProject {
    let source_text = format!(
        "// !$*UTF8*$!\n{{\n\tobjectVersion = 77;\n\tobjects = {{\n\t\tPROJECT = {{ isa = PBXProject; mainGroup = MAIN; \
         {project_entries} }};\n{object_texts}\n\t}};\n\trootObject = PROJECT /* Project object */;\n}}\n"
    );
    let mut row_budget = ReadBudget::new(TEST_ROWS);
    read_xcode_project("apps/Shop.xcodeproj/project.pbxproj", &source_text, &mut row_budget).unwrap()
}

/// Lists the texts of a list, so that a test can compare it with plain texts.
fn to_texts(list_texts: &[String]) -> Vec<&str> {
    list_texts.iter().map(String::as_str).collect()
}

#[test]
fn joins_the_groups_around_a_file() {
    let xcode_project = read_objects(
        "targets = (APP, SCRIPT, );",
        r#"
        MAIN = { isa = PBXGroup; children = (SOURCES, ROOT_FILE, ); sourceTree = "<group>"; };
        SOURCES = { isa = PBXGroup; children = (VIEWS); path = Shop; sourceTree = "<group>"; };
        /* a group without a path only sorts files */
        VIEWS = { isa = PBXGroup; children = (LIST_FILE, SHARED_FILE, SDK_FILE); name = Views; sourceTree = "<group>"; };
        LIST_FILE = { isa = PBXFileReference; path = "Order List.swift"; sourceTree = "<group>"; };
        SHARED_FILE = { isa = PBXFileReference; name = Order.swift; path = ../../shared/Order.swift; sourceTree = "<group>"; };
        SDK_FILE = { isa = PBXFileReference; path = System/Order.swift; sourceTree = SDKROOT; };
        ROOT_FILE = { isa = PBXFileReference; path = Tools/Main.swift; sourceTree = SOURCE_ROOT; };
        PICTURE = { isa = PBXFileReference; path = Logo.png; sourceTree = "<group>"; };
        B1 = { isa = PBXBuildFile; fileRef = LIST_FILE /* Order List.swift */; };
        B2 = { isa = PBXBuildFile; fileRef = SHARED_FILE; };
        B3 = { isa = PBXBuildFile; fileRef = SDK_FILE; };
        B4 = { isa = PBXBuildFile; fileRef = ROOT_FILE; settings = {ATTRIBUTES = (Required, ); }; };
        B5 = { isa = PBXBuildFile; fileRef = PICTURE; };
        PHASE = { isa = PBXSourcesBuildPhase; files = (B1, B2, B3, B4, B5, ); };
        APP = { isa = PBXNativeTarget; name = Shop; buildPhases = (PHASE, ); productType = "com.apple.product-type.application"; };
        SCRIPT = { isa = PBXAggregateTarget; name = Lint; buildPhases = (); };
        "#,
    );

    // the file of Apple's SDK and the target that only runs a script are left out
    let [app_target] = xcode_project.targets.as_slice() else {
        panic!("one target expected");
    };
    assert_eq!(
        to_texts(&app_target.swift_files),
        [
            "apps/Shop/Order List.swift",
            "shared/Order.swift",
            "apps/Tools/Main.swift"
        ]
    );
    assert_eq!(app_target.product_type.as_deref(), Some("application"));
}

#[test]
fn takes_folders_from_the_disk_with_their_exceptions() {
    let xcode_project = read_objects(
        "targets = (APP, WIDGET);",
        r#"
        MAIN = { isa = PBXGroup; children = (FOLDER); sourceTree = "<group>"; };
        FOLDER = { isa = PBXFileSystemSynchronizedRootGroup; exceptions = (APP_LIST, WIDGET_LIST, ); explicitFolders = (Samples, ); path = Shop; sourceTree = "<group>"; };
        APP_LIST = { isa = PBXFileSystemSynchronizedBuildFileExceptionSet; membershipExceptions = (Info.plist, Debug/Tools.swift, ); target = APP; };
        WIDGET_LIST = { isa = PBXFileSystemSynchronizedBuildFileExceptionSet; membershipExceptions = (Models/Order.swift, Shared, Colors.xcassets, ); target = WIDGET; };
        APP = { isa = PBXNativeTarget; name = Shop; buildPhases = (); fileSystemSynchronizedGroups = (FOLDER, ); };
        WIDGET = { isa = PBXNativeTarget; name = ShopWidget; buildPhases = (); };
        "#,
    );
    let [app_target, widget_target] = xcode_project.targets.as_slice() else {
        panic!("two targets expected");
    };

    // the folder's own target leaves the listed paths out
    let [app_folder] = app_target.source_folders.as_slice() else {
        panic!("one folder expected");
    };
    assert_eq!(app_folder.path, "apps/Shop");
    assert_eq!(
        to_texts(&app_folder.excluded_paths),
        [
            "apps/Shop/Info.plist",
            "apps/Shop/Debug/Tools.swift",
            "apps/Shop/Samples"
        ]
    );

    // another target takes only the listed ones
    assert_eq!(to_texts(&widget_target.swift_files), ["apps/Shop/Models/Order.swift"]);
    let widget_folders: Vec<&str> = widget_target
        .source_folders
        .iter()
        .map(|folder| folder.path.as_str())
        .collect();
    assert_eq!(widget_folders, ["apps/Shop/Shared"]);
}

#[test]
fn reads_the_packages_with_their_lines_and_products() {
    let xcode_project = read_objects(
        "targets = (APP); packageReferences = (ALAMOFIRE, NIO, LOCAL, );",
        r#"ALAMOFIRE = {
            isa = XCRemoteSwiftPackageReference;
            repositoryURL = "https://github.com/Alamofire/Alamofire.git";
            requirement = { kind = upToNextMajorVersion; minimumVersion = 5.9.0; };
        };
        NIO = { isa = XCRemoteSwiftPackageReference; repositoryURL = "https://github.com/apple/swift-nio"; requirement = { kind = versionRange; minimumVersion = 2.0.0; maximumVersion = 2.60.0; }; };
        LOCAL = { isa = XCLocalSwiftPackageReference; relativePath = ../packages/Models; };
        STALE = { isa = XCRemoteSwiftPackageReference; repositoryURL = "https://github.com/shop/old"; requirement = { branch = main; kind = branch; }; };
        P1 = { isa = XCSwiftPackageProductDependency; package = ALAMOFIRE; productName = Alamofire; };
        P2 = { isa = XCSwiftPackageProductDependency; package = NIO; productName = NIOCore; };
        P3 = { isa = XCSwiftPackageProductDependency; productName = Models; };
        P4 = { isa = XCSwiftPackageProductDependency; package = NIO; productName = "plugin:NIOTool"; };
        B1 = { isa = PBXBuildFile; productRef = P2; };
        PHASE = { isa = PBXFrameworksBuildPhase; files = (B1, ); };
        APP = { isa = PBXNativeTarget; name = Shop; buildPhases = (PHASE); packageProductDependencies = (P1, P3, P4, ); };
        "#,
    );

    // a package that the project no longer names is left out
    let [alamofire_package, nio_package, local_package] = xcode_project.packages.as_slice() else {
        panic!("three packages expected");
    };
    assert_eq!(
        alamofire_package.source,
        SwiftPackageSource::Repository("https://github.com/Alamofire/Alamofire.git".to_owned())
    );
    assert_eq!(
        alamofire_package.requirement,
        SwiftRequirement::UpToNextMajor("5.9.0".to_owned())
    );
    assert_eq!(alamofire_package.line, 8);
    assert_eq!(
        nio_package.requirement,
        SwiftRequirement::Range("2.0.0".to_owned(), "2.60.0".to_owned(), false)
    );
    assert_eq!(
        local_package.source,
        SwiftPackageSource::Folder("packages/Models".to_owned())
    );

    // a product counts from the target's list and from the step that links it
    let products = xcode_project.targets[0].package_products.iter();
    let products: Vec<(&str, Option<usize>)> = products
        .map(|product| (product.name.as_str(), product.package_index))
        .collect();
    assert_eq!(
        products,
        [
            ("Alamofire", Some(0)),
            ("Models", None),
            ("NIOCore", Some(1)),
            ("NIOTool", Some(1))
        ]
    );
}

#[test]
fn names_the_modules_as_an_import_does() {
    let xcode_project = read_objects(
        "targets = (APP, TESTS, KIT, PLAYER); buildConfigurationList = PROJECT_LIST;",
        r#"
        PROJECT_LIST = { isa = XCConfigurationList; buildConfigurations = (PROJECT_DEBUG); };
        PROJECT_DEBUG = { isa = XCBuildConfiguration; name = Debug; buildSettings = { PRODUCT_NAME = ShopKit; }; };
        APP_LIST = { isa = XCConfigurationList; buildConfigurations = (APP_DEBUG, APP_RELEASE, ); };
        APP_DEBUG = { isa = XCBuildConfiguration; name = Debug; buildSettings = { PRODUCT_MODULE_NAME = "$(PRODUCT_NAME:c99extidentifier)"; PRODUCT_NAME = "$(APP_NAME) Dev"; APP_NAME = Shop; }; };
        APP_RELEASE = { isa = XCBuildConfiguration; name = Release; buildSettings = { PRODUCT_NAME = "${TARGET_NAME}"; }; };
        TESTS_LIST = { isa = XCConfigurationList; buildConfigurations = (TESTS_DEBUG); };
        TESTS_DEBUG = { isa = XCBuildConfiguration; name = Debug; buildSettings = { PRODUCT_NAME = "$(SET_IN_ANOTHER_FILE)"; }; };
        KIT_LIST = { isa = XCConfigurationList; buildConfigurations = (KIT_DEBUG); };
        KIT_DEBUG = { isa = XCBuildConfiguration; name = Debug; buildSettings = { PRODUCT_NAME = "$(inherited)"; }; };
        APP = { isa = PBXNativeTarget; name = Shop; buildConfigurationList = APP_LIST; };
        TESTS = { isa = PBXNativeTarget; name = "Shop-iOS Tests"; buildConfigurationList = TESTS_LIST; dependencies = (D1); };
        KIT = { isa = PBXNativeTarget; name = "Kit (iOS)"; buildConfigurationList = KIT_LIST; };
        PLAYER = { isa = PBXNativeTarget; name = 1Player; };
        D1 = { isa = PBXTargetDependency; target = APP; };
        "#,
    );
    let targets = xcode_project.targets.iter();
    let module_names: Vec<Vec<&str>> = targets.map(|target| to_texts(&target.module_names)).collect();
    assert_eq!(
        module_names,
        [
            vec!["Shop_Dev", "Shop"],
            vec!["Shop_iOS_Tests"],
            vec!["ShopKit"],
            vec!["_Player"]
        ]
    );
    assert_eq!(to_texts(&xcode_project.targets[1].target_names), ["Shop"]);
}

#[test]
fn returns_nothing_for_another_text() {
    let mut row_budget = ReadBudget::new(TEST_ROWS);
    let nested_text = format!("{{ objects = {}{}; }}", "(".repeat(100_000), ")".repeat(100_000));
    for source_text in [
        "",
        "<?xml version=\"1.0\"?>",
        "{ objects = { A = { isa = \"PBX",
        &nested_text,
    ] {
        assert_eq!(
            read_xcode_project("Shop.xcodeproj/project.pbxproj", source_text, &mut row_budget),
            None
        );
    }
}

#[test]
fn ends_at_groups_that_hold_each_other() {
    let xcode_project = read_objects(
        "targets = (APP);",
        r#"
        MAIN = { isa = PBXGroup; children = (OTHER, FILE); path = main; sourceTree = "<group>"; };
        OTHER = { isa = PBXGroup; children = (MAIN); path = other; sourceTree = "<group>"; };
        FILE = { isa = PBXFileReference; path = Order.swift; sourceTree = "<group>"; };
        B1 = { isa = PBXBuildFile; fileRef = FILE; };
        PHASE = { isa = PBXSourcesBuildPhase; files = (B1, ); };
        APP = { isa = PBXNativeTarget; name = Shop; buildPhases = (PHASE); };
        "#,
    );
    assert!(xcode_project.targets[0].swift_files.is_empty());
}

#[test]
fn stops_at_the_budget() {
    // write one long step that each of 2,000 targets names
    let build_files = "B1, ".repeat(2_000);
    let target_ids: Vec<String> = (0..2_000).map(|target_number| format!("T{target_number}")).collect();
    let target_texts: String = target_ids
        .iter()
        .map(|target_id| format!("{target_id} = {{ isa = PBXNativeTarget; name = Shop; buildPhases = (PHASE); }};\n"))
        .collect();
    let xcode_project = read_objects(
        &format!("targets = ({});", target_ids.join(", ")),
        &format!(
            "MAIN = {{ isa = PBXGroup; children = (FILE); sourceTree = \"<group>\"; }};\n\
             FILE = {{ isa = PBXFileReference; path = Order.swift; sourceTree = \"<group>\"; }};\n\
             B1 = {{ isa = PBXBuildFile; fileRef = FILE; }};\n\
             PHASE = {{ isa = PBXSourcesBuildPhase; files = ({build_files}); }};\n{target_texts}"
        ),
    );
    let file_count: usize = xcode_project
        .targets
        .iter()
        .map(|target| target.swift_files.len())
        .sum();
    assert!(file_count > 0 && file_count < TEST_ROWS, "read {file_count} files");
}
