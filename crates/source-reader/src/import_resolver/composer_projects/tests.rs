//! Checks which files a class name leads to for each kind of autoload rule and each group of projects.

use super::*;

/// Holds the projects of a test with its selected paths.
struct TestSelection {
    /// Holds the projects.
    composer_projects: ComposerProjects,
    /// Lists the selected paths.
    paths: Vec<String>,
}

impl TestSelection {
    /// Reads the Composer files of a test. The other paths need no text.
    fn new(composer_files: &[(&str, &str)], selected_paths: &[&str]) -> Self {
        let manifest_texts: Vec<(String, String)> = composer_files
            .iter()
            .map(|(file_path, file_text)| ((*file_path).to_owned(), (*file_text).to_owned()))
            .collect();
        Self {
            composer_projects: ComposerProjects::read(&manifest_texts),
            paths: selected_paths.iter().map(|file_path| (*file_path).to_owned()).collect(),
        }
    }

    /// Finds the files of a class that a file names.
    fn find_class(&self, from_path: &str, class_name: &str) -> ClassPaths {
        let project_id = self.composer_projects.linked_projects.find_project(from_path);
        self.composer_projects.find_class(project_id, class_name, |class_path| {
            self.paths.iter().any(|selected_path| selected_path == class_path)
        })
    }

    /// Checks the files of each class. An empty text expects a class outside the selection and `?` expects a class
    /// that is generated or missing.
    fn assert_classes(&self, from_path: &str, expected_classes: &[(&str, &str)]) {
        for (class_name, expected_paths) in expected_classes {
            let class_paths = self.find_class(from_path, class_name);
            let found_text = match (class_paths.file_paths.join(" "), class_paths.has_project_prefix) {
                (path_text, true) if path_text.is_empty() => "?".to_owned(),
                (path_text, _) => path_text,
            };
            assert_eq!(found_text, *expected_paths, "{class_name}");
        }
    }
}

#[test]
fn takes_the_longest_prefix_first() {
    let test_selection = TestSelection::new(
        &[(
            "composer.json",
            r#"{ "autoload": { "psr-4": { "App\\": "app/", "App\\Billing\\": "./modules/billing/src" } } }"#,
        )],
        &[
            "app/Billing/Invoice.php",
            "app/Billing/Legacy.php",
            "app/Models/Order.php",
            "modules/billing/src/Invoice.php",
            "modules/billing/src/Tax/Rate.php",
        ],
    );
    test_selection.assert_classes(
        "app/Http/OrderController.php",
        &[
            ("App\\Billing\\Invoice", "modules/billing/src/Invoice.php"),
            ("App\\Billing\\Tax\\Rate", "modules/billing/src/Tax/Rate.php"),
            ("App\\Models\\Order", "app/Models/Order.php"),
            // expect a shorter prefix to hold what the longest one does not
            ("App\\Billing\\Legacy", "app/Billing/Legacy.php"),
            ("App\\Models\\Missing", "?"),
            ("GuzzleHttp\\Client", ""),
            ("Order", ""),
        ],
    );
}

#[test]
fn tries_each_folder_of_a_prefix() {
    // read the rules that Laravel's own repository has
    let test_selection = TestSelection::new(
        &[(
            "composer.json",
            r#"{ "autoload": { "files": ["src/Illuminate/Support/helpers.php"], "psr-4": { "Illuminate\\": "src/Illuminate/", "Illuminate\\Support\\": ["src/Illuminate/Macroable/", "src/Illuminate/Collections/", "src/Illuminate/Conditionable/", "src/Illuminate/Reflection/"] } } }"#,
        )],
        &[
            "src/Illuminate/Collections/Collection.php",
            "src/Illuminate/Conditionable/Traits/Conditionable.php",
            "src/Illuminate/Macroable/Traits/Macroable.php",
            "src/Illuminate/Support/Str.php",
        ],
    );
    test_selection.assert_classes(
        "src/Illuminate/Http/Request.php",
        &[
            (
                "Illuminate\\Support\\Collection",
                "src/Illuminate/Collections/Collection.php",
            ),
            (
                "Illuminate\\Support\\Traits\\Macroable",
                "src/Illuminate/Macroable/Traits/Macroable.php",
            ),
            (
                "Illuminate\\Support\\Traits\\Conditionable",
                "src/Illuminate/Conditionable/Traits/Conditionable.php",
            ),
            ("Illuminate\\Support\\Str", "src/Illuminate/Support/Str.php"),
        ],
    );
}

