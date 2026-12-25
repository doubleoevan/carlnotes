//! Checks the edges that need no import, the edges through Kotlin extensions and aliases, and the calls that the map
//! records.

use crate::support::{list_calls, list_references, read_files};

/// Names a Java service.
const SERVICE_PATH: &str = "src/main/java/com/acme/orders/OrderService.java";

/// Names the service's supertype.
const BASE_PATH: &str = "src/main/java/com/acme/orders/BaseService.java";

/// Names a Kotlin file that declares a top-level function.
const PLANNER_PATH: &str = "src/main/kotlin/com/acme/routes/Planner.kt";

/// Holds a top-level function.
const PLANNER_TEXT: &str = "package com.acme.routes\n\nfun planRoute(stops: List<String>): String = stops.first()\n";

#[test]
fn references_a_class_of_the_same_package() {
    let controller_path = "src/main/java/com/acme/orders/OrderController.java";
    let source_files = [
        (
            controller_path,
            "package com.acme.orders;\n\npublic class OrderController {\n    private final OrderService orderService;\n\n    long read() {\n        return orderService.total();\n    }\n}\n",
        ),
        (
            SERVICE_PATH,
            "package com.acme.orders;\n\npublic class OrderService {\n    public long total() { return 1; }\n}\n",
        ),
    ];
    let read_result = read_files("performance", &source_files);
    assert_eq!(list_references(&read_result, controller_path), [SERVICE_PATH]);
    assert_eq!(
        list_calls(&read_result, controller_path),
        [format!("total {SERVICE_PATH}:7")]
    );
    assert!(list_references(&read_result, SERVICE_PATH).is_empty());
}

#[test]
fn takes_the_first_type_that_a_file_gives_one_name() {
    let controller_path = "src/main/java/com/acme/orders/OrderController.java";
    let controller_text = "package com.acme.orders;\n\npublic class OrderController {\n    private final OrderService orderService;\n\n    long read() {\n        return orderService.total();\n    }\n}\n";
    let service_type = "\npublic class OrderService {\n    public long total() { return 1; }\n}\n";
    let service_text = format!("package com.acme.orders;\n{service_type}{service_type}");
    let read_result = read_files(
        "performance",
        &[(controller_path, controller_text), (SERVICE_PATH, &service_text)],
    );
    assert_eq!(
        list_calls(&read_result, controller_path),
        [format!("total {SERVICE_PATH}:7")]
    );
}

#[test]
fn references_a_kotlin_top_level_function_of_the_same_package() {
    let routes_path = "src/main/kotlin/com/acme/routes/Routes.kt";
    let routes_text =
        "package com.acme.routes\n\nfun route(stops: List<String>): String {\n    return planRoute(stops)\n}\n";
    let read_result = read_files(
        "performance",
        &[(routes_path, routes_text), (PLANNER_PATH, PLANNER_TEXT)],
    );
    assert_eq!(list_references(&read_result, routes_path), [PLANNER_PATH]);
    assert_eq!(
        list_calls(&read_result, routes_path),
        [format!("planRoute {PLANNER_PATH}:4")]
    );
}

#[test]
fn takes_the_kotlin_function_with_the_number_of_arguments() {
    let api_path = "src/main/kotlin/com/acme/orders/Api.kt";
    let source_files = [
        (
            api_path,
            "package com.acme.orders\n\nfun read(order: Order) {\n    load().open()\n    load(1).close()\n    order.take().open()\n    order.take(1).close()\n}\n",
        ),
        (
            "src/main/kotlin/com/acme/orders/Loaders.kt",
            "package com.acme.orders\n\nfun load(): Order = Order()\n\nfun load(id: Int): Card = Card()\n\nfun Order.take(): Order = this\n\nfun Order.take(id: Int): Card = Card()\n",
        ),
        (
            "src/main/kotlin/com/acme/orders/Order.kt",
            "package com.acme.orders\n\nclass Order {\n    fun open() {}\n}\n",
        ),
        (
            "src/main/kotlin/com/acme/orders/Card.kt",
            "package com.acme.orders\n\nclass Card {\n    fun close() {}\n}\n",
        ),
    ];
    let read_result = read_files("performance", &source_files);
    assert_eq!(
        list_calls(&read_result, api_path),
        [
            "load src/main/kotlin/com/acme/orders/Loaders.kt:4",
            "open src/main/kotlin/com/acme/orders/Order.kt:4",
            "load src/main/kotlin/com/acme/orders/Loaders.kt:5",
            "close src/main/kotlin/com/acme/orders/Card.kt:5",
            "take src/main/kotlin/com/acme/orders/Loaders.kt:6",
            "open src/main/kotlin/com/acme/orders/Order.kt:6",
            "take src/main/kotlin/com/acme/orders/Loaders.kt:7",
            "close src/main/kotlin/com/acme/orders/Card.kt:7",
        ]
    );
}

#[test]
fn leaves_a_shadowed_name_inside_its_file() {
    let routes_path = "src/main/kotlin/com/acme/routes/Routes.kt";
    let routes_text = "package com.acme.routes\n\nfun route(stops: List<String>): String {\n    fun planRoute(stops: List<String>): String = stops.last()\n    return planRoute(stops)\n}\n";
    let read_result = read_files(
        "performance",
        &[(routes_path, routes_text), (PLANNER_PATH, PLANNER_TEXT)],
    );
    assert!(list_references(&read_result, routes_path).is_empty());
    assert!(list_calls(&read_result, routes_path).is_empty());
}

