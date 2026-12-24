//! Checks that a PHP class resolves through the autoload rules of its Composer project.

use crate::projects::{COMPOSER_PATH, COMPOSER_TEXT, ORDER_PATH, ORDER_TEXT, SERVICE_PATH, SERVICE_TEXT};
use crate::support::{list_calls, list_references, list_unresolved, read_files};

#[test]
fn resolves_the_longest_prefix_first() {
    let composer_text = r#"{"autoload": {"psr-4": {"App\\": "app/", "App\\Billing\\": "modules/billing/src/"}}}"#;
    let invoice_path = "modules/billing/src/Invoice.php";
    let invoice_text = "<?php\nnamespace App\\Billing;\n\nclass Invoice {}\n";
    let page_path = "app/OrderPage.php";
    let page_text =
        "<?php\nnamespace App;\n\nuse App\\Billing\\Invoice;\nuse App\\Models\\Order;\n\nclass OrderPage {}\n";
    let read_result = read_files(
        "performance",
        &[
            (COMPOSER_PATH, composer_text),
            (invoice_path, invoice_text),
            (ORDER_PATH, ORDER_TEXT),
            (page_path, page_text),
        ],
    );
    assert_eq!(list_references(&read_result, page_path), [ORDER_PATH, invoice_path]);
}

#[test]
fn prefers_the_class_of_the_files_own_project() {
    let catalog_composer = r#"{"name": "acme/catalog", "autoload": {"psr-4": {"Acme\\Catalog\\": "src/"}}}"#;
    let shop_composer = r#"{"require": {"acme/catalog": "*"}, "autoload": {"psr-4": {"App\\": "app/"}}}"#;
    let product_path = "packages/catalog/src/Product.php";
    let product_text = "<?php\nnamespace Acme\\Catalog;\n\nclass Product {}\n";

    // use the catalog's class in a page of the shop, and one that its project does not declare
    let page_path = "apps/shop/app/OrderPage.php";
    let page_text =
        "<?php\nnamespace App;\n\nuse Acme\\Catalog\\Product;\nuse App\\Models\\Order;\n\nclass OrderPage {}\n";
    let read_result = read_files(
        "performance",
        &[
            ("apps/shop/composer.json", shop_composer),
            ("apps/admin/composer.json", COMPOSER_TEXT),
            ("packages/catalog/composer.json", catalog_composer),
            ("apps/shop/app/Models/Order.php", ORDER_TEXT),
            ("apps/admin/app/Models/Order.php", ORDER_TEXT),
            (product_path, product_text),
            (page_path, page_text),
        ],
    );
    assert_eq!(
        list_references(&read_result, page_path),
        ["apps/shop/app/Models/Order.php", product_path]
    );
}

#[test]
fn resolves_a_class_with_no_composer_file_by_its_declaration() {
    let plugin_path = "plugin.php";
    let plugin_text = "<?php\n$orders = new Shop_Orders();\n$orders->list_open();\n";
    let orders_path = "includes/class-shop-orders.php";
    let orders_text = "<?php\nclass Shop_Orders {\n    public function list_open() {}\n}\n";
    let read_result = read_files("performance", &[(plugin_path, plugin_text), (orders_path, orders_text)]);
    assert_eq!(list_references(&read_result, plugin_path), [orders_path]);
    assert_eq!(
        list_calls(&read_result, plugin_path),
        [
            "Shop_Orders includes/class-shop-orders.php:2",
            "list_open includes/class-shop-orders.php:3",
        ]
    );
}