#[test]
fn reads_the_empty_prefix_and_the_rules_of_tests() {
    let test_selection = TestSelection::new(
        &[(
            "composer.json",
            r#"{ "autoload": { "psr-4": { "": "src/" } }, "autoload-dev": { "psr-4": { "Tests\\": "tests/" } } }"#,
        )],
        &["src/Shop/Order.php", "src/Money.php", "tests/OrderFactory.php"],
    );
    test_selection.assert_classes(
        "src/Shop/Cart.php",
        &[
            ("Shop\\Order", "src/Shop/Order.php"),
            ("Money", "src/Money.php"),
            ("Tests\\OrderFactory", "tests/OrderFactory.php"),
            ("Tests\\Missing", "?"),
            // expect no claim of the empty prefix on a class that has no file
            ("Monolog\\Logger", ""),
        ],
    );
}

#[test]
fn turns_the_underscores_of_a_psr0_name_into_folders() {
    let test_selection = TestSelection::new(
        &[(
            "composer.json",
            r#"{ "autoload": { "psr-0": { "Legacy_": "lib/", "Acme\\Mail": ["mail/src", "mail/old"], "": "classes" } } }"#,
        )],
        &[
            "lib/Legacy/Order/Total.php",
            "mail/old/Acme/Mail/Send/Later.php",
            "classes/Cart.php",
        ],
    );
    test_selection.assert_classes(
        "index.php",
        &[
            ("Legacy_Order_Total", "lib/Legacy/Order/Total.php"),
            ("Acme\\Mail\\Send_Later", "mail/old/Acme/Mail/Send/Later.php"),
            ("Cart", "classes/Cart.php"),
            ("Legacy_Order_Missing", "?"),
            ("Twig_Environment", ""),
        ],
    );
}

