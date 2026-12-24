//! Checks that Java and Kotlin imports resolve from the selected paths, the declared packages and the builds.

use crate::support::{find_reading, list_calls, list_references, list_unresolved, read_files, read_selected};

/// Names a Java service.
const SERVICE_PATH: &str = "src/main/java/com/acme/orders/OrderService.java";

/// Holds a Java service with one method.
const SERVICE_TEXT: &str =
    "package com.acme.orders;\n\npublic class OrderService {\n    public long total() { return 1; }\n}\n";

/// Names a Java class of another package that imports the service.
const API_PATH: &str = "src/main/java/com/acme/api/OrderApi.java";

/// Holds a class that imports the service and calls it on line 9.
const API_TEXT: &str = r"package com.acme.api;

import com.acme.orders.OrderService;

public class OrderApi {
    private final OrderService orderService = new OrderService();

    public long read() {
        return orderService.total();
    }
}
";

#[test]
fn resolves_a_class_import_by_its_path() {
    let read_result = read_files("performance", &[(API_PATH, API_TEXT), (SERVICE_PATH, SERVICE_TEXT)]);
    assert_eq!(list_references(&read_result, API_PATH), [SERVICE_PATH]);
    assert_eq!(
        list_calls(&read_result, API_PATH),
        [
            format!("OrderService {SERVICE_PATH}:6"),
            format!("total {SERVICE_PATH}:9")
        ]
    );

    // read the importing file in a batch that does not hold the service
    let split_result = read_selected("performance", &[(API_PATH, API_TEXT)], &[API_PATH, SERVICE_PATH]);
    assert_eq!(list_references(&split_result, API_PATH), [SERVICE_PATH]);
    assert!(list_unresolved(&split_result, API_PATH).is_empty());
}

#[test]
fn resolves_a_kotlin_declaration_in_a_file_of_another_name() {
    let extensions_path = "src/main/kotlin/orders/Extensions.kt";
    let source_files = [
        (
            extensions_path,
            "package com.acme.orders\n\nfun total(prices: List<Long>): Long = prices.sum()\n",
        ),
        (
            "src/main/kotlin/api/Api.kt",
            "package com.acme.api\n\nimport com.acme.orders.total\n\nfun read(): Long {\n    return total(listOf(1L))\n}\n",
        ),
    ];
    let read_result = read_files("performance", &source_files);
    assert_eq!(
        list_references(&read_result, "src/main/kotlin/api/Api.kt"),
        [extensions_path]
    );
    assert_eq!(
        list_calls(&read_result, "src/main/kotlin/api/Api.kt"),
        [format!("total {extensions_path}:6")]
    );
}

#[test]
fn resolves_a_nested_class_and_a_static_import() {
    let source_files = [
        (
            "src/main/java/com/acme/api/StatusApi.java",
            "package com.acme.api;\n\nimport com.acme.orders.Order.Status;\nimport static com.acme.util.Money.parse;\n\npublic class StatusApi {\n    Status status;\n\n    long read() { return parse(\"1\"); }\n}\n",
        ),
        (
            "src/main/java/com/acme/orders/Order.java",
            "package com.acme.orders;\n\npublic class Order {\n    public enum Status { OPEN, CLOSED }\n}\n",
        ),
        (
            "src/main/java/com/acme/util/Money.java",
            "package com.acme.util;\n\npublic class Money {\n    public static long parse(String text) { return 1; }\n}\n",
        ),
    ];
    let read_result = read_files("performance", &source_files);
    let api_path = "src/main/java/com/acme/api/StatusApi.java";
    assert_eq!(
        list_references(&read_result, api_path),
        [
            "src/main/java/com/acme/orders/Order.java",
            "src/main/java/com/acme/util/Money.java"
        ]
    );
    assert_eq!(
        list_calls(&read_result, api_path),
        ["parse src/main/java/com/acme/util/Money.java:9"]
    );
    assert!(list_unresolved(&read_result, api_path).is_empty());
}

