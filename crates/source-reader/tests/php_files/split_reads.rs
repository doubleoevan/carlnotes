//! Checks the links of a read that holds only some of the selected files.

use crate::projects::{COMPOSER_PATH, MODEL_FILES, ORDER_PATH, PAGE_PATH, SERVICE_PATH, SERVICE_TEXT};
use crate::support::{list_calls, list_references, list_unresolved, read_files, read_selected};

/// Holds a call of a service, of a model and of two functions, and creates an object.
const PAGE_TEXT: &str = r"<?php
use App\Models\Order;
use App\Services\OrderService;

function page(OrderService $orders, Order $order) {
    $orders->total(1);
    $order->customer();
    money(1);
    format_date('today');
    new Shop_Cart();
}
";

/// Holds a Composer file that loads one file of functions for every request.
const COMPOSER_TEXT: &str = r#"{"autoload": {"psr-4": {"App\\": "app/"}, "files": ["app/helpers.php"]}}"#;

/// Names the file of functions that Composer loads.
const HELPERS_PATH: &str = "app/helpers.php";

/// Lists every file of the selection.
const SOURCE_FILES: [(&str, &str); 6] = [
    (COMPOSER_PATH, COMPOSER_TEXT),
    (PAGE_PATH, PAGE_TEXT),
    (SERVICE_PATH, SERVICE_TEXT),
    (HELPERS_PATH, "<?php\nfunction money($cents) {}\n"),
    ("lib/dates.php", "<?php\nfunction format_date($date) {}\n"),
    ("lib/cart.php", "<?php\nclass Shop_Cart {}\n"),
];

#[test]
fn keeps_the_edges_to_classes_that_a_path_names() {
    let mut selected_paths: Vec<&str> = SOURCE_FILES.iter().map(|(file_path, _)| *file_path).collect();
    selected_paths.push(ORDER_PATH);

    // read a batch with the page, the Composer file and the file that Composer loads
    let batch_files = [SOURCE_FILES[0], SOURCE_FILES[1], SOURCE_FILES[3]];
    let read_result = read_selected("performance", &batch_files, &selected_paths);
    assert_eq!(
        list_references(&read_result, PAGE_PATH),
        [ORDER_PATH, SERVICE_PATH, HELPERS_PATH]
    );
    assert!(list_unresolved(&read_result, PAGE_PATH).is_empty());

    // expect only the call of `money`, because a call needs its declaration and the batch holds no other one
    assert_eq!(list_calls(&read_result, PAGE_PATH), ["money app/helpers.php:8"]);
}

#[test]
fn adds_the_links_by_declaration_in_a_whole_read() {
    let mut source_files = MODEL_FILES.to_vec();
    source_files.extend(SOURCE_FILES.iter().skip(1));
    let read_result = read_files("performance", &source_files);
    assert_eq!(
        list_references(&read_result, PAGE_PATH),
        [ORDER_PATH, SERVICE_PATH, HELPERS_PATH, "lib/cart.php", "lib/dates.php"]
    );
    assert_eq!(
        list_calls(&read_result, PAGE_PATH),
        [
            "total app/Services/OrderService.php:6",
            "customer app/Models/Order.php:7",
            "money app/helpers.php:8",
            "format_date lib/dates.php:9",
            "Shop_Cart lib/cart.php:10",
        ]
    );
}