#[test]
fn takes_the_own_project_and_then_the_required_ones() {
    let shop_rules = r#""autoload": { "psr-4": { "App\\": "src/" } }"#;
    let shop_file = format!(r#"{{ "name": "acme/shop", "require": {{ "Acme/Catalog": "*" }}, {shop_rules} }}"#);
    let admin_file = format!(r#"{{ "name": "acme/admin", {shop_rules} }}"#);
    let test_selection = TestSelection::new(
        &[
            ("apps/shop/composer.json", &shop_file),
            ("apps/admin/composer.json", &admin_file),
            (
                "packages/catalog/composer.json",
                r#"{ "name": "acme/catalog", "require-dev": { "acme/money": "*" }, "autoload": { "psr-4": { "Acme\\Catalog\\": "src" } } }"#,
            ),
            (
                "packages/money/composer.json",
                r#"{ "name": "acme/money", "autoload": { "psr-4": { "Acme\\": "src" } } }"#,
            ),
            (
                "packages/old/composer.json",
                r#"{ "name": "acme/old", "autoload": { "psr-4": { "Acme\\": "src" } } }"#,
            ),
        ],
        &[
            "apps/admin/src/Models/Order.php",
            "apps/shop/src/Models/Order.php",
            "packages/catalog/src/Product.php",
            "packages/money/src/Money.php",
            "packages/old/src/Money.php",
        ],
    );
    test_selection.assert_classes(
        "apps/shop/src/Http/OrderController.php",
        &[
            ("App\\Models\\Order", "apps/shop/src/Models/Order.php"),
            ("Acme\\Catalog\\Product", "packages/catalog/src/Product.php"),
            // let `shop` see `money` through `catalog`
            ("Acme\\Money", "packages/money/src/Money.php"),
        ],
    );

    // expect every other project for one that requires nothing. no rule prefers one of them
    test_selection.assert_classes(
        "apps/admin/src/Http/OrderController.php",
        &[
            ("App\\Models\\Order", "apps/admin/src/Models/Order.php"),
            ("Acme\\Money", "packages/money/src/Money.php packages/old/src/Money.php"),
        ],
    );
    test_selection.assert_classes(
        "scripts/report.php",
        &[(
            "App\\Models\\Order",
            "apps/admin/src/Models/Order.php apps/shop/src/Models/Order.php",
        )],
    );
}

#[test]
fn takes_the_nearest_project_of_a_name() {
    let catalog_file = r#"{ "name": "acme/catalog", "autoload": { "psr-4": { "Acme\\Catalog\\": "src" } } }"#;
    let shop_file = r#"{ "require": { "acme/catalog": "*" } }"#;
    let test_selection = TestSelection::new(
        &[
            ("first/packages/catalog/composer.json", catalog_file),
            ("first/shop/composer.json", shop_file),
            ("second/packages/catalog/composer.json", catalog_file),
            ("second/shop/composer.json", shop_file),
            ("third/packages/catalog/composer.json", catalog_file),
        ],
        &[
            "first/packages/catalog/src/Product.php",
            "second/packages/catalog/src/Product.php",
            "third/packages/catalog/src/Product.php",
        ],
    );
    for (shop_path, product_path) in [
        ("first/shop/index.php", "first/packages/catalog/src/Product.php"),
        ("second/shop/index.php", "second/packages/catalog/src/Product.php"),
    ] {
        test_selection.assert_classes(shop_path, &[("Acme\\Catalog\\Product", product_path)]);
    }

    // sort `kit-old` between `kit` and `kit/shop`. it is no folder above the shop
    let test_selection = TestSelection::new(
        &[
            ("kit-old/composer.json", catalog_file),
            ("kit/composer.json", catalog_file),
            ("kit/shop/composer.json", shop_file),
        ],
        &["kit-old/src/Product.php", "kit/src/Product.php"],
    );
    test_selection.assert_classes(
        "kit/shop/index.php",
        &[("Acme\\Catalog\\Product", "kit/src/Product.php")],
    );
}

#[test]
fn takes_the_nearest_composer_file_above_a_file() {
    let test_selection = TestSelection::new(
        &[
            ("composer.json", r#"{ "autoload": { "psr-4": { "App\\": "app" } } }"#),
            (
                "modules/blog/composer.json",
                r#"{ "autoload": { "psr-4": { "App\\": "src", "Escape\\": "../../../outside" } } }"#,
            ),
        ],
        &["app/Post.php", "modules/blog/src/Post.php"],
    );
    let composer_projects = &test_selection.composer_projects;
    assert_eq!(
        composer_projects
            .linked_projects
            .root_folder(composer_projects.linked_projects.find_project("app/Post.php")),
        ""
    );
    assert_eq!(
        composer_projects.linked_projects.root_folder(
            composer_projects
                .linked_projects
                .find_project("modules/blog/src/Post.php")
        ),
        "modules/blog"
    );
    test_selection.assert_classes("app/Http/Home.php", &[("App\\Post", "app/Post.php")]);
    test_selection.assert_classes(
        "modules/blog/src/Http/Home.php",
        &[
            ("App\\Post", "modules/blog/src/Post.php"),
            // expect no file in a folder outside the repository, but the prefix is still the project's own
            ("Escape\\Post", "?"),
        ],
    );
}

#[test]
fn stops_at_the_limits() {
    // name one file in each of a hundred projects
    let list_paths = |file_name: &str| -> Vec<String> {
        let project_indexes = 0..100;
        project_indexes
            .map(|project_index| format!("plugin-{project_index:03}/{file_name}"))
            .collect()
    };

    // give every project the same class
    let (project_paths, class_paths) = (list_paths("composer.json"), list_paths("Order.php"));
    let composer_files: Vec<(&str, &str)> = project_paths
        .iter()
        .map(|composer_path| {
            (
                composer_path.as_str(),
                r#"{ "autoload": { "psr-4": { "App\\": "" } } }"#,
            )
        })
        .collect();

    // expect at most eight files for a file outside every project
    let every_path: Vec<&str> = class_paths.iter().map(String::as_str).collect();
    let test_selection = TestSelection::new(&composer_files, &every_path);
    assert_eq!(
        test_selection.find_class("index.php", "App\\Order").file_paths,
        class_paths[..8]
    );

    // try only the first folders of the other projects
    let last_selection = TestSelection::new(&composer_files, &every_path[99..]);
    assert!(
        last_selection
            .find_class("index.php", "App\\Order")
            .file_paths
            .is_empty()
    );

    // expect the file from inside its own project
    assert_eq!(
        last_selection
            .find_class("plugin-099/index.php", "App\\Order")
            .file_paths,
        class_paths[99..]
    );
}

#[test]
fn tries_a_limited_number_of_folders_for_one_name() {
    // fit both prefixes to the class. the longer one comes first
    let to_composer_text = |folder_count: usize| {
        let folder_names: Vec<String> = (0..folder_count)
            .map(|folder_index| format!("\"models{folder_index}\""))
            .collect();
        let folder_list = folder_names.join(", ");
        format!(r#"{{ "autoload": {{ "psr-4": {{ "App\\Models\\": [{folder_list}], "App\\": "app" }} }} }}"#)
    };

    // expect a try of the shorter prefix only if the longer one leaves one
    for (folder_count, found_path) in [(63, "app/Models/Order.php"), (64, "?")] {
        let composer_text = to_composer_text(folder_count);
        let test_selection = TestSelection::new(&[("composer.json", &composer_text)], &["app/Models/Order.php"]);
        test_selection.assert_classes("index.php", &[("App\\Models\\Order", found_path)]);
    }

    // leave out a long folder, because a lookup joins its path to it
    for (name_bytes, is_folder_read) in [(512, true), (513, false)] {
        let folder_name = "a".repeat(name_bytes);
        let class_path = format!("{folder_name}/Order.php");
        let composer_text = format!(r#"{{ "autoload": {{ "psr-4": {{ "App\\": "{folder_name}" }} }} }}"#);
        let test_selection = TestSelection::new(&[("composer.json", &composer_text)], &[class_path.as_str()]);

        // expect the prefix to stay the project's own
        let found_path = if is_folder_read {
            class_path.as_str()
        } else {
            "?"
        };
        test_selection.assert_classes("index.php", &[("App\\Order", found_path)]);
    }
}

#[test]
fn reads_a_limited_number_of_requirements() {
    for (project_count, is_last_requirement_read) in [(80, true), (100, false)] {
        // require every project from each of them, and `orders` from the last one too
        let requirement_texts: Vec<String> = (0..project_count)
            .map(|project_index| format!("\"acme/p{project_index:03}\": \"*\""))
            .collect();

        // write the file of one project
        let to_composer_file = |project_index: usize, last_name: &str| {
            let requirement_list = requirement_texts.join(", ");
            let composer_text =
                format!(r#"{{ "name": "acme/p{project_index:03}", "require": {{ {requirement_list}{last_name} }} }}"#);
            (format!("p{project_index:03}/composer.json"), composer_text)
        };

        // give only the last project the requirement for `orders`
        let last_index = project_count - 1;
        let mut composer_files: Vec<(String, String)> = (0..last_index)
            .map(|project_index| to_composer_file(project_index, ""))
            .collect();
        composer_files.extend([
            to_composer_file(last_index, r#", "acme/orders": "*""#),
            (
                "zoo/composer.json".to_owned(),
                r#"{ "name": "acme/orders" }"#.to_owned(),
            ),
        ]);

        // expect `orders` only if the search reads the last requirement before its limit
        let composer_projects = ComposerProjects::read(&composer_files);
        let seen_projects = composer_projects.linked_projects.list_seen_projects(0);
        assert_eq!(
            seen_projects.len(),
            project_count - 1 + usize::from(is_last_requirement_read)
        );
    }
}

#[test]
fn keeps_a_limited_number_of_folders_for_every_project_together() {
    // give each project 1,024 folders, and only the first one a class
    let folder_names: Vec<String> = (1..1024).map(|folder_index| format!("\"f{folder_index}\"")).collect();
    let folder_list = folder_names.join(", ");

    // write the file of each project
    let composer_files: Vec<(String, String)> = (0..65)
        .map(|project_index| {
            let composer_text =
                format!(r#"{{ "autoload": {{ "psr-4": {{ "P{project_index}\\": ["src", {folder_list}] }} }} }}"#);
            (format!("p{project_index:02}/composer.json"), composer_text)
        })
        .collect();

    // borrow each file's path and text for the selection
    let composer_files: Vec<(&str, &str)> = composer_files
        .iter()
        .map(|(composer_path, composer_text)| (composer_path.as_str(), composer_text.as_str()))
        .collect();

    // fill every place with the folders of 64 projects. the prefix of the last project covers no class
    let test_selection = TestSelection::new(&composer_files, &["p63/src/Order.php", "p64/src/Order.php"]);
    test_selection.assert_classes("index.php", &[("P63\\Order", "p63/src/Order.php"), ("P64\\Order", "")]);
}

#[test]
fn survives_hostile_files() {
    let deep_text = format!("{{ \"autoload\": {}{} }}", "[".repeat(100_000), "]".repeat(100_000));
    let wrong_types = r#"{ "name": 7, "require": ["acme/catalog"], "autoload": { "psr-4": { "App\\": 7, "Shop\\": [1, "shop"] }, "psr-0": "lib" }, "autoload-dev": null }"#;
    let test_selection = TestSelection::new(
        &[
            ("deep/composer.json", &deep_text),
            ("broken/composer.json", "{ \"name\": "),
            ("list/composer.json", "[]"),
            ("composer.json", wrong_types),
        ],
        &["shop/Order.php", "deep/shop/Order.php"],
    );
    test_selection.assert_classes(
        "index.php",
        &[
            ("Shop\\Order", "shop/Order.php"),
            ("App\\Order", ""),
            ("\\", ""),
            ("", ""),
        ],
    );

    // follow a cycle of requirements once
    let cyclic_selection = TestSelection::new(
        &[
            (
                "one/composer.json",
                r#"{ "name": "acme/one", "require": { "acme/two": "*" } }"#,
            ),
            (
                "two/composer.json",
                r#"{ "name": "acme/two", "require": { "acme/one": "*" } }"#,
            ),
        ],
        &[],
    );
    assert_eq!(
        cyclic_selection.composer_projects.linked_projects.list_seen_projects(0),
        [1]
    );
}
