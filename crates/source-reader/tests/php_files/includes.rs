//! Checks that a path of a `require` or an `include` links two files.

use crate::projects::{COMPOSER_PATH, COMPOSER_TEXT};
use crate::support::{list_calls, list_checks, list_references, list_unresolved, read_files};

/// Names a file with a function.
const ORDERS_PATH: &str = "lib/orders.php";

/// Holds a function that a script calls.
const ORDERS_TEXT: &str = "<?php\nfunction list_orders() { return []; }\n";

#[test]
fn resolves_a_path_from_the_files_own_folder() {
    let script_path = "bin/tools/export.php";
    let script_text = "<?php\nrequire_once dirname(__FILE__, 3) . '/lib/orders.php';\nrequire __DIR__ . '/boot.php';\ninclude 'settings.php';\nlist_orders();\n";
    let read_result = read_files(
        "performance",
        &[
            (script_path, script_text),
            (ORDERS_PATH, ORDERS_TEXT),
            ("bin/tools/boot.php", "<?php\n$booted = true;\n"),
            ("bin/tools/settings.php", "<?php\n$debug = true;\n"),
        ],
    );
    assert_eq!(
        list_references(&read_result, script_path),
        ["bin/tools/boot.php", "bin/tools/settings.php", ORDERS_PATH]
    );
    assert_eq!(list_calls(&read_result, script_path), ["list_orders lib/orders.php:5"]);
}

#[test]
fn resolves_a_relative_path_from_the_projects_root() {
    // name a path from the root of the machine, which is no file of the repository
    let script_path = "shop/bin/export.php";
    let script_text = "<?php\nrequire 'lib/orders.php';\nrequire '/lib/orders.php';\n";
    let read_result = read_files(
        "performance",
        &[
            ("shop/composer.json", COMPOSER_TEXT),
            (script_path, script_text),
            ("shop/lib/orders.php", ORDERS_TEXT),
            (ORDERS_PATH, ORDERS_TEXT),
        ],
    );
    assert_eq!(list_references(&read_result, script_path), ["shop/lib/orders.php"]);
}

#[test]
fn resolves_a_path_from_the_constants_of_another_file() {
    let settings_text = "<?php\ndefine('ABSPATH', __DIR__ . '/');\ndefine('WPINC', 'wp-includes');\n";
    let plugin_text = "<?php\ndefine('SHOP_PATH', plugin_dir_path(__FILE__));\nrequire SHOP_PATH . 'orders.php';\n";
    let loader_text = "<?php\nrequire ABSPATH . WPINC . '/post.php';\nrequire_once ABSPATH . 'wp-includes/user.php';\n";
    let read_result = read_files(
        "performance",
        &[
            ("wp-load.php", settings_text),
            ("wp-settings.php", loader_text),
            ("wp-includes/post.php", "<?php\n"),
            ("wp-includes/user.php", "<?php\n"),
            ("wp-content/plugins/shop/shop.php", plugin_text),
            ("wp-content/plugins/shop/orders.php", "<?php\n"),
        ],
    );
    assert_eq!(
        list_references(&read_result, "wp-settings.php"),
        ["wp-includes/post.php", "wp-includes/user.php"]
    );
    assert_eq!(
        list_references(&read_result, "wp-content/plugins/shop/shop.php"),
        ["wp-content/plugins/shop/orders.php"]
    );
}

#[test]
fn resolves_a_path_from_a_constant_that_names_another_one() {
    // put the file with the first constant after the one that needs it
    let plugin_text = r"<?php
define('SHOP_FILE', __FILE__);
define('SHOP_FOLDER', dirname(SHOP_FILE));
define('SHOP_LIBRARY', SHARED_FOLDER . '/lib');
require SHOP_FOLDER . '/orders.php';
require SHOP_LIBRARY . '/items.php';
";
    let read_result = read_files(
        "performance",
        &[
            ("shop/shop.php", plugin_text),
            ("shop/orders.php", "<?php\n"),
            ("shared/lib/items.php", "<?php\n"),
            ("zoo.php", "<?php\ndefine('SHARED_FOLDER', __DIR__ . '/shared');\n"),
        ],
    );
    assert_eq!(
        list_references(&read_result, "shop/shop.php"),
        ["shared/lib/items.php", "shop/orders.php"]
    );
}

