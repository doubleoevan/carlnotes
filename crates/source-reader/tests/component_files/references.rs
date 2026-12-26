//! Checks the files, the calls and the packages that a component's map entry names.

use crate::support::{
    find_reading, list_calls, list_checks, list_package_uses, list_references, list_unresolved, read_files,
};

/// Holds the manifest of a Nuxt app.
const NUXT_PACKAGE: (&str, &str) = (
    "package.json",
    r#"{"dependencies": {"nuxt": "^4.0.0", "element-plus": "^2.0.0"}}"#,
);

/// Holds the manifest of a SvelteKit app.
const SVELTE_PACKAGE: (&str, &str) = (
    "package.json",
    r#"{"devDependencies": {"@sveltejs/kit": "^2.0.0", "bits-ui": "^1.0.0"}}"#,
);

/// Holds a component with nothing in it.
const EMPTY_COMPONENT: &str = "<template><p /></template>\n";

#[test]
fn counts_a_tag_as_a_call_to_its_import() {
    let page_text = concat!(
        "<script setup lang=\"ts\">\n",
        "import OrderRow from './OrderRow.vue'\n",
        "import { ElButton as Send } from 'element-plus'\n",
        "import { formatMoney } from './money'\n",
        "</script>\n",
        "<template>\n",
        "  <order-row :total=\"formatMoney(order.total)\" />\n",
        "  <Send @click=\"formatMoney(1)\" /><button />\n",
        "</template>\n",
    );

    let read_result = read_files(
        "upgrades",
        &[
            NUXT_PACKAGE,
            ("src/OrderPage.vue", page_text),
            ("src/OrderRow.vue", EMPTY_COMPONENT),
            ("src/money.ts", "export function formatMoney(cents: number) {}\n"),
        ],
    );
    assert_eq!(
        list_references(&read_result, "src/OrderPage.vue"),
        ["src/OrderRow.vue", "src/money.ts"]
    );
    assert_eq!(
        list_calls(&read_result, "src/OrderPage.vue"),
        [
            "formatMoney src/money.ts:7",
            "OrderRow src/OrderRow.vue:7",
            "formatMoney src/money.ts:8",
        ]
    );
    assert_eq!(
        list_package_uses(&read_result, "src/OrderPage.vue"),
        ["element-plus Send.ElButton:8 x1"]
    );
}

#[test]
fn shadows_trusted_html_only_during_the_each_branch() {
    let text = concat!(
        "<script>const html = DOMPurify.sanitize(seed)</script>\n",
        "{@html html}\n",
        "{#each items as html, index (html.id)}\n",
        "{@html html}\n",
        "{#each next as {html}}{@html html}{/each}\n",
        "{@html html}\n",
        "{:else}{@html html}{/each}\n",
        "{@html html}\n",
        "{#each items as {html: raw = fallback(html)} (raw.id)}\n",
        "{@html html}\n",
        "{@html raw}\n",
        "{/each}\n",
        "{#each items as html: string}{@html html}{/each}\n",
        "{#each items as {html: name}: Row, index (name)}{@html html}{/each}"
    );
    let read_result = read_files("security", &[("Rows.svelte", text)]);
    let checks = list_checks(&read_result, "Rows.svelte");
    // Keep the inner and outer items unsafe and restore the trusted constant in the empty branch.
    assert_eq!(
        checks,
        [4, 5, 6, 11, 13].map(|line| format!("rawHtml:{line} template output that is not escaped"))
    );
}