#[test]
fn references_each_file_of_an_ambiguous_class_and_records_no_call() {
    let page_path = "page.php";
    let page_text = "<?php\n$orders = new Shop_Orders();\n$orders->list_open();\nformat_price(1);\n";
    let orders_text = "<?php\nclass Shop_Orders {\n    public function list_open() {}\n}\nfunction format_price() {}\n";
    let read_result = read_files(
        "performance",
        &[
            (page_path, page_text),
            ("first/orders.php", orders_text),
            ("second/orders.php", orders_text),
        ],
    );
    assert_eq!(
        list_references(&read_result, page_path),
        ["first/orders.php", "second/orders.php"]
    );
    assert!(list_calls(&read_result, page_path).is_empty());

    // expect the same references for a function that several files declare
    let price_path = "price.php";
    let price_text = "<?php\nformat_price(1);\n";
    let read_result = read_files(
        "performance",
        &[
            (price_path, price_text),
            ("first/orders.php", orders_text),
            ("second/orders.php", orders_text),
        ],
    );
    assert_eq!(
        list_references(&read_result, price_path),
        ["first/orders.php", "second/orders.php"]
    );
    assert!(list_calls(&read_result, price_path).is_empty());
}

#[test]
fn records_an_import_of_a_missing_class_with_its_reason() {
    // import a namespace, which names no class, and a class of a package, which belongs to the package
    let page_path = "app/OrderPage.php";
    let page_text = r"<?php
namespace App;

use App\Generated\OrderClient;
use App\Services;
use GuzzleHttp\Client;

class OrderPage {
    public function __construct(private OrderClient $orders, private Services\OrderService $service, Client $client) {}
}
";
    let read_result = read_files(
        "performance",
        &[
            (COMPOSER_PATH, COMPOSER_TEXT),
            (SERVICE_PATH, SERVICE_TEXT),
            (page_path, page_text),
        ],
    );
    assert_eq!(
        list_unresolved(&read_result, page_path),
        ["App\\Generated\\OrderClient (generated or missing type)"]
    );
    assert_eq!(list_references(&read_result, page_path), [SERVICE_PATH]);
}

#[test]
fn resolves_a_class_of_a_class_map() {
    // map a folder in the class map. the file's name does not show its class
    let page_path = "web/page.php";
    let orders_path = "lib/legacy/orders.inc.php";
    let read_result = read_files(
        "performance",
        &[
            (COMPOSER_PATH, r#"{"autoload": {"classmap": ["lib/"]}}"#),
            (page_path, "<?php\nLegacyOrders::list_open();\n"),
            (
                orders_path,
                "<?php\nclass LegacyOrders {\n    public static function list_open() {}\n}\n",
            ),
        ],
    );
    assert_eq!(list_references(&read_result, page_path), [orders_path]);
    assert_eq!(
        list_calls(&read_result, page_path),
        ["list_open lib/legacy/orders.inc.php:2"]
    );
}

#[test]
fn leaves_the_classes_of_installed_packages_outside() {
    // map a namespace to the folder of a package, which stands outside the read
    let page_path = "app/page.php";
    let composer_text = r#"{"autoload": {"psr-4": {"App\\": "app/", "Shop\\Core\\": "vendor/shop/core/src/"}}}"#;
    let page_text = "<?php\nuse App\\Order;\nuse Shop\\Core\\Cart;\nnew Order();\nnew Cart();\n";
    let read_result = read_files("performance", &[(COMPOSER_PATH, composer_text), (page_path, page_text)]);
    assert_eq!(
        list_unresolved(&read_result, page_path),
        ["App\\Order (generated or missing type)"]
    );
}

#[test]
fn resolves_a_function_of_wordpress_in_a_plugin() {
    // read WordPress with no Composer file. a plugin names the core's functions with no import
    let plugin_path = "wp-content/plugins/shop/shop.php";
    let posts_path = "wp-includes/post.php";
    let read_result = read_files(
        "performance",
        &[
            (
                plugin_path,
                "<?php\nfunction shop_title() {\n    return get_post_title(1);\n}\n",
            ),
            (posts_path, "<?php\nfunction get_post_title($post) {}\n"),
        ],
    );
    assert_eq!(list_references(&read_result, plugin_path), [posts_path]);
    assert_eq!(
        list_calls(&read_result, plugin_path),
        ["get_post_title wp-includes/post.php:3"]
    );
}
