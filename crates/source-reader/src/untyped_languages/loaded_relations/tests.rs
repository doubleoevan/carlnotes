//! Tests which relations a set counts as loaded.

use super::*;

#[test]
fn loads_the_relations_before_each_dot() {
    let loaded_relations = LoadedRelations::default();
    let relation_set_id =
        loaded_relations.add_relation_names(NO_RELATIONS_LOADED, ["items.product:id,name", "customer"]);
    assert!(loaded_relations.contains_relation(relation_set_id, "items"));
    assert!(loaded_relations.contains_relation(relation_set_id, "items.product"));
    assert!(loaded_relations.contains_relation(relation_set_id, "customer"));
    assert!(!loaded_relations.contains_relation(relation_set_id, "product"));

    // check that the rows of `items` bring their product
    let relations_below_items = loaded_relations.find_relations_below(relation_set_id, "items");
    assert!(loaded_relations.contains_relation(relations_below_items, "product"));
    assert_eq!(
        loaded_relations.find_relations_below(relation_set_id, "customer"),
        NO_RELATIONS_LOADED
    );
}

#[test]
fn keeps_each_set_once() {
    let loaded_relations = LoadedRelations::default();
    let customer_relation_set_id = loaded_relations.add_relation_names(NO_RELATIONS_LOADED, ["customer"]);
    let items_relation_set_id = loaded_relations.add_relation_names(NO_RELATIONS_LOADED, ["items"]);
    let joined_relation_set_id = loaded_relations.join_relation_sets(customer_relation_set_id, items_relation_set_id);

    // expect the same set for the same names in any order
    assert_eq!(
        loaded_relations.add_relation_names(items_relation_set_id, ["customer"]),
        joined_relation_set_id
    );
    assert_eq!(
        loaded_relations.add_relation_set(items_relation_set_id, customer_relation_set_id),
        joined_relation_set_id
    );
    assert_eq!(
        loaded_relations.add_relation_names(NO_RELATIONS_LOADED, []),
        NO_RELATIONS_LOADED
    );
}

#[test]
fn counts_each_part_of_a_name_for_a_declared_type() {
    let loaded_relations = LoadedRelations::default();
    let declared_relation_set_id = loaded_relations.declare_relation_names(["items.product.maker"]);
    for relation_path in ["items", "items.product", "product", "maker"] {
        assert!(
            loaded_relations.contains_relation(declared_relation_set_id, relation_path),
            "{relation_path}"
        );
    }
    assert!(!loaded_relations.contains_relation(declared_relation_set_id, "customer"));

    // expect the same names below each relation
    assert_eq!(
        loaded_relations.find_relations_below(declared_relation_set_id, "items"),
        declared_relation_set_id
    );
    assert_eq!(
        loaded_relations.find_relations_below(declared_relation_set_id, "customer"),
        declared_relation_set_id
    );

    // expect no relation on the rows that a file declares and loads nothing for
    let empty_set = loaded_relations.declare_relation_names([]);
    assert!(loaded_relations.is_declared_relation_set(empty_set));
    assert!(!loaded_relations.contains_relation(empty_set, "items"));
}

#[test]
fn follows_a_query_before_a_declared_type() {
    let loaded_relations = LoadedRelations::default();
    let declared_relation_set_id = loaded_relations.declare_relation_names(["customer"]);
    let items_relation_set_id = loaded_relations.add_relation_names(NO_RELATIONS_LOADED, ["items"]);
    for relation_set_id in [NO_RELATIONS_LOADED, items_relation_set_id] {
        assert_eq!(
            loaded_relations.join_relation_sets(declared_relation_set_id, relation_set_id),
            relation_set_id
        );
        assert_eq!(
            loaded_relations.join_relation_sets(relation_set_id, declared_relation_set_id),
            relation_set_id
        );
    }

    // expect both sets for two declared types and no change for a value with no rows
    let joined_relation_set_id = loaded_relations.join_relation_sets(
        declared_relation_set_id,
        loaded_relations.declare_relation_names(["items"]),
    );
    assert_eq!(
        joined_relation_set_id,
        loaded_relations.declare_relation_names(["customer", "items"])
    );
    assert_eq!(
        loaded_relations.join_relation_sets(NO_ROWS_LOADED, declared_relation_set_id),
        declared_relation_set_id
    );
    assert_eq!(
        loaded_relations.join_relation_sets(NO_RELATIONS_LOADED, NO_ROWS_LOADED),
        NO_RELATIONS_LOADED
    );
}

#[test]
fn counts_every_relation_as_loaded_until_a_caller_passes_rows() {
    let loaded_relations = LoadedRelations::default();
    let customer_set_id = loaded_relations.add_relation_names(NO_RELATIONS_LOADED, ["customer"]);
    assert!(loaded_relations.contains_relation(RELATIONS_KNOWN_TO_CALLERS, "customer"));
    assert_eq!(
        loaded_relations.add_relation_names(RELATIONS_KNOWN_TO_CALLERS, ["customer"]),
        RELATIONS_KNOWN_TO_CALLERS
    );
    assert_eq!(
        loaded_relations.find_relations_below(RELATIONS_KNOWN_TO_CALLERS, "customer"),
        RELATIONS_KNOWN_TO_CALLERS
    );

    // expect the relations of the rows that a caller passes, no matter which value comes first
    assert_eq!(
        loaded_relations.join_relation_sets(RELATIONS_KNOWN_TO_CALLERS, customer_set_id),
        customer_set_id
    );
    assert_eq!(
        loaded_relations.join_relation_sets(customer_set_id, RELATIONS_KNOWN_TO_CALLERS),
        customer_set_id
    );
}