#[test]
fn identical_components_keep_their_own_imports_and_row_requests() {
    let page = "<template><CartItem v-for=\"item in items\" /></template>";
    let row = "<script setup>useCart()</script>";
    let read_result = read_files(
        "performance",
        &[
            ("shop/package.json", NUXT_PACKAGE.1),
            ("archive/package.json", NUXT_PACKAGE.1),
            ("shop/pages/index.vue", page),
            ("archive/pages/index.vue", page),
            ("shop/components/CartItem.vue", row),
            ("archive/components/CartItem.vue", row),
            (
                "shop/composables/cart.ts",
                "export function useCart(){return fetch('/cart')}",
            ),
            ("archive/composables/cart.ts", "export function useCart(){return []}"),
        ],
    );
    // Resolve each identical row in the package where it runs.
    for project in ["shop", "archive"] {
        assert_eq!(
            list_calls(&read_result, &format!("{project}/components/CartItem.vue")),
            [format!("useCart {project}/composables/cart.ts:1")]
        );
    }
    // Report only the row that starts a request.
    assert!(
        list_checks(&read_result, "shop/pages/index.vue")
            .iter()
            .any(|check| check.starts_with("loopQuery:1"))
    );
    assert!(list_checks(&read_result, "archive/pages/index.vue").is_empty());
}

#[test]
fn follows_only_exported_names_into_nested_composables() {
    let page = "pages/Account.vue";
    let read_result = read_files(
        "performance",
        &[
            NUXT_PACKAGE,
            (page, "<script setup>useCart(); useHidden()</script>"),
            ("composables/index.ts", "export * from './nested/cart'"),
            ("composables/nested/cart.ts", "export function useCart(){}"),
            ("composables/nested/other.ts", "export function useHidden(){}"),
        ],
    );
    assert_eq!(list_calls(&read_result, page), ["useCart composables/nested/cart.ts:1"]);
}

#[test]
fn distinguishes_module_initializers_from_row_requests() {
    for opening in ["<script context='module'>", "<script module>", "<script>"] {
        let row = format!("{opening}fetch('/row')</script>");
        let list = "<script>import Row from './Row.svelte'</script>\n{#each rows as item}<Row/>{/each}";
        let read_result = read_files("performance", &[("Row.svelte", &row), ("List.svelte", list)]);
        // Distinguish per-instance work from module initialization.
        let has_loop = list_checks(&read_result, "List.svelte")
            .iter()
            .any(|check| check.starts_with("loopQuery:2"));
        assert_eq!(has_loop, opening == "<script>");
    }
}

#[test]
fn checks_each_raw_value_against_its_own_binding_and_operation() {
    let page = concat!(
        "<script setup>\n",
        "let html = DOMPurify.sanitize(input); html = next\n",
        "const trusted = DOMPurify.sanitize(input)\n",
        "fetch('https://' + host + '/order')\n",
        "el.innerHTML=DOMPurify.sanitize(input); el.outerHTML=input\n",
        "</script>\n",
        "<template>\n",
        "<div v-html=\"html\"/>\n",
        "<div v-html=\"trusted\"/>\n",
        "<section v-for=\"trusted in entries\"><div v-html=\"trusted\"/></section>\n",
        "<div v-html=html></div>\n",
        "<div :innerHTML=html></div>\n",
        "</template>"
    );
    let read_result = read_files(
        "security",
        &[
            ("Page.vue", page),
            ("Fields.svelte", "<script>$state.raw(input); db.raw(query)</script>"),
        ],
    );
    let checks = list_checks(&read_result, "Page.vue");
    // Retain quoted and unquoted unsafe sites, including a shadowed loop value.
    for site in [
        "requestUrl:4",
        "rawHtml:5",
        "rawHtml:8",
        "rawHtml:10",
        "rawHtml:11",
        "rawHtml:12",
    ] {
        assert!(checks.iter().any(|check| check.starts_with(site)), "{checks:?}");
    }
    assert!(!checks.iter().any(|check| check.starts_with("rawHtml:9")), "{checks:?}");
    // Keep a separate database call beside a store operation.
    assert!(
        list_checks(&read_result, "Fields.svelte")
            .iter()
            .any(|check| check.starts_with("rawQuery:1"))
    );
}

