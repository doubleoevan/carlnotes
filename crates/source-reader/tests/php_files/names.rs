//! Checks that a PHP name resolves as PHP resolves it.

use crate::projects::{COMPOSER_PATH, COMPOSER_TEXT, SERVICE_PATH, SERVICE_TEXT, list_page_checks};
use crate::support::{list_calls, list_references, read_files};

/// Names a file with a helper function.
const MONEY_PATH: &str = "app/Support/money.php";

/// Holds a helper function of a namespace.
const MONEY_TEXT: &str = "<?php\nnamespace App\\Support;\n\nfunction money(int $cents): string { return ''; }\n";

#[test]
fn resolves_grouped_imports() {
    let invoice_path = "app/Services/Billing/InvoiceService.php";
    let invoice_text =
        "<?php\nnamespace App\\Services\\Billing;\n\nclass InvoiceService {\n    public function send(): void {}\n}\n";
    let page_path = "app/Pages/OrderPage.php";
    let page_text = r"<?php
namespace App\Pages;

use App\Services\{OrderService, Billing\InvoiceService as Invoices};
use function App\Support\money;

class OrderPage {
    public function show(OrderService $orders, Invoices $invoices): string {
        $invoices->send();
        return money($orders->total(1));
    }
}
";
    let read_result = read_files(
        "performance",
        &[
            (COMPOSER_PATH, COMPOSER_TEXT),
            (SERVICE_PATH, SERVICE_TEXT),
            (invoice_path, invoice_text),
            (MONEY_PATH, MONEY_TEXT),
            (page_path, page_text),
        ],
    );
    assert_eq!(
        list_references(&read_result, page_path),
        [invoice_path, SERVICE_PATH, MONEY_PATH]
    );
    assert_eq!(
        list_calls(&read_result, page_path),
        [
            "send app/Services/Billing/InvoiceService.php:9",
            "total app/Services/OrderService.php:10",
            "money app/Support/money.php:10",
        ]
    );
}

#[test]
fn leaves_a_class_of_the_same_name_from_another_namespace() {
    // call `Collection`, which means `App\Reports\Collection` here. no file declares it
    let report_path = "app/Reports/SalesReport.php";
    let report_text = "<?php\nnamespace App\\Reports;\n\nclass SalesReport {\n    public function build(): void { Collection::start(); }\n}\n";
    let other_path = "app/Support/Collection.php";
    let other_text =
        "<?php\nnamespace App\\Support;\n\nclass Collection {\n    public static function start(): void {}\n}\n";
    let read_result = read_files(
        "performance",
        &[
            (COMPOSER_PATH, COMPOSER_TEXT),
            (report_path, report_text),
            (other_path, other_text),
        ],
    );
    assert!(list_references(&read_result, report_path).is_empty());
    assert!(list_calls(&read_result, report_path).is_empty());
}

#[test]
fn falls_back_to_a_function_of_the_global_namespace() {
    let page_path = "app/Support/page.php";
    let page_text = "<?php\nnamespace App\\Support;\n\nfunction page(): string {\n    trim('a');\n    global_total();\n    return money(1);\n}\n";
    let helper_path = "app/helpers.php";
    let helper_text = "<?php\nfunction global_total(): int { return 1; }\n\nfunction money(): int { return 2; }\n";
    let read_result = read_files(
        "performance",
        &[
            (COMPOSER_PATH, COMPOSER_TEXT),
            (MONEY_PATH, MONEY_TEXT),
            (page_path, page_text),
            (helper_path, helper_text),
        ],
    );

    // expect no call of the global `money`, because the namespace declares one too
    assert_eq!(
        list_calls(&read_result, page_path),
        ["global_total app/helpers.php:6", "money app/Support/money.php:7"]
    );
}

#[test]
fn resolves_a_function_by_its_full_name() {
    // call a name that starts with a separator, which is a full name in any namespace
    let page_path = "app/Support/page.php";
    let page_text = "<?php\nnamespace App\\Support;\n\nfunction page(): string {\n    \\money();\n    return \\App\\Support\\money(1);\n}\n";
    let helper_path = "app/helpers.php";
    let helper_text = "<?php\nfunction money(): int { return 2; }\n";
    let read_result = read_files(
        "performance",
        &[
            (COMPOSER_PATH, COMPOSER_TEXT),
            (MONEY_PATH, MONEY_TEXT),
            (page_path, page_text),
            (helper_path, helper_text),
        ],
    );
    assert_eq!(
        list_calls(&read_result, page_path),
        ["money app/helpers.php:5", "money app/Support/money.php:6"]
    );
}

#[test]
fn resolves_each_namespace_block_by_its_own_imports() {
    let billing_path = "app/Billing/Invoice.php";
    let billing_text =
        "<?php\nnamespace App\\Billing;\n\nclass Invoice {\n    public static function open(): void {}\n}\n";
    let sales_path = "app/Sales/Invoice.php";
    let sales_text = "<?php\nnamespace App\\Sales;\n\nclass Invoice {\n    public static function open(): void {}\n}\n";
    let script_path = "scripts/open.php";
    let script_text = r"<?php
namespace Scripts\First {
    use App\Billing\Invoice;
    Invoice::open();
}
namespace Scripts\Second {
    use App\Sales\Invoice;
    Invoice::open();
}
namespace Scripts\Third {
    Invoice::open();
}
";
    let read_result = read_files(
        "performance",
        &[
            (COMPOSER_PATH, COMPOSER_TEXT),
            (billing_path, billing_text),
            (sales_path, sales_text),
            (script_path, script_text),
        ],
    );
    assert_eq!(
        list_calls(&read_result, script_path),
        ["open app/Billing/Invoice.php:4", "open app/Sales/Invoice.php:8"]
    );
}

#[test]
fn matches_names_in_any_letter_case() {
    let page_path = "app/page.php";
    let page_text = "<?php\nuse app\\services\\ORDERSERVICE;\n\n$orders = new OrderService();\n$orders->TOTAL(1);\n";
    let read_result = read_files(
        "performance",
        &[
            (COMPOSER_PATH, COMPOSER_TEXT),
            (SERVICE_PATH, SERVICE_TEXT),
            (page_path, page_text),
        ],
    );

    // expect the name that the declaration writes, because the map compares it with the symbol's name
    assert_eq!(
        list_calls(&read_result, page_path),
        [
            "OrderService app/Services/OrderService.php:4",
            "total app/Services/OrderService.php:5",
        ]
    );
}

#[test]
fn matches_the_methods_of_a_framework_in_any_letter_case() {
    let page_text = r"<?php
use App\Models\Order;

$orders = Order::limit(50)->get();
$orders->LOAD('customer');
foreach ($orders as $order) { echo $order->customer->name; }

$openOrders = Order::where('open', true);
$openOrders->TAKE(5);
return $openOrders->get();
";
    assert_eq!(list_page_checks(page_text), Vec::<String>::new());
}
