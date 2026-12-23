//! Checks the Java and Kotlin candidates for a query or a lazy relation read once for each element, and for a read with
//! no bound.

use crate::entities::{ORDER_PATH, ORDER_TEXT, with_entities};
use crate::support::{list_checks, read_files};

/// Names the Java file that the tests read.
const SERVICE_PATH: &str = "src/main/java/com/acme/orders/OrderService.java";

/// Reads a Java method body beside the entities and lists the file's candidates. The body starts on line 13.
fn list_java_checks(body_text: &str) -> Vec<String> {
    let source_text = format!(
        "package com.acme.orders;\n\nimport java.util.List;\nimport org.springframework.data.domain.PageRequest;\n\
         import org.springframework.data.domain.Pageable;\nimport org.springframework.data.domain.Sort;\n\
         import org.springframework.data.jpa.domain.Specification;\n\npublic class OrderService {{\n    \
         private final OrderRepository orderRepository;\n\n    void run(List<Long> ids, List<Order> orders, \
         Pageable pageable, Sort sort, Specification<Order> specification, \
         org.springframework.data.domain.Limit limit) {{\n{body_text}\n    }}\n}}\n"
    );
    let read_result = read_files("performance", &with_entities(SERVICE_PATH, &source_text));
    list_checks(&read_result, SERVICE_PATH)
}

/// Lists the candidates of a loop that reads `order.getItems()` on line 8, for an entity whose text is changed.
fn list_relation_checks(old_text: &str, new_text: &str) -> Vec<String> {
    // change the entity's text and check that the old text was there
    let order_text = ORDER_TEXT.replace(old_text, new_text);
    assert_ne!(order_text, ORDER_TEXT);

    // read the loop beside the changed entity in place of the entity that the tests share
    let service_text = "package com.acme.orders;\n\nimport java.util.List;\n\npublic class OrderService {\n    void run(List<Order> orders) {\n        for (Order order : orders) {\n            order.getItems().size();\n        }\n    }\n}\n";
    let mut source_files = with_entities(SERVICE_PATH, service_text);
    source_files.retain(|(path, _)| *path != ORDER_PATH);
    source_files.push((ORDER_PATH, &order_text));
    list_checks(&read_files("performance", &source_files), SERVICE_PATH)
}

#[test]
fn finds_a_repository_call_for_each_element() {
    assert_eq!(
        list_java_checks("        for (Long id : ids) {\n            orderRepository.findById(id);\n        }"),
        ["loopQuery:14 Java OrderRepository.findById"]
    );
    assert_eq!(
        list_java_checks("        ids.forEach(id -> orderRepository.findById(id));"),
        ["loopQuery:13 Java OrderRepository.findById"]
    );

    // a batch finder and a call before the loop read once
    assert!(list_java_checks("        orderRepository.findAllById(ids);\n        for (Long id : ids) {\n            id.toString();\n        }").is_empty());
    assert!(
        list_java_checks("        for (Long id : ids) {\n            orderRepository.saveAll(orders);\n        }")
            .is_empty()
    );
}

#[test]
fn finds_a_lazy_relation_on_a_lombok_entity() {
    assert_eq!(
        list_java_checks("        for (Order order : orders) {\n            order.getItems().size();\n        }"),
        ["loopQuery:14 Java Order.getItems"]
    );
    assert_eq!(
        list_relation_checks(
            "@OneToMany(mappedBy = \"order\")",
            "@jakarta.persistence.ElementCollection"
        ),
        ["loopQuery:8 Java Order.getItems"]
    );

    // an eager relation loads with its owner
    assert!(
        list_relation_checks(
            "@OneToMany(mappedBy = \"order\")",
            "@OneToMany(mappedBy = \"order\", fetch = FetchType.EAGER)"
        )
        .is_empty()
    );
}

#[test]
fn finds_a_lazy_relation_on_a_kotlin_property() {
    let service_path = "src/main/kotlin/com/acme/parcels/ParcelService.kt";
    let service_text = "package com.acme.parcels\n\nfun count(parcels: List<Parcel>): Int {\n    return parcels.sumOf { it.stops.size + it.labels.size + it.notes.size }\n}\n";
    let parcel_path = "src/main/kotlin/com/acme/parcels/Parcel.kt";
    let parcel_text = r"package com.acme.parcels

import jakarta.persistence.ElementCollection
import jakarta.persistence.Entity
import jakarta.persistence.OneToMany

@Entity
class Parcel(
    @field:OneToMany val stops: List<Stop>,
    @get:OneToMany val labels: List<Label>,
) {
    @ElementCollection
    var notes: List<String> = emptyList()
}
";
    let read_result = read_files(
        "performance",
        &[(service_path, service_text), (parcel_path, parcel_text)],
    );
    assert_eq!(
        list_checks(&read_result, service_path),
        [
            "loopQuery:4 Kotlin Parcel.stops",
            "loopQuery:4 Kotlin Parcel.labels",
            "loopQuery:4 Kotlin Parcel.notes"
        ]
    );
}