#[test]
fn checks_growing_lists_and_independent_requests_only() {
    let page = "src/routes/+page.svelte";
    let read_result = read_files(
        "performance",
        &[
            SVELTE_PACKAGE,
            (
                page,
                "<script>const books = await fetch('/books')</script>\n{#each books as item}<li>{item}</li>{/each}",
            ),
            (
                "src/routes/+page.ts",
                "export async function load(){\nconst book=await fetch('/one');\nconst author=await fetch(book.url);\nreturn author;}",
            ),
        ],
    );
    assert!(
        list_checks(&read_result, page)
            .iter()
            .any(|line| line.starts_with("unboundedRead:2"))
    );
    assert!(list_checks(&read_result, "src/routes/+page.ts").is_empty());

    // A deep watch is significant when updates grow the same list.
    let source = "<script setup>const rows=ref([]);\nrows.value.push(next);\nwatch(rows, items => localStorage.setItem('rows',JSON.stringify(items)),{deep: true})</script>";
    let read_result = read_files("performance", &[("List.vue", source)]);
    assert!(
        list_checks(&read_result, "List.vue")
            .iter()
            .any(|line| line.starts_with("unboundedRead:3"))
    );
}

#[test]
fn verifies_raw_html_sinks_and_store_controls() {
    let path = "Notes.svelte";
    let read_result = read_files(
        "security",
        &[(
            path,
            "<script>const rows = $state.raw([]);\nconst clean = $derived(DOMPurify.sanitize(note))</script>\n{@html clean}\n{@html note}",
        )],
    );
    assert_eq!(
        list_checks(&read_result, path),
        ["rawHtml:4 template output that is not escaped"]
    );
}

#[test]
fn every_added_security_check_says_which_operation_it_found() {
    let route_path = "server/api/orders.ts";
    let read_result = read_files(
        "security",
        &[
            NUXT_PACKAGE,
            (
                "Note.vue",
                "<script setup>\nroot.insertAdjacentHTML('beforeend', note)\n</script>\n<template><p v-html=\"note\"/></template>",
            ),
            (
                route_path,
                "export default defineEventHandler(async event => {\nconst { host, name } = getQuery(event)\ndb.prepare(`select * from orders where name = '${name}'`)\nreturn $fetch(host)\n})",
            ),
        ],
    );
    assert_eq!(
        list_checks(&read_result, "Note.vue"),
        [
            "rawHtml:2 insertAdjacentHTML",
            "rawHtml:4 template output that is not escaped"
        ]
    );
    assert_eq!(
        list_checks(&read_result, route_path),
        ["rawQuery:3 prepare", "requestUrl:4 $fetch"]
    );
}

#[test]
fn links_implicit_functions_and_paired_routes() {
    let page = "app/pages/index.vue";
    let read_result = read_files(
        "performance",
        &[
            NUXT_PACKAGE,
            (page, "<script setup>const cart = useCart()</script>"),
            ("app/composables/useCart.ts", "export const useCart = () => ({})"),
            ("server/utils/useCart.ts", "export function useCart() {}"),
        ],
    );
    assert_eq!(list_calls(&read_result, page), ["useCart app/composables/useCart.ts:1"]);

    // Keep the page dependency even if the loader arrives in another batch.
    let route = "src/routes/orders/+page.svelte";
    let loader = "src/routes/orders/+page.server.ts";
    let layout = "src/routes/+layout.ts";
    let read_result = crate::support::read_selected(
        "quality",
        &[SVELTE_PACKAGE, (route, "<h1>Orders</h1>")],
        &["package.json", route, loader, layout],
    );
    assert_eq!(list_references(&read_result, route), [layout, loader]);
}

#[test]
fn takes_no_element_for_a_component() {
    let page_text = concat!(
        "<script setup>\nimport { Form, Table as table } from 'element-plus'\n</script>\n",
        "<template>\n<form /><table /><Form />\n</template>\n",
    );
    let read_result = read_files("upgrades", &[NUXT_PACKAGE, ("src/OrderPage.vue", page_text)]);
    assert_eq!(
        list_package_uses(&read_result, "src/OrderPage.vue"),
        ["element-plus Form.Form:5 x1"]
    );
}

