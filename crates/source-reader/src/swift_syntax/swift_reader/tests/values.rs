//! Tests which value a name, a call or a cast holds.

use super::list_operations;

#[test]
fn a_local_keeps_the_value_that_it_was_given() {
    let body_text = "let order = try await store.load(id: 1)
order.close()
var next = Order(id: 1)
next = orders[0]
next.close()
let last = given.isOpen ? given : next
last.send()";
    assert_eq!(
        list_operations(body_text),
        [
            "3 read self Shop.store",
            "3 call self Shop.store.load(id:) with constant",
            "4 call self Shop.store.load(id:).close()",
            "5 call new Order(id:) with constant",
            "6 read self Shop.orders",
            "7 call self Shop.orders[].close()",
            "8 read (Order).isOpen",
            "9 call (Order).send()",
        ]
    );
}

#[test]
fn a_cast_gives_the_value_a_type() {
    let body_text = "let first = store.anything as! Order
first.send()
switch given.state {
case let failure as StoreError: failure.log()
default: break
}
do { try given.save() } catch let failure as StoreError { failure.log() } catch { report(error) }";
    assert_eq!(
        list_operations(body_text),
        [
            "3 read self Shop.store",
            "3 read self Shop.store.anything",
            "4 call (Order = self Shop.store.anything).send()",
            "5 read (Order).state",
            "6 call (StoreError).log()",
            "9 call (Order).save()",
            "9 call (StoreError).log()",
            "9 call self Shop.report(_:) with ?",
        ]
    );
}

#[test]
fn a_type_as_an_argument_names_what_a_call_gives() {
    assert_eq!(
        list_operations("let page = try decoder.decode(Page.self, from: data)\npage.show()"),
        [
            "3 read self Shop.decoder",
            "3 read self Shop.data",
            "3 call self Shop.decoder.decode(_:from:) with Page, self Shop.data for Page",
            "4 call self Shop.decoder.decode(_:from:).show()",
        ]
    );
}

#[test]
fn a_list_made_from_a_list_keeps_its_rows() {
    assert_eq!(
        list_operations("let copy = Array(orders)\ncopy[0].send()\nprint(copy)"),
        ["3 read self Shop.orders", "4 call self Shop.orders[].send()"]
    );
}

#[test]
fn a_written_property_is_named_with_its_new_value() {
    assert_eq!(
        list_operations("store.last = given\nstore.title += \"x\"\n_ = store.count"),
        [
            "3 read self Shop.store",
            "3 write self Shop.store.last with (Order)",
            "4 write self Shop.store.title with ?",
            "5 read self Shop.store.count",
        ]
    );
}

#[test]
fn a_name_after_a_dot_is_a_member_of_the_parameter() {
    let body_text = "given.show(.paid)
let state: State = .open
given.set(state, to: .closed(reason: \"late\"))
given.draw(.init(size: 2))";
    assert_eq!(
        list_operations(body_text),
        [
            "3 call (Order).show(_:) with (type of parameter _ of (Order).show).paid",
            "5 call (type of parameter to of (Order).set).closed(reason:) with (String = constant)",
            "5 call (Order).set(_:to:) with (State), (type of parameter to of (Order).set).closed(reason:)",
            "6 call new parameter _ of (Order).draw(size:) with constant",
            "6 call (Order).draw(_:) with new parameter _ of (Order).draw(size:)",
        ]
    );
}

#[test]
fn the_type_of_the_keys_is_no_type_of_a_container() {
    let body_text = "let container = try given.container(keyedBy: Keys.self)
let page = try container.decode(Page.self, forKey: .page)";
    assert_eq!(
        list_operations(body_text),
        [
            "3 call (Order).container(keyedBy:) with Keys",
            "4 call (Order).container(keyedBy:).decode(_:forKey:) with Page, (type of parameter forKey of (Order).container(keyedBy:).decode).page for Page",
        ]
    );
}
