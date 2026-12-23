//! Checks the fixed rules of a read that holds only a part of the selection.

use crate::support::{list_checks, list_references, read_files, read_selected};

#[test]
fn references_the_kotlin_files_of_its_folder_outside_the_batch() {
    let routes_path = "src/main/kotlin/com/acme/routes/Routes.kt";
    let routes_text =
        "package com.acme.routes\n\nfun route(stops: List<String>): String {\n    return planRoute(stops)\n}\n";
    let planner_path = "src/main/kotlin/com/acme/routes/Planner.kt";
    let other_folder_path = "src/main/kotlin/com/acme/stops/Stops.kt";
    let selected_paths = [routes_path, planner_path, other_folder_path];

    // read the caller in a batch that holds neither other file
    let read_result = read_selected("performance", &[(routes_path, routes_text)], &selected_paths);
    assert_eq!(list_references(&read_result, routes_path), [planner_path]);
}

#[test]
fn resolves_a_class_of_its_package_by_path_outside_the_batch() {
    let controller_path = "src/main/java/com/acme/orders/OrderController.java";
    let controller_text =
        "package com.acme.orders;\n\npublic class OrderController {\n    private final OrderService orderService;\n}\n";
    let service_path = "src/main/java/com/acme/orders/OrderService.java";
    let read_result = read_selected(
        "performance",
        &[(controller_path, controller_text)],
        &[controller_path, service_path],
    );
    assert_eq!(list_references(&read_result, controller_path), [service_path]);
}

#[test]
fn yields_fewer_candidates_and_never_other_candidates() {
    let service_path = "src/main/java/com/acme/orders/OrderService.java";
    let service_text = r"package com.acme.orders;

import java.util.List;

public class OrderService {
    private final OrderRepository orderRepository;

    void run(List<Long> ids) throws Exception {
        for (Long id : ids) {
            orderRepository.findAll();
            Thread.sleep(5);
        }
    }

    reactor.core.publisher.Mono<String> poll() throws Exception {
        Thread.sleep(5);
        return null;
    }
}
";
    let repository_path = "src/main/java/com/acme/orders/OrderRepository.java";
    let repository_text = "package com.acme.orders;\n\nimport org.springframework.data.jpa.repository.JpaRepository;\n\npublic interface OrderRepository extends JpaRepository<Order, Long> {}\n";
    let source_files = [(service_path, service_text), (repository_path, repository_text)];

    // read the snapshot whole, then with the two files in separate batches
    let whole_result = read_files("performance", &source_files);
    let split_result = read_selected("performance", &source_files[..1], &[service_path, repository_path]);
    let whole_checks = list_checks(&whole_result, service_path);
    let split_checks = list_checks(&split_result, service_path);
    assert_eq!(
        whole_checks,
        [
            "loopQuery:10 Java OrderRepository.findAll",
            "unboundedRead:10 Java OrderRepository.findAll",
            "blockingRequest:16 Java Thread.sleep"
        ]
    );
    assert_eq!(split_checks, ["blockingRequest:16 Java Thread.sleep"]);
    assert_eq!(list_references(&split_result, service_path), [repository_path]);
}