#[test]
fn clears_a_relation_that_the_query_already_fetched() {
    for finder_call in ["findByCustomerId(1L)", "findOpenWithItems()"] {
        let body_text = format!(
            "        for (Order order : orderRepository.{finder_call}) {{\n            order.getItems().size();\n        }}"
        );
        let found_checks = list_java_checks(&body_text);
        assert!(
            !found_checks.iter().any(|check| check.starts_with("loopQuery")),
            "{finder_call} {found_checks:?}"
        );
    }
    assert!(
        list_relation_checks(
            "@OneToMany(mappedBy = \"order\")",
            "@OneToMany(mappedBy = \"order\")\n    @org.hibernate.annotations.BatchSize(size = 50)"
        )
        .is_empty()
    );

    // reading the id of a lazy relation loads nothing, and reading another member does
    assert!(
        list_java_checks("        for (Order order : orders) {\n            order.getCustomer().getId();\n        }")
            .is_empty()
    );
    assert_eq!(
        list_java_checks("        for (Order order : orders) {\n            order.getCustomer().getName();\n        }"),
        ["loopQuery:14 Java Order.getCustomer"]
    );
}

#[test]
fn finds_a_read_with_no_bound() {
    for (finder_call, operation_text) in [
        ("findAll()", "findAll"),
        ("findAll(sort)", "findAll"),
        ("findAll(specification)", "findAll"),
        ("findByStatus(\"open\")", "findByStatus"),
    ] {
        assert_eq!(
            list_java_checks(&format!("        orderRepository.{finder_call};")),
            [format!("unboundedRead:13 Java OrderRepository.{operation_text}")],
            "{finder_call}"
        );
    }
    for bounded_call in [
        "findTop10ByStatus(\"open\")",
        "findFirstByStatus(\"open\")",
        "findAll(pageable)",
        "findAll(PageRequest.of(0, 50))",
        "findByStatus(\"open\", pageable)",
        "findByNumberStartingWith(\"A\", limit)",
        "findByNumber(\"A1\")",
        "findById(1L)",
        "findAllById(ids)",
        "count()",
    ] {
        let found_checks = list_java_checks(&format!("        orderRepository.{bounded_call};"));
        assert!(found_checks.is_empty(), "{bounded_call} {found_checks:?}");
    }
}

#[test]
fn finds_a_streamed_read_only_if_the_code_collects_it() {
    let repository_path = "src/main/kotlin/com/acme/parcels/ParcelRepository.kt";
    let repository_text = "package com.acme.parcels\n\nimport org.springframework.data.repository.reactive.ReactiveCrudRepository\n\ninterface ParcelRepository : ReactiveCrudRepository<Parcel, Long>\n";
    let parcel_path = "src/main/kotlin/com/acme/parcels/Parcel.kt";
    let service_path = "src/main/kotlin/com/acme/parcels/ParcelService.kt";

    // read a function body of the service beside a reactive repository. the body starts on line 5
    let list_service_checks = |body_text: &str| {
        let service_text = format!(
            "package com.acme.parcels\n\nclass ParcelService(private val parcelRepository: ParcelRepository) {{\n    fun read(): Any {{\n{body_text}\n    }}\n}}\n"
        );
        let source_files = [
            (repository_path, repository_text),
            (parcel_path, "package com.acme.parcels\n\nclass Parcel(val id: Long)\n"),
            (service_path, service_text.as_str()),
        ];
        list_checks(&read_files("performance", &source_files), service_path)
    };

    // a stream that the code passes on reads row by row
    assert!(list_service_checks("        return parcelRepository.findAll()").is_empty());
    assert!(list_service_checks("        return parcelRepository.findAll().take(5)").is_empty());
    assert_eq!(
        list_service_checks("        return parcelRepository.findAll().collectList()"),
        ["unboundedRead:5 Kotlin ParcelRepository.findAll"]
    );
    assert_eq!(
        list_service_checks("        val parcels = parcelRepository.findAll()\n        return parcels.collectList()"),
        ["unboundedRead:5 Kotlin ParcelRepository.findAll"]
    );
}
