//! Checks which lists grow until they fill a page, and which requests of a page wait for each other without a reason.

use crate::support::{list_checks, read_files};

/// Returns the lines of one check in a Performance read of one component, with the start of each observation.
fn list_check_observations(path: &str, component_text: &str, check_name: &str) -> Vec<String> {
    let read_result = read_files("performance", &[(path, component_text)]);
    let matching_checks = list_checks(&read_result, path).into_iter();
    matching_checks.filter(|check| check.starts_with(check_name)).collect()
}

/// Returns the lines of the loops that render a growing list.
fn list_growing_loop_lines(path: &str, component_text: &str) -> Vec<String> {
    let matching_checks = list_check_observations(path, component_text, "unboundedRead").into_iter();
    let loop_lines = matching_checks.filter_map(|check| check.split([':', ' ']).nth(1).map(str::to_owned));
    loop_lines.collect()
}

#[test]
fn reports_a_rendered_list_that_loads_page_after_page() {
    let page_updates = [
        "orders.value.push(...page.items)",
        "orders.value.unshift(...rows)",
        "orders.value = [...orders.value, ...page.items]",
        "orders.value = [...rows, ...orders.value]",
        "orders.value = orders.value.concat(page.items)",
    ];
    for page_update in page_updates {
        let page_text = format!(
            "<script setup>\nconst orders = ref([])\nasync function loadMore() {{\n  {page_update}\n}}\n</script>\n\
             <template>\n<p v-for=\"order in orders\">{{{{ order.id }}}}</p>\n</template>\n"
        );
        assert_eq!(
            list_growing_loop_lines("OrderList.vue", &page_text),
            ["8"],
            "{page_update}"
        );
    }

    // a person adds one row, a call takes a few rows, and a picked file needs no request
    let bounded_updates = [
        "async function add() { orders.value.push({ id: 1 }) }",
        "async function add() { orders.value.push(...page.items.slice(0, 5)) }",
        "function add(files) { orders.value = [...orders.value, ...files] }",
        "async function load() { orders.value = [...page.items] }",
    ];
    for bounded_update in bounded_updates {
        let page_text = format!(
            "<script setup>\nconst orders = ref([])\n{bounded_update}\n</script>\n\
             <template>\n<p v-for=\"order in orders\">{{{{ order.id }}}}</p>\n</template>\n"
        );
        assert!(
            list_growing_loop_lines("OrderList.vue", &page_text).is_empty(),
            "{bounded_update}"
        );
    }
}

#[test]
fn reports_no_loop_of_a_script_and_no_virtual_list() {
    let script_loop_text = concat!(
        "<script>\n",
        "let orders = [];\n",
        "async function load() {\n",
        "  orders = await $fetch('/api/orders');\n",
        "  for (const order of orders) count(order);\n",
        "}\n",
        "</script>\n",
        "<p>{orders.length}</p>\n",
    );
    assert!(list_growing_loop_lines("Total.svelte", script_loop_text).is_empty());

    let page_text = "<script>let orders = await $fetch('/api/orders')</script>\n{#each orders as order}<p />{/each}\n";
    assert_eq!(list_growing_loop_lines("Orders.svelte", page_text), ["2"]);
    let virtual_list_text = format!("{page_text}<VirtualList />\n");
    assert!(list_growing_loop_lines("Orders.svelte", &virtual_list_text).is_empty());
}

#[test]
fn follows_a_response_to_the_list_it_fills() {
    let unlimited_requests = [
        "const response = await fetch('/api/orders')\n  orders.value = await response.json()",
        "const response = await fetch('/api/orders')\n  orders.value = (await response.json()).items",
        "axios.get('/api/orders').then((response) => { orders.value = response.data })",
        "orders.value = await $fetch('/api/orders')",
    ];
    for request_code in unlimited_requests {
        let page_text = format!(
            "<script setup>\nconst orders = ref([])\nasync function load() {{\n  {request_code}\n}}\n</script>\n\
             <template>\n<p v-for=\"order in orders\" />\n</template>\n"
        );
        assert_eq!(
            list_growing_loop_lines("OrderList.vue", &page_text).len(),
            1,
            "{request_code}"
        );
    }

    // each request of a list fills its own name
    let page_text = concat!(
        "<script setup>\n",
        "const [name, , orders] = await Promise.all([$fetch('/name'), track(), $fetch('/orders?limit=9')])\n",
        "const [city, rows] = await Promise.all([$fetch('/city?limit=1'), $fetch('/rows')])\n",
        "</script>\n",
        "<template>\n<p v-for=\"order in orders\" />\n<p v-for=\"row in rows\" />\n</template>\n",
    );
    assert_eq!(list_growing_loop_lines("OrderList.vue", page_text), ["7"]);

    // the same name in another function stands for another response
    let limited_request_text = concat!(
        "<script setup>\n",
        "async function count() {\n  const response = await fetch('/api/totals')\n}\n",
        "async function load() {\n",
        "  const response = await fetch('/api/orders?limit=20')\n",
        "  orders.value = await response.json()\n",
        "}\n",
        "</script>\n",
        "<template>\n<p v-for=\"order in orders\" />\n</template>\n",
    );
    assert!(list_growing_loop_lines("OrderList.vue", limited_request_text).is_empty());
}