#[test]
fn counts_all_relations_below_one_that_the_code_sets() {
    let loaded_relations = LoadedRelations::default();
    let relation_set_id = loaded_relations.add_relation_names(NO_RELATIONS_LOADED, ["items.order.*"]);
    assert!(loaded_relations.contains_relation(relation_set_id, "items.order"));
    assert!(loaded_relations.contains_relation(relation_set_id, "items.order.customer"));
    assert!(!loaded_relations.contains_relation(relation_set_id, "items.product"));

    // expect every relation on the rows below
    let relations_below_items = loaded_relations.find_relations_below(relation_set_id, "items");
    assert_eq!(
        loaded_relations.find_relations_below(relations_below_items, "order"),
        ALL_RELATIONS_LOADED
    );
}

#[test]
fn counts_every_relation_as_loaded_past_the_limit() {
    let loaded_relations = LoadedRelations::default();
    let relation_names: Vec<String> = (0..=MAXIMUM_RELATION_NAMES)
        .map(|relation_index| format!("relation{relation_index}"))
        .collect();
    let relation_set_id =
        loaded_relations.add_relation_names(NO_RELATIONS_LOADED, relation_names.iter().map(String::as_str));

    // expect any other relation as loaded too
    assert_eq!(relation_set_id, ALL_RELATIONS_LOADED);
    assert!(loaded_relations.contains_relation(relation_set_id, "customer"));

    // expect that nothing takes a relation away again
    assert_eq!(
        loaded_relations.find_relations_below(relation_set_id, "customer"),
        ALL_RELATIONS_LOADED
    );
    assert_eq!(
        loaded_relations.join_relation_sets(NO_RELATIONS_LOADED, relation_set_id),
        ALL_RELATIONS_LOADED
    );

    // read a path of eight names, the longest one
    let longest_path = ["parent"; MAXIMUM_PATH_NAMES].join(".");
    let parents_relation_set_id = loaded_relations.add_relation_names(NO_RELATIONS_LOADED, [longest_path.as_str()]);
    assert!(loaded_relations.contains_relation(parents_relation_set_id, &longest_path));
    assert!(!loaded_relations.contains_relation(parents_relation_set_id, "customer"));

    // give up on a longer one, which no check can follow
    let longer_path = format!("{longest_path}.parent");
    assert_eq!(
        loaded_relations.add_relation_names(NO_RELATIONS_LOADED, [longer_path.as_str()]),
        ALL_RELATIONS_LOADED
    );
    assert_eq!(
        loaded_relations.declare_relation_names([longer_path.as_str()]),
        ALL_RELATIONS_LOADED
    );
}

#[test]
fn limits_the_bytes_of_its_sets() {
    let long_names: Vec<String> = (0..120)
        .map(|name_index| format!("{name_index}{}", "a".repeat(120)))
        .collect();
    let loaded_relations = LoadedRelations::default();
    let long_relation_set_id =
        loaded_relations.add_relation_names(NO_RELATIONS_LOADED, long_names.iter().map(String::as_str));

    // add the long names again and again, each time beside a name of their own
    let relation_names: Vec<String> = (0..2000)
        .map(|relation_index| format!("relation{relation_index}"))
        .collect();
    let add_name =
        |relation_name: &String| loaded_relations.add_relation_names(long_relation_set_id, [relation_name.as_str()]);
    let long_relation_set_ids: Vec<RelationSetId> = relation_names.iter().map(add_name).collect();
    assert!(long_relation_set_ids.contains(&ALL_RELATIONS_LOADED));

    // expect the sets before the limit to stay
    assert_eq!(add_name(&relation_names[0]), long_relation_set_ids[0]);
}

#[test]
fn finds_the_sets_of_another_thread() {
    let loaded_relations = LoadedRelations::default();
    let customer_set_id = loaded_relations.add_relation_names(NO_RELATIONS_LOADED, ["customer"]);
    let thread_relations = loaded_relations.clone();

    // add one set in both lists and one more in each of them
    let own_items_set_id = loaded_relations.add_relation_names(NO_RELATIONS_LOADED, ["items"]);
    let own_notes_set_id = loaded_relations.add_relation_names(NO_RELATIONS_LOADED, ["notes"]);
    let thread_shop_id = thread_relations.add_relation_names(NO_RELATIONS_LOADED, ["shop"]);
    let thread_notes_id = thread_relations.add_relation_names(NO_RELATIONS_LOADED, ["notes"]);
    assert_eq!(thread_shop_id, own_items_set_id);

    // expect the same index for a set that both threads have, and a new one for the other set
    let own_relation_set_ids = loaded_relations.add_thread_sets(thread_relations);
    let to_own_relation_set = |thread_set_id: RelationSetId| own_relation_set_ids[thread_set_id as usize];
    for known_set_id in [
        NO_RELATIONS_LOADED,
        ALL_RELATIONS_LOADED,
        NO_ROWS_LOADED,
        RELATIONS_KNOWN_TO_CALLERS,
        customer_set_id,
    ] {
        assert_eq!(to_own_relation_set(known_set_id), known_set_id);
    }
    assert_eq!(to_own_relation_set(thread_notes_id), own_notes_set_id);
    assert!(loaded_relations.contains_relation(to_own_relation_set(thread_shop_id), "shop"));
    assert!(!loaded_relations.contains_relation(own_items_set_id, "shop"));
}