#[test]
fn resolves_a_kotlin_extension_call_to_its_one_file() {
    let api_path = "src/main/kotlin/com/acme/orders/Api.kt";
    let order_path = "src/main/kotlin/com/acme/orders/Order.kt";
    let mappers_path = "src/main/kotlin/com/acme/orders/Mappers.kt";
    let mut source_files = vec![
        (
            api_path,
            "package com.acme.orders\n\nfun read(order: Order): String {\n    return order.toDto()\n}\n",
        ),
        (order_path, "package com.acme.orders\n\nclass Order(val id: Long)\n"),
        (
            mappers_path,
            "package com.acme.orders\n\nfun Order.toDto(): String = id.toString()\n\nfun Long.toDto(): String = toString()\n",
        ),
    ];
    let read_result = read_files("performance", &source_files);
    assert_eq!(list_references(&read_result, api_path), [mappers_path, order_path]);
    assert_eq!(list_calls(&read_result, api_path), [format!("toDto {mappers_path}:4")]);

    // declare an extension of the same name in a second file of the package
    let other_path = "src/main/kotlin/com/acme/orders/OtherMappers.kt";
    source_files.push((
        other_path,
        "package com.acme.orders\n\nfun String.toDto(): String = this\n",
    ));
    let read_result = read_files("performance", &source_files);
    assert_eq!(
        list_references(&read_result, api_path),
        [mappers_path, order_path, other_path]
    );
    assert!(list_calls(&read_result, api_path).is_empty());
}

#[test]
fn records_a_call_under_the_supertype_that_declares_it() {
    let caller_path = "src/main/java/com/acme/orders/OrderJob.java";
    let source_files = [
        (
            caller_path,
            "package com.acme.orders;\n\npublic class OrderJob {\n    void run(OrderService orderService) {\n        orderService.logChange();\n    }\n}\n",
        ),
        (
            SERVICE_PATH,
            "package com.acme.orders;\n\npublic class OrderService extends BaseService {}\n",
        ),
        (
            BASE_PATH,
            "package com.acme.orders;\n\npublic class BaseService {\n    public void logChange() {}\n}\n",
        ),
    ];
    let read_result = read_files("performance", &source_files);
    assert_eq!(
        list_calls(&read_result, caller_path),
        [format!("logChange {BASE_PATH}:5")]
    );
    assert_eq!(list_references(&read_result, caller_path), [BASE_PATH, SERVICE_PATH]);
}

#[test]
fn records_no_call_that_no_selected_file_declares() {
    let caller_path = "src/main/java/com/acme/orders/OrderJob.java";
    let caller_text = r"package com.acme.orders;

public class OrderJob {
    void run(Order order, OrderRepository orderRepository, Parcel parcel) {
        order.getId();
        orderRepository.save(order);
        parcel.getStatus();
    }
}
";
    let order_path = "src/main/java/com/acme/orders/Order.java";
    let repository_path = "src/main/java/com/acme/orders/OrderRepository.java";
    let parcel_path = "src/main/kotlin/com/acme/orders/Parcel.kt";
    let source_files = [
        (caller_path, caller_text),
        (
            order_path,
            "package com.acme.orders;\n\nimport lombok.Getter;\n\n@Getter\npublic class Order {\n    private Long id;\n}\n",
        ),
        (
            repository_path,
            "package com.acme.orders;\n\nimport org.springframework.data.jpa.repository.JpaRepository;\n\npublic interface OrderRepository extends JpaRepository<Order, Long> {}\n",
        ),
        (
            parcel_path,
            "package com.acme.orders\n\nclass Parcel(val status: String)\n",
        ),
    ];
    let read_result = read_files("performance", &source_files);
    assert!(list_calls(&read_result, caller_path).is_empty());
    assert_eq!(
        list_references(&read_result, caller_path),
        [order_path, repository_path, parcel_path]
    );
}

#[test]
fn lists_a_call_through_an_import_alias_as_it_is_with_no_alias() {
    let service_path = "src/main/kotlin/com/acme/orders/OrderService.kt";
    let service_text = "package com.acme.orders\n\nclass OrderService {\n    companion object {\n        fun create(): OrderService = OrderService()\n    }\n}\n";
    let api_path = "src/main/kotlin/com/acme/api/Api.kt";
    let alias_text = "package com.acme.api\n\nimport com.acme.orders.OrderService as Orders\n\nfun open(): Any {\n    return Orders.create()\n}\n";
    let plain_text = alias_text
        .replace("OrderService as Orders", "OrderService")
        .replace("Orders.create()", "OrderService.create()");

    // read the file with the alias, then with the name itself
    let alias_result = read_files("performance", &[(api_path, alias_text), (service_path, service_text)]);
    let plain_result = read_files("performance", &[(api_path, &plain_text), (service_path, service_text)]);
    assert_eq!(list_references(&alias_result, api_path), [service_path]);
    assert_eq!(
        list_calls(&alias_result, api_path),
        [format!("create {service_path}:6")]
    );
    assert_eq!(list_calls(&alias_result, api_path), list_calls(&plain_result, api_path));
}

#[test]
fn records_a_call_through_a_typealias_under_the_alias_file() {
    let service_path = "src/main/kotlin/com/acme/orders/OrderService.kt";
    let aliases_path = "src/main/kotlin/com/acme/orders/Aliases.kt";
    let api_path = "src/main/kotlin/com/acme/api/Api.kt";
    let source_files = [
        (service_path, "package com.acme.orders\n\nclass OrderService\n"),
        (
            aliases_path,
            "package com.acme.orders\n\ntypealias Orders = OrderService\n",
        ),
        (
            api_path,
            "package com.acme.api\n\nimport com.acme.orders.Orders\n\nfun open(): Any {\n    return Orders()\n}\n",
        ),
    ];
    let read_result = read_files("performance", &source_files);
    assert!(list_references(&read_result, api_path).contains(&aliases_path));
    assert_eq!(
        list_calls(&read_result, api_path),
        [format!("OrderService {aliases_path}:6")]
    );
}
