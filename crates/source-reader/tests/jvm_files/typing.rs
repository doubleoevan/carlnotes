//! Checks that a receiver takes its type from a declaration and that the element type passes only through the
//! calls that keep it.

use crate::entities::with_entities;
use crate::support::{list_calls, list_checks, read_files};

/// Names the Kotlin file that the tests read.
const REPORT_PATH: &str = "src/main/kotlin/com/acme/orders/Report.kt";

/// Reads a Kotlin function body beside the entities and lists the file's candidates. The body starts on line 4.
fn list_kotlin_checks(body_text: &str) -> Vec<String> {
    let source_text = format!(
        "package com.acme.orders\n\nfun report(orderRepository: OrderRepository, status: String, orders: List<Order>) {{\n{body_text}\n}}\n"
    );
    let read_result = read_files("performance", &with_entities(REPORT_PATH, &source_text));
    list_checks(&read_result, REPORT_PATH)
}

#[test]
fn types_an_untyped_local_from_a_repository_method() {
    let derived_checks = list_kotlin_checks(
        "    val found = orderRepository.findByStatus(status)\n    for (order in found) {\n        order.items.size\n    }",
    );
    assert_eq!(
        derived_checks,
        [
            "unboundedRead:4 Kotlin OrderRepository.findByStatus",
            "loopQuery:6 Kotlin Order.items"
        ]
    );

    // read every row through the operation that the library declares
    let every_row_checks = list_kotlin_checks(
        "    val found = orderRepository.findAll()\n    for (order in found) {\n        order.items.size\n    }",
    );
    assert_eq!(
        every_row_checks,
        [
            "unboundedRead:4 Kotlin OrderRepository.findAll",
            "loopQuery:6 Kotlin Order.items"
        ]
    );
}

#[test]
fn keeps_the_element_type_through_the_listed_calls() {
    let java_path = "src/main/java/com/acme/orders/Report.java";
    let java_text = r"package com.acme.orders;

import java.util.List;

public class Report {
    void report(List<Order> orders) {
        orders.stream().filter(o -> o.isOpen()).sorted().forEach(o -> o.getItems().size());
    }
}
";
    let read_result = read_files("performance", &with_entities(java_path, java_text));
    assert_eq!(
        list_checks(&read_result, java_path),
        ["loopQuery:7 Java Order.getItems"]
    );

    // keep the type through the Kotlin calls too
    let kotlin_checks = list_kotlin_checks(
        "    orders.asSequence().filter { it.open }.sortedBy { it.id }.take(5).forEach { it.items.size }",
    );
    assert_eq!(kotlin_checks, ["loopQuery:4 Kotlin Order.items"]);
}

#[test]
fn ends_the_element_type_at_a_call_that_changes_it() {
    // the first lambda reads a lazy relation of each order. the second `it` has no type
    let relation_read = ["loopQuery:4 Kotlin Order.customer"];
    assert_eq!(
        list_kotlin_checks("    orders.map { it.customer }.forEach { it.orders.size }"),
        relation_read
    );
    assert_eq!(
        list_kotlin_checks("    orders.map { it.customer }.forEach { it.items.size }"),
        relation_read
    );
    assert!(list_kotlin_checks("    orders.reversed().forEach { it.items.size }").is_empty());
}

#[test]
fn gives_a_receiver_with_no_declaration_no_type() {
    let java_path = "src/main/java/com/acme/orders/Report.java";
    let java_text = r#"package com.acme.orders;

import java.util.List;

public class Report {
    void report(List<Long> ids, Registry registry) {
        var orderRepository = registry.lookup("orders");
        for (Long id : ids) {
            orderRepository.findAll();
            orderRepository.findById(id);
        }
    }
}
"#;
    let read_result = read_files("performance", &with_entities(java_path, java_text));
    assert!(list_checks(&read_result, java_path).is_empty());
    assert!(list_calls(&read_result, java_path).is_empty());
}