#[test]
fn resolves_nothing_from_a_constant_with_two_folders() {
    let read_result = read_files(
        "performance",
        &[
            ("first.php", "<?php\ndefine('LIBRARY', __DIR__ . '/lib');\n"),
            ("tools/second.php", "<?php\ndefine('LIBRARY', __DIR__ . '/lib');\n"),
            ("page.php", "<?php\nrequire LIBRARY . '/orders.php';\n"),
            (ORDERS_PATH, ORDERS_TEXT),
            ("tools/lib/orders.php", ORDERS_TEXT),
        ],
    );
    assert!(list_references(&read_result, "page.php").is_empty());
}

#[test]
fn resolves_the_path_helpers_of_laravel() {
    let provider_path = "app/Providers/RouteServiceProvider.php";
    let provider_text = "<?php\nnamespace App\\Providers;\n\nclass RouteServiceProvider {\n    public function map() {\n        require base_path('routes/shop.php');\n        require app_path('helpers.php');\n    }\n}\n";
    let read_result = read_files(
        "performance",
        &[
            (COMPOSER_PATH, COMPOSER_TEXT),
            (provider_path, provider_text),
            ("routes/shop.php", "<?php\n"),
            ("app/helpers.php", "<?php\n"),
        ],
    );
    assert_eq!(
        list_references(&read_result, provider_path),
        ["app/helpers.php", "routes/shop.php"]
    );
}

#[test]
fn leaves_a_path_that_can_change_and_an_unselected_file_alone() {
    let page_path = "page.php";
    let page_text = "<?php\nrequire $template;\ninclude \"pages/{$page}.php\";\nrequire __DIR__ . '/../vendor/autoload.php';\nrequire __DIR__ . '/vendor/autoload.php';\n";
    let read_result = read_files(
        "performance",
        &[(page_path, page_text), ("pages/orders.php", "<?php\n")],
    );
    assert!(list_references(&read_result, page_path).is_empty());
    assert!(list_unresolved(&read_result, page_path).is_empty());
}

#[test]
fn resolves_a_path_from_the_folder_of_a_wordpress_theme() {
    let menu_text = r"<?php
require get_template_directory() . '/inc/menu.php';
require_once get_theme_file_path('inc/icons.php');
require trailingslashit(get_stylesheet_directory()) . 'inc/fonts.php';
include get_template_directory() . '/inc/' . $name . '.php';
";
    let theme_files = [
        ("wp-content/themes/bakery/functions.php", "<?php\n"),
        ("wp-content/themes/bakery/parts/header.php", menu_text),
        ("wp-content/themes/bakery/inc/menu.php", "<?php\n"),
        ("wp-content/themes/bakery/inc/icons.php", "<?php\n"),
        ("wp-content/themes/bakery/inc/fonts.php", "<?php\n"),
        ("wp-content/themes/other/functions.php", "<?php\n"),
        ("wp-content/themes/other/inc/menu.php", "<?php\n"),
    ];
    let read_result = read_files("security", &theme_files);
    assert_eq!(
        list_references(&read_result, "wp-content/themes/bakery/parts/header.php"),
        [
            "wp-content/themes/bakery/inc/fonts.php",
            "wp-content/themes/bakery/inc/icons.php",
            "wp-content/themes/bakery/inc/menu.php",
        ]
    );

    // only the path with a name that can change runs any file
    assert_eq!(
        list_checks(&read_result, "wp-content/themes/bakery/parts/header.php"),
        ["dynamicCode:5 PHP include"]
    );
}
