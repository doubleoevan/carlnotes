//! Checks that a facade and a class alias stand for the class behind them.

use crate::projects::{COMPOSER_PATH, COMPOSER_TEXT, PAGE_PATH, SERVICE_PATH, SERVICE_TEXT};
use crate::support::{list_calls, list_references, list_unresolved, read_files};

/// Names the class behind the facade.
const TOTALS_PATH: &str = "app/Services/OrderTotals.php";

/// Holds the class behind the facade.
const TOTALS_TEXT: &str = "<?php\nnamespace App\\Services;\n\nclass OrderTotals {\n    public function forOrder($order): int { return 1; }\n}\n";

/// Names the facade.
const FACADE_PATH: &str = "app/Facades/Totals.php";

/// Holds two calls through the facade. The class behind it declares only the first one.
const PAGE_TEXT: &str =
    "<?php\nuse App\\Facades\\Totals;\n\nTotals::forOrder($order);\nTotals::shouldReceive('forOrder');\n";

/// Returns a facade whose accessor returns a value.
fn to_facade_text(accessor_value: &str) -> String {
    format!(
        "<?php\nnamespace App\\Facades;\n\nuse Illuminate\\Support\\Facades\\Facade;\n\nclass Totals extends Facade {{\n    protected static function getFacadeAccessor(): string {{ return {accessor_value}; }}\n}}\n"
    )
}

/// Returns a provider that binds the text `totals` to a class.
fn to_provider_text(bound_class: &str) -> String {
    format!(
        "<?php\nnamespace App\\Providers;\n\nuse App\\Services\\{{OrderService, OrderTotals}};\n\nclass TotalsProvider extends \\Illuminate\\Support\\ServiceProvider {{\n    public function register() {{\n        $this->app->singleton('totals', {bound_class});\n    }}\n}}\n"
    )
}

#[test]
fn records_a_call_through_a_facade_with_the_facades_path() {
    let facade_text = to_facade_text("\\App\\Services\\OrderTotals::class");
    let read_result = read_files(
        "performance",
        &[
            (COMPOSER_PATH, COMPOSER_TEXT),
            (TOTALS_PATH, TOTALS_TEXT),
            (FACADE_PATH, &facade_text),
            (PAGE_PATH, PAGE_TEXT),
        ],
    );
    assert_eq!(
        list_calls(&read_result, PAGE_PATH),
        ["forOrder app/Facades/Totals.php:4"]
    );
    assert_eq!(list_references(&read_result, PAGE_PATH), [FACADE_PATH]);
    assert_eq!(list_references(&read_result, FACADE_PATH), [TOTALS_PATH]);
}

#[test]
fn finds_the_class_that_a_provider_binds_to_the_accessor() {
    let facade_text = to_facade_text("'totals'");
    let provider_path = "app/Providers/TotalsProvider.php";
    for (bound_class, is_class_found) in [
        ("OrderTotals::class", true),
        ("fn ($app) => new OrderTotals($app)", true),
        ("OrderService::class", false),
    ] {
        // bind the same text to the class behind the facade in another provider, with a method in another letter case
        let first_provider = to_provider_text(bound_class);
        let second_provider = to_provider_text("OrderTotals::class")
            .replace("TotalsProvider", "OtherProvider")
            .replace("singleton", "Singleton");
        let read_result = read_files(
            "performance",
            &[
                (COMPOSER_PATH, COMPOSER_TEXT),
                (SERVICE_PATH, SERVICE_TEXT),
                (TOTALS_PATH, TOTALS_TEXT),
                (FACADE_PATH, &facade_text),
                (PAGE_PATH, PAGE_TEXT),
                (provider_path, &first_provider),
                ("app/Providers/OtherProvider.php", &second_provider),
            ],
        );
        let facade_references = list_references(&read_result, FACADE_PATH);
        assert_eq!(
            facade_references.contains(&TOTALS_PATH),
            is_class_found,
            "{bound_class}"
        );
        assert_eq!(list_calls(&read_result, PAGE_PATH).len(), usize::from(is_class_found));
    }
}

#[test]
fn records_a_call_through_a_class_alias_with_the_path_of_the_alias_file() {
    let bootstrap_text = "<?php\nclass_alias(App\\Services\\OrderService::class, 'Orders');\n";
    let configured_text = "<?php\nuse Illuminate\\Support\\Facades\\Facade;\n\nreturn [\n    'name' => 'Shop',\n    'aliases' => Facade::defaultAliases()->merge([\n        'Orders' => App\\Services\\OrderService::class,\n    ])->toArray(),\n];\n";
    let merged_text = configured_text.replace("->toArray()", "->merge(['Other' => App\\Other::class])->toArray()");
    let plain_text = "<?php\nreturn ['aliases' => ['Orders' => App\\Services\\OrderService::class]];\n";
    for (alias_path, alias_text) in [
        ("bootstrap/aliases.php", bootstrap_text),
        ("config/app.php", configured_text),
        ("config/app.php", &merged_text),
        ("config/app.php", plain_text),
    ] {
        let read_result = read_files(
            "performance",
            &[
                (COMPOSER_PATH, COMPOSER_TEXT),
                (SERVICE_PATH, SERVICE_TEXT),
                (alias_path, alias_text),
                (PAGE_PATH, "<?php\nOrders::total(1);\n"),
            ],
        );
        assert_eq!(
            list_calls(&read_result, PAGE_PATH),
            [format!("OrderService {alias_path}:2")]
        );
        assert_eq!(list_references(&read_result, PAGE_PATH), [SERVICE_PATH, alias_path]);
        assert_eq!(list_references(&read_result, alias_path), [SERVICE_PATH]);
    }
}

#[test]
fn resolves_a_real_time_facade_to_the_class_itself() {
    let page_text = "<?php\nuse Facades\\App\\Services\\OrderTotals;\n\nOrderTotals::forOrder($order);\n";
    let read_result = read_files(
        "performance",
        &[
            (COMPOSER_PATH, COMPOSER_TEXT),
            (TOTALS_PATH, TOTALS_TEXT),
            (PAGE_PATH, page_text),
        ],
    );
    assert_eq!(
        list_calls(&read_result, PAGE_PATH),
        ["forOrder app/Services/OrderTotals.php:4"]
    );
    assert_eq!(list_references(&read_result, PAGE_PATH), [TOTALS_PATH]);
    assert!(list_unresolved(&read_result, PAGE_PATH).is_empty());
}

#[test]
fn leaves_a_facade_of_the_framework_out_of_the_calls() {
    let page_text =
        "<?php\nuse Illuminate\\Support\\Facades\\Cache;\n\nCache::get('totals');\n\\DB::select('select 1');\n";
    let read_result = read_files("performance", &[(COMPOSER_PATH, COMPOSER_TEXT), (PAGE_PATH, page_text)]);
    assert!(list_calls(&read_result, PAGE_PATH).is_empty());
    assert!(list_references(&read_result, PAGE_PATH).is_empty());
    assert!(list_unresolved(&read_result, PAGE_PATH).is_empty());
}

#[test]
fn prefers_a_selected_class_over_the_short_name_of_a_framework_facade() {
    let page_text = "<?php\nDB::select('orders');\n";
    let database_text = "<?php\nclass DB {\n    public static function select($table) {}\n}\n";
    let read_result = read_files("performance", &[("page.php", page_text), ("lib/DB.php", database_text)]);
    assert_eq!(list_calls(&read_result, "page.php"), ["select lib/DB.php:2"]);
}
