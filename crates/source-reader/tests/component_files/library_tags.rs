//! Test package ownership at the tag and its script, with declashing local owners.
use super::support::{find_reading, list_references, read_files};

#[test]
fn finds_one_direct_owner_or_one_dependency_and_keeps_lines() {
    let manifest = r#"{"dependencies":{"nuxt":"4","element-plus":"2","heyui":"1","@ownego/polaris-vue":"1"}}"#;
    let code = "<script setup>\nimport {ElMessage} from 'element-plus';\nElMessage('ok')\n</script>\n<template>\n<el-button/>\n<RouterLink/>\n<Button/>\n</template>";
    let read_result = read_files("upgrades", &[("package.json", manifest), ("src/Page.vue", code)]);
    let call_sites = &find_reading(&read_result, "src/Page.vue")
        .call_sites
        .package_call_sites
        .unpacked_rows;
    // Check spelling and the original operation lines.
    let names: Vec<_> = call_sites
        .iter()
        .map(|site| (&*site.package_name, &*site.api, site.line))
        .collect();
    assert_eq!(
        names,
        [
            ("element-plus", "ElMessage", 3),
            ("element-plus", "ElButton", 6),
            ("vue-router", "RouterLink", 7)
        ]
    );
}

#[test]
fn prefers_the_local_declaration_and_registration_to_a_library() {
    let files = [
        ("package.json", r#"{"dependencies":{"element-plus":"2"}}"#),
        (
            "src/Page.vue",
            "<template><el-button/><ElInput/>{{ refresh() }}</template>",
        ),
        (
            "src/main.ts",
            "import Input from './Custom.vue'; app.component('ElInput',Input)",
        ),
        (
            "components.d.ts",
            "interface GlobalComponents {\n ElButton: typeof import('./src/Local.vue')['default']\n}",
        ),
        (
            "auto-imports.d.ts",
            "declare global {\n const refresh: typeof import('./src/orders')['refresh']\n}",
        ),
        ("src/Local.vue", "<template>button</template>"),
        ("src/Custom.vue", "<template>input</template>"),
        ("src/orders.ts", "export function refresh(){}"),
    ];
    let read_result = read_files("upgrades", &files);
    assert_eq!(
        list_references(&read_result, "src/Page.vue"),
        ["src/Custom.vue", "src/Local.vue", "src/orders.ts"]
    );
    assert!(
        // Exclude library calls shadowed by local registrations.
        find_reading(&read_result, "src/Page.vue")
            .call_sites
            .package_call_sites
            .unpacked_rows
            .is_empty()
    );
}