#[test]
fn follows_a_member_of_a_namespace_import() {
    let page_text = concat!(
        "<script lang=\"ts\">\n",
        "  import * as Dialog from '$lib/ui/dialog'\n",
        "  import { Tabs } from 'bits-ui'\n",
        "</script>\n",
        "<Dialog.Content>\n",
        "  <Tabs.Root />\n",
        "</Dialog.Content>\n",
    );

    let read_result = read_files(
        "upgrades",
        &[
            SVELTE_PACKAGE,
            ("src/routes/+page.svelte", page_text),
            (
                "src/lib/ui/dialog/index.ts",
                "import Content from './dialog-content.svelte'\nexport { Content }\n",
            ),
            ("src/lib/ui/dialog/dialog-content.svelte", "<p />\n"),
        ],
    );
    assert_eq!(
        list_calls(&read_result, "src/routes/+page.svelte"),
        ["Content src/lib/ui/dialog/index.ts:5"]
    );
    assert_eq!(
        list_package_uses(&read_result, "src/routes/+page.svelte"),
        ["bits-ui Tabs.Root:6 x1"]
    );
    assert_eq!(
        list_references(&read_result, "src/lib/ui/dialog/index.ts"),
        ["src/lib/ui/dialog/dialog-content.svelte"]
    );
}

#[test]
fn finds_a_nuxt_component_by_its_tag_alone() {
    let read_result = read_files(
        "upgrades",
        &[
            NUXT_PACKAGE,
            ("nuxt.config.ts", "export default defineNuxtConfig({})\n"),
            (
                "app/pages/index.vue",
                "<template><OrderListRow /><LazyMoneyLabel /></template>\n",
            ),
            ("app/components/order/list/Row.vue", EMPTY_COMPONENT),
            ("app/components/MoneyLabel.vue", EMPTY_COMPONENT),
        ],
    );
    assert_eq!(
        list_references(&read_result, "app/pages/index.vue"),
        ["app/components/MoneyLabel.vue", "app/components/order/list/Row.vue"]
    );
    assert!(list_unresolved(&read_result, "app/pages/index.vue").is_empty());
}

#[test]
fn exports_the_component_and_never_its_properties() {
    let row_text = concat!(
        "<script module>\nexport const pageSize = 20\n</script>\n",
        "<script>\nexport let order\nexport function focus() {}\n</script>\n<p>{order.total}</p>\n",
    );
    let read_result = read_files("quality", &[SVELTE_PACKAGE, ("src/lib/order-row.svelte", row_text)]);

    let symbols = &find_reading(&read_result, "src/lib/order-row.svelte")
        .source_file
        .symbols;
    let symbol_lines: Vec<String> = symbols
        .iter()
        .map(|symbol| {
            format!(
                "{} {}-{} {}",
                symbol.name, symbol.line, symbol.end_line, symbol.exported
            )
        })
        .collect();
    assert_eq!(
        symbol_lines,
        [
            "OrderRow 1-8 true",
            "pageSize 2-2 true",
            "order 5-5 false",
            "focus 6-6 false",
        ]
    );
}

#[test]
fn reads_a_component_without_a_grammar_as_lines() {
    let source_text =
        "<script lang=\"coffee\">\nexport default data: -> {}\n</script>\n<template><OrderRow /></template>\n";
    let read_result = read_files("quality", &[NUXT_PACKAGE, ("src/OrderPage.vue", source_text)]);
    assert_eq!(
        &*find_reading(&read_result, "src/OrderPage.vue").source_file.language,
        "vue"
    );
}

#[test]
fn runs_the_rules_on_the_script_and_on_the_template() {
    let source_text = concat!(
        "<template>\n",
        "  <button @click=\"fetch(order.address)\">Pay</button>\n",
        "</template>\n",
        "<script setup>\n",
        "const { order } = defineProps(['order'])\n",
        "await fetch(order.address)\n",
        "</script>\n",
    );
    let read_result = read_files("security", &[NUXT_PACKAGE, ("src/OrderPage.vue", source_text)]);
    let request_check = "fetch with a value that is not constant";
    assert_eq!(
        list_checks(&read_result, "src/OrderPage.vue"),
        [
            format!("requestUrl:2 {request_check}"),
            format!("requestUrl:6 {request_check}")
        ]
    );
}
