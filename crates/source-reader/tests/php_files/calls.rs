//! Checks that a PHP call names a declaration that the reader found.

use crate::projects::{
    COMPOSER_PATH, COMPOSER_TEXT, MODEL_FILES, ORDER_PATH, PAYABLE_PATH, SERVICE_PATH, SERVICE_TEXT,
};
use crate::support::{list_calls, list_references, read_files};

/// Names a controller of the application.
const CONTROLLER_PATH: &str = "app/Http/Controllers/OrderController.php";

#[test]
fn records_a_call_on_a_promoted_parameter() {
    let controller_text = r"<?php
namespace App\Http\Controllers;

use App\Services\OrderService;

class OrderController {
    public function __construct(private OrderService $orders) {}

    public function show(int $id): int { return $this->orders->total($id); }
}
";
    let read_result = read_files(
        "performance",
        &[
            (COMPOSER_PATH, COMPOSER_TEXT),
            (SERVICE_PATH, SERVICE_TEXT),
            (CONTROLLER_PATH, controller_text),
        ],
    );
    assert_eq!(list_references(&read_result, CONTROLLER_PATH), [SERVICE_PATH]);
    assert_eq!(
        list_calls(&read_result, CONTROLLER_PATH),
        ["total app/Services/OrderService.php:9"]
    );
}

#[test]
fn records_a_call_of_a_method_that_a_trait_or_a_parent_declares() {
    let page_text = "<?php\nuse App\\Models\\Order;\n\nfunction pay(Order $order, App\\Models\\RushOrder $rush) {\n    $order->markPaid();\n    $rush->markPaid();\n    $rush->customer();\n}\n";
    let rush_order_text = "<?php\nnamespace App\\Models;\n\nclass RushOrder extends Order {}\n";
    let mut source_files = MODEL_FILES.to_vec();
    source_files.extend([
        ("app/pay.php", page_text),
        ("app/Models/RushOrder.php", rush_order_text),
    ]);
    let read_result = read_files("performance", &source_files);
    assert_eq!(
        list_calls(&read_result, "app/pay.php"),
        [
            "markPaid app/Models/Concerns/Payable.php:5",
            "markPaid app/Models/Concerns/Payable.php:6",
            "customer app/Models/Order.php:7",
        ]
    );
    assert_eq!(
        list_references(&read_result, "app/pay.php"),
        [PAYABLE_PATH, ORDER_PATH, "app/Models/RushOrder.php"]
    );
}

#[test]
fn tells_the_method_of_a_parent_from_the_method_of_a_trait() {
    let rush_order_text = "<?php\nnamespace App\\Models;\n\nclass RushOrder extends Shipment {\n    use Dated;\n    public function ship() {\n        parent::send();\n        $this->send();\n    }\n}\n";
    let source_files = [
        (COMPOSER_PATH, COMPOSER_TEXT),
        (
            "app/Models/Dated.php",
            "<?php\nnamespace App\\Models;\n\ntrait Dated {\n    public function send() {}\n}\n",
        ),
        ("app/Models/RushOrder.php", rush_order_text),
        (
            "app/Models/Shipment.php",
            "<?php\nnamespace App\\Models;\n\nclass Shipment {\n    public function send() {}\n}\n",
        ),
    ];
    let read_result = read_files("performance", &source_files);
    assert_eq!(
        list_calls(&read_result, "app/Models/RushOrder.php"),
        ["send app/Models/Shipment.php:7", "send app/Models/Dated.php:8"]
    );
}

#[test]
fn records_no_call_of_a_method_that_no_selected_file_declares() {
    let page_text = "<?php\nuse App\\Models\\Order;\n\n$order = Order::whereStatus('open')->first();\n$order->save();\nstrlen('a');\n";
    let mut source_files = MODEL_FILES.to_vec();
    source_files.push(("app/page.php", page_text));
    let read_result = read_files("performance", &source_files);
    assert!(list_calls(&read_result, "app/page.php").is_empty());
    assert_eq!(list_references(&read_result, "app/page.php"), [ORDER_PATH]);
}

#[test]
fn records_a_call_of_a_class_that_the_code_creates_and_of_an_interface() {
    let totals_text = "<?php\nnamespace App\\Services;\n\ninterface Totals {\n    public function sum(): int;\n}\n";
    let page_text = "<?php\nuse App\\Services\\OrderService;\nuse App\\Services\\Totals;\n\nfunction page(Totals $totals) {\n    $orders = new OrderService();\n    return $orders->total($totals->sum());\n}\n";
    let read_result = read_files(
        "performance",
        &[
            (COMPOSER_PATH, COMPOSER_TEXT),
            (SERVICE_PATH, SERVICE_TEXT),
            ("app/Services/Totals.php", totals_text),
            ("app/page.php", page_text),
        ],
    );
    assert_eq!(
        list_calls(&read_result, "app/page.php"),
        [
            "OrderService app/Services/OrderService.php:6",
            "sum app/Services/Totals.php:7",
            "total app/Services/OrderService.php:7",
        ]
    );
}

#[test]
fn references_the_class_of_a_callable_and_records_no_call() {
    let controller_text =
        "<?php\nnamespace App\\Http\\Controllers;\n\nclass OrderController {\n    public function index() {}\n}\n";
    let route_text = "<?php\nuse App\\Http\\Controllers\\OrderController;\nuse Illuminate\\Support\\Facades\\Route;\n\nRoute::get('/orders', [OrderController::class, 'index']);\n";
    let older_text = "<?php\nRoute::post('/orders', 'OrderController@index');\nRoute::put('/orders', ['as' => 'orders', 'uses' => 'App\\Http\\Controllers\\OrderController@index']);\n";
    let read_result = read_files(
        "performance",
        &[
            (COMPOSER_PATH, COMPOSER_TEXT),
            (CONTROLLER_PATH, controller_text),
            ("routes/web.php", route_text),
            ("routes/older.php", older_text),
        ],
    );
    for route_path in ["routes/web.php", "routes/older.php"] {
        assert_eq!(list_references(&read_result, route_path), [CONTROLLER_PATH]);
        assert!(list_calls(&read_result, route_path).is_empty());
    }
}

#[test]
fn records_a_call_in_a_file_with_a_syntax_error() {
    // name an argument `list`, which PHP accepts and the grammar does not
    let page_text = r"<?php
use App\Services\OrderService;

function page(OrderService $orders) {
    return $orders->total(list: 5);
}
";
    let unclosed_text = page_text.replace("list: 5);\n}", "5);");
    let read_result = read_files(
        "performance",
        &[
            (COMPOSER_PATH, COMPOSER_TEXT),
            (SERVICE_PATH, SERVICE_TEXT),
            ("app/page.php", page_text),
            ("app/unclosed.php", &unclosed_text),
        ],
    );
    assert!(read_result.unread_paths.is_empty());
    for page_path in ["app/page.php", "app/unclosed.php"] {
        assert_eq!(
            list_calls(&read_result, page_path),
            ["total app/Services/OrderService.php:5"]
        );
    }
}

#[test]
fn records_no_call_inside_one_file() {
    let page_text = "<?php\nnamespace App;\n\nclass Page {\n    public function show() { $this->draw(); helper(); return new self(); }\n    private function draw() {}\n}\nfunction helper() {}\n";
    let read_result = read_files(
        "performance",
        &[(COMPOSER_PATH, COMPOSER_TEXT), ("app/Page.php", page_text)],
    );
    assert!(list_calls(&read_result, "app/Page.php").is_empty());
    assert!(list_references(&read_result, "app/Page.php").is_empty());
}
