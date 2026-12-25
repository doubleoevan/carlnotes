//! Tests what a read of package uses keeps for the parameters of a lambda and for an index.

use crate::csharp_syntax::described_facts::describe_read;
use crate::read_request::InspectionKind;

/// Returns the values that statements call `Close` on in a read of an inspection kind.
fn list_closed_values(inspection_kind: InspectionKind, body_text: &str) -> Vec<String> {
    let source_text = format!("class Orders {{ void Run() {{ {body_text} }} }}");
    let operation_texts = describe_read(inspection_kind, &source_text)
        .list_operations()
        .into_iter();
    operation_texts
        .filter_map(|operation_line| {
            // the line number stands before the value
            let (value_text, _) = operation_line.split_once(".Close()")?;
            let (_, value_text) = value_text.split_once(' ')?;
            Some(value_text.to_owned())
        })
        .collect()
}

/// Returns the values that statements call `Close` on in a read of package uses.
fn list_package_values(body_text: &str) -> Vec<String> {
    list_closed_values(InspectionKind::Upgrades, body_text)
}

#[test]
fn keeps_what_a_call_gives_to_a_lambda() {
    // the numbers are the index of the argument and the one of the parameter
    assert_eq!(
        list_package_values("app.Use(options => options.Close());"),
        ["this.app.Use(1#1)"]
    );
    assert_eq!(
        list_package_values("app.Use<Order>(\"orders\", (provider, options) => options.Close());"),
        ["this.app.Use(2#2)"]
    );

    // a call on a type gives the lambda the items of the list before it
    assert_eq!(
        list_package_values("Parallel.ForEach(orders, order => order.Close());"),
        ["this.orders.ForEach(1#1)"]
    );

    // an argument with a name can skip parameters
    assert_eq!(
        list_package_values("app.Use(\"orders\", configure: (provider, options) => options.Close());"),
        ["this.app.Use(configure#2)"]
    );

    // a written type says it already
    assert_eq!(
        list_package_values("app.Use((Order order) => order.Close());"),
        ["(Order)"]
    );
}

#[test]
fn keeps_what_an_event_or_a_new_object_gives_to_a_lambda() {
    assert_eq!(
        list_package_values("client.Opened += (sender, order) => order.Close();"),
        ["this.client.Opened(1#2)"]
    );
    assert_eq!(
        list_package_values("Opened += order => order.Close();"),
        ["this.Opened(1#1)"]
    );
    assert_eq!(
        list_package_values("new Worker(1, order => order.Close());"),
        ["(Worker).new(2#1)"]
    );
    assert_eq!(
        list_package_values("new Worker { Opened = order => order.Close() };"),
        ["(Worker).Opened(1#1)"]
    );
}

#[test]
fn keeps_what_an_index_gives() {
    assert_eq!(
        list_package_values("orders[\"id\"].Close(); orders?[0].Close();"),
        ["this.orders.[]", "this.orders.[]"]
    );
}

#[test]
fn leaves_the_input_of_a_lambda_out_of_other_reads() {
    let body_text = "client.Opened += (sender, order) => { order.Close(); };";
    assert_eq!(list_closed_values(InspectionKind::Performance, body_text), ["?"]);
    assert_eq!(list_closed_values(InspectionKind::Security, body_text), ["?"]);
}

#[test]
fn limits_the_arguments_before_a_lambda() {
    let to_call = |argument_count: usize| format!("app.Use({}order => order.Close());", "1, ".repeat(argument_count));
    assert_eq!(list_package_values(&to_call(63)), ["this.app.Use(64#1)"]);
    assert_eq!(list_package_values(&to_call(64)), ["?"]);
}