#[test]
fn reads_the_list_of_an_options_component_and_of_a_store() {
    let vue_options_text = concat!(
        "<script>\n",
        "export default {\n",
        "  methods: { load() { this.$http.get('/orders').then(res => { this.orders = res.data }) } }\n",
        "}\n",
        "</script>\n",
        "<template><p v-for=\"order in orders\" /></template>\n",
    );
    assert_eq!(list_growing_loop_lines("Orders.vue", vue_options_text), ["6"]);

    let svelte_store_text = concat!(
        "<script>\n",
        "const orders = createQuery({ queryKey: ['orders'], queryFn: loadOrders });\n",
        "</script>\n",
        "{#each $orders.data ?? [] as order}<p />{/each}\n",
    );
    assert_eq!(list_growing_loop_lines("Orders.svelte", svelte_store_text), ["4"]);
}

/// Returns the observations of the waits in the start code of a page.
fn list_request_warnings(page_statements: &str) -> Vec<String> {
    let page_text = format!("<script>\nonMount(async () => {{\n{page_statements}\n}})\n</script>\n");
    list_check_observations("Page.svelte", &page_text, "blockingRequest")
}

#[test]
fn reports_a_request_that_waits_for_an_unrelated_one() {
    let independent_requests = [
        "const orders = await $fetch('/orders')\nconst authors = await $fetch('/authors')",
        "orders = await $fetch('/orders')\ncities = await $fetch('/cities')",
        // the name of a list in an address is no use of the list
        "const orders = await $fetch('/orders')\nconst rows = await $fetch('/orders/rows')",
    ];
    for page_statements in independent_requests {
        let request_warnings = list_request_warnings(page_statements);
        assert_eq!(request_warnings.len(), 1, "{page_statements}: {request_warnings:?}");
        assert!(request_warnings[0].contains("at lines 3 and 4"), "{request_warnings:?}");
    }

    // the line between them only reads the first response
    let request_warnings = list_request_warnings(
        "const response = await fetch('/orders')\nconst orders = await response.json()\nconst cities = await fetch('/cities')",
    );
    assert_eq!(request_warnings.len(), 1, "{request_warnings:?}");
    assert!(request_warnings[0].contains("at lines 3 and 5"), "{request_warnings:?}");
}

#[test]
fn keeps_the_order_of_requests_that_need_it() {
    let ordered_requests = [
        // the second request uses the first result, directly or through another name
        "const order = await $fetch('/order')\nconst city = await $fetch('/city/' + order.city)",
        "const response = await fetch('/order')\nconst { city } = await response.json()\nconst rows = await fetch(`/city/${city}`)",
        // a branch, a call or a write stands between them
        "const order = await $fetch('/order')\nif (!order) return\nconst rows = await $fetch('/rows')",
        "const order = await $fetch('/order')\nselect(order)\nconst rows = await $fetch('/rows')",
        "const order = await $fetch('/order')\nconst saved = await $fetch('/rows', { method: 'POST' })",
        // a sign-in comes first
        "const user = await $fetch('/api/auth/user')\nconst rows = await $fetch('/rows')",
        // both start at once
        "const [orders, rows] = await Promise.all([$fetch('/orders'), $fetch('/rows')])",
    ];
    for page_statements in ordered_requests {
        let request_warnings = list_request_warnings(page_statements);
        assert!(request_warnings.is_empty(), "{page_statements}: {request_warnings:?}");
    }
}