#[test]
fn prefers_a_static_import_of_one_member_to_a_static_wildcard() {
    let to_helper_text = |class_name: &str| {
        format!(
            "package com.acme.util;\n\npublic class {class_name} {{\n    public static long parse(String text) {{ return 1; }}\n}}\n"
        )
    };
    let source_files = [
        (
            "src/main/java/com/acme/api/PriceApi.java",
            "package com.acme.api;\n\nimport static com.acme.util.Dates.*;\nimport static com.acme.util.Money.parse;\n\npublic class PriceApi {\n    long read() { return parse(\"1\"); }\n}\n",
        ),
        ("src/main/java/com/acme/util/Dates.java", &to_helper_text("Dates")),
        ("src/main/java/com/acme/util/Money.java", &to_helper_text("Money")),
    ];
    let read_result = read_files("performance", &source_files);
    assert_eq!(
        list_calls(&read_result, "src/main/java/com/acme/api/PriceApi.java"),
        ["parse src/main/java/com/acme/util/Money.java:7"]
    );
}

#[test]
fn resolves_kotlin_top_level_functions_from_java() {
    let source_files = [
        (
            "src/main/java/com/acme/orders/OrderApi.java",
            "package com.acme.orders;\n\npublic class OrderApi {\n    Object read(Object order) {\n        Clocks.now();\n        return OrderMappersKt.toDto(order);\n    }\n}\n",
        ),
        (
            "src/main/kotlin/com/acme/orders/OrderMappers.kt",
            "package com.acme.orders\n\nfun toDto(order: Any): Any = order\n",
        ),
        (
            "src/main/kotlin/com/acme/orders/Clock.kt",
            "@file:JvmName(\"Clocks\")\n\npackage com.acme.orders\n\nfun now(): Long = 1\n",
        ),
    ];
    let read_result = read_files("performance", &source_files);
    let api_path = "src/main/java/com/acme/orders/OrderApi.java";
    assert_eq!(
        list_references(&read_result, api_path),
        [
            "src/main/kotlin/com/acme/orders/Clock.kt",
            "src/main/kotlin/com/acme/orders/OrderMappers.kt"
        ]
    );
    assert_eq!(
        list_calls(&read_result, api_path),
        [
            "now src/main/kotlin/com/acme/orders/Clock.kt:5",
            "toDto src/main/kotlin/com/acme/orders/OrderMappers.kt:6"
        ]
    );
}

#[test]
fn records_a_generated_or_missing_type_as_unresolved() {
    let api_text = API_TEXT.replace(
        "import com.acme.orders.OrderService;",
        "import com.acme.orders.OrderService;\nimport com.acme.orders.OrderMapperImpl;",
    );
    let other_path = "src/main/java/com/acme/orders/Order.java";
    let other_text = "package com.acme.orders;\n\npublic class Order {}\n";
    let read_result = read_files(
        "performance",
        &[
            (API_PATH, &api_text),
            (SERVICE_PATH, SERVICE_TEXT),
            (other_path, other_text),
        ],
    );
    assert_eq!(
        list_unresolved(&read_result, API_PATH),
        ["com.acme.orders.OrderMapperImpl (generated or missing type)"]
    );
    assert_eq!(list_references(&read_result, API_PATH), [SERVICE_PATH]);
}

#[test]
fn records_a_package_outside_the_selection_as_a_package_use() {
    let controller_path = "src/main/java/com/acme/api/OrderController.java";
    let controller_text = "package com.acme.api;\n\nimport org.springframework.web.bind.annotation.GetMapping;\n\npublic class OrderController {\n    @GetMapping(\"/orders\")\n    public String list() { return \"\"; }\n}\n";
    let read_result = read_files("performance", &[(controller_path, controller_text)]);

    // list the packages that the file uses
    let resolved_packages = &find_reading(&read_result, controller_path)
        .source_file
        .resolved_packages;
    let package_names: Vec<&str> = resolved_packages.iter().map(|package_name| &**package_name).collect();
    assert_eq!(package_names, ["org.springframework.web.bind.annotation.GetMapping"]);
    assert!(list_unresolved(&read_result, controller_path).is_empty());
}
