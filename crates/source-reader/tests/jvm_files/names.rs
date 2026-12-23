//! Checks that a bare name resolves in the compiler's order. The file comes first, then an explicit import, the file's
//! own package, a wildcard import, then the language defaults.

use crate::support::{list_checks, list_references, read_files};

/// Names the entity's file.
const ORDER_PATH: &str = "src/main/java/com/acme/orders/Order.java";

/// Holds an entity with a lazy relation. Its annotations come from a wildcard import.
const ORDER_TEXT: &str = r"package com.acme.orders;

import jakarta.persistence.*;
import java.util.List;

@Entity
public class Order {
    @OneToMany
    private List<Item> items;

    public List<Item> getItems() { return items; }
}
";

/// Names the file that reads the relation.
const REPORT_PATH: &str = "src/main/java/com/acme/orders/OrderReport.java";

/// Holds a class that reads the relation of each order on line 9.
const REPORT_TEXT: &str = r"package com.acme.orders;

import java.util.List;

public class OrderReport {
    public int count(List<Order> orders) {
        int total = 0;
        for (Order order : orders) {
            total += order.getItems().size();
        }
        return total;
    }
}
";

#[test]
fn reads_a_framework_type_behind_a_wildcard() {
    let read_result = read_files("performance", &[(ORDER_PATH, ORDER_TEXT), (REPORT_PATH, REPORT_TEXT)]);
    assert_eq!(
        list_checks(&read_result, REPORT_PATH),
        ["loopQuery:9 Java Order.getItems"]
    );
}

#[test]
fn prefers_a_declaration_of_the_package_to_a_wildcard() {
    let annotation_path = "src/main/java/com/acme/orders/Entity.java";
    let annotation_text = "package com.acme.orders;\n\npublic @interface Entity {}\n";
    let read_result = read_files(
        "performance",
        &[
            (ORDER_PATH, ORDER_TEXT),
            (REPORT_PATH, REPORT_TEXT),
            (annotation_path, annotation_text),
        ],
    );

    // the class is no entity, so its relation is no lazy relation
    assert!(list_checks(&read_result, REPORT_PATH).is_empty());
    assert!(list_references(&read_result, ORDER_PATH).contains(&annotation_path));
}

#[test]
fn leaves_a_name_that_two_wildcards_supply() {
    let order_text = ORDER_TEXT.replace(
        "import jakarta.persistence.*;",
        "import jakarta.persistence.*;\nimport javax.persistence.*;",
    );
    let read_result = read_files("performance", &[(ORDER_PATH, &order_text), (REPORT_PATH, REPORT_TEXT)]);
    assert!(list_checks(&read_result, REPORT_PATH).is_empty());
}

#[test]
fn counts_a_repeated_wildcard_once() {
    let wildcard_import = "import jakarta.persistence.*;";
    let order_text = ORDER_TEXT.replace(wildcard_import, &[wildcard_import; 3].join("\n"));
    let read_result = read_files("performance", &[(ORDER_PATH, &order_text), (REPORT_PATH, REPORT_TEXT)]);
    assert_eq!(
        list_checks(&read_result, REPORT_PATH),
        ["loopQuery:9 Java Order.getItems"]
    );
}

#[test]
fn leaves_a_name_of_too_many_parts() {
    for (part_count, expected_references) in [(60, &["Deep.kt"][..]), (70, &[])] {
        // declare a class in a package of that many parts and import it
        let package_name = vec!["a"; part_count].join(".");
        let deep_text = format!("package {package_name}\n\nclass Deep\n");
        let user_text = format!("import {package_name}.Deep\n\nval deep = Deep()\n");

        // expect the reference for the shorter name alone
        let read_result = read_files("performance", &[("Deep.kt", &deep_text), ("User.kt", &user_text)]);
        assert_eq!(list_references(&read_result, "User.kt"), expected_references);
    }
}

#[test]
fn references_only_the_used_file_of_a_wildcard_package() {
    let source_files = [
        (
            "src/main/java/com/acme/api/OrderApi.java",
            "package com.acme.api;\n\nimport com.acme.orders.*;\n\npublic class OrderApi {\n    private OrderService orderService;\n}\n",
        ),
        (
            "src/main/java/com/acme/orders/OrderService.java",
            "package com.acme.orders;\n\npublic class OrderService {}\n",
        ),
        (ORDER_PATH, ORDER_TEXT),
    ];
    let read_result = read_files("performance", &source_files);
    assert_eq!(
        list_references(&read_result, "src/main/java/com/acme/api/OrderApi.java"),
        ["src/main/java/com/acme/orders/OrderService.java"]
    );
}

#[test]
fn reads_a_name_of_the_language_defaults() {
    let source_files = [
        (
            "src/main/kotlin/com/acme/Waiter.kt",
            "package com.acme\n\nsuspend fun waitForOrder() {\n    Thread.sleep(5)\n}\n",
        ),
        (
            "src/main/java/com/acme/Poller.java",
            "package com.acme;\n\nimport reactor.core.publisher.Mono;\n\npublic class Poller {\n    public Mono<String> poll() {\n        Thread.sleep(5);\n        return Mono.empty();\n    }\n}\n",
        ),
    ];
    let read_result = read_files("performance", &source_files);
    assert_eq!(
        list_checks(&read_result, "src/main/kotlin/com/acme/Waiter.kt"),
        ["blockingRequest:4 Kotlin Thread.sleep"]
    );
    assert_eq!(
        list_checks(&read_result, "src/main/java/com/acme/Poller.java"),
        ["blockingRequest:7 Java Thread.sleep"]
    );
}
