//! Checks the code that a Svelte component stands for.

use source_reader::component_syntax::component_script::{ComponentFramework, ComponentScript};

use crate::component_code::to_compact_code;

/// Checks the code of one component after the other.
fn assert_compact_code(components: &[(&str, &str)]) {
    for (source_text, expected_code) in components {
        assert_eq!(
            to_compact_code(source_text, ComponentFramework::Svelte),
            *expected_code,
            "{source_text}"
        );
    }
}

#[test]
fn keeps_both_scripts_of_a_component() {
    for module_mark in ["module", "context=\"module\""] {
        let source_text = format!(
            "<script {module_mark} lang=\"ts\">\nexport const pageSize = 20\n</script>\n<script lang=\"ts\">\nlet orders = $state([])\n</script>\n<div><script>ignored()</script></div>\n"
        );
        let component_script = ComponentScript::read(&source_text, ComponentFramework::Svelte);

        assert_eq!(component_script.script_language, "ts");
        assert_eq!(component_script.script_blocks.len(), 2);
        let code_lines: Vec<&str> = component_script.code.lines().map(str::trim_end).collect();
        assert_eq!(code_lines[1], "export const pageSize = 20");
        assert_eq!(code_lines[4], "let orders = $state([])");
        assert_eq!(code_lines[6], "");
    }
}

#[test]
fn turns_values_and_attributes_into_code() {
    assert_compact_code(&[
        ("<p>{order.total}</p>", "{order.total}"),
        ("<p title={toTitle(order)}>text</p>", ";(toTitle(order));"),
        ("<p title=\"No. {order.id}\" />", "{order.id}"),
        ("<Row {order} {...props} />", "{order} { props}"),
        ("<Row item={{ id: 1 }} />", ";({ id: 1 });"),
        ("<p>{`}${order.id}`} {'}'}</p>", "{`}${order.id}`} {'}'}"),
        ("<!-- {ignored} --><style>p { color: red }</style>", ""),
    ]);
}

#[test]
fn turns_blocks_into_loops_functions_and_blocks() {
    assert_compact_code(&[
        (
            "{#each orders as order, index (order.id)}<b>{order.name}</b>{/each}",
            "while( orders ){ {order.name} }",
        ),
        (
            "{#if isOpen}{total}{:else if isLate}{late}{:else}{none}{/if}",
            "{ { isOpen}{total}}{ { isLate}{late}}{ {none}}",
        ),
        ("{#key order.id}{order.name}{/key}", "{ { order.id}{order.name}}"),
        (
            "{#await loadOrders() then orders}{orders.length}{:catch problem}{problem}{/await}",
            "{ { loadOrders() } {orders.length}}{ {problem}}",
        ),
        (
            "{#snippet row(order)}{order.name}{/snippet}",
            "function row(order){{order.name}}",
        ),
        ("{@render row(order)}", "{ row(order)}"),
        ("{@const total = sum(order)}", "const total = sum(order);"),
        ("{@html order.note}", "{ order.note}"),
        ("{@debug order}", "{ order}"),
    ]);
}

#[test]
fn keeps_the_functions_that_a_directive_names() {
    assert_compact_code(&[
        ("<div use:tooltip={text} />", ";tooltip;(text);"),
        ("<div transition:fade|local />", ";fade;"),
        ("<input bind:value />", ";value;"),
        ("<input bind:value={order.name} />", ";(order.name);"),
    ]);
}

#[test]
fn notes_tags_loops_and_raw_html() {
    let source_text = "{#each orders as order}<OrderRow {order} />{@html order.note}{/each}";
    let component_script = ComponentScript::read(source_text, ComponentFramework::Svelte);

    let tag_names: Vec<&str> = component_script
        .template_tags
        .iter()
        .map(|template_tag| template_tag.name.as_str())
        .collect();
    assert_eq!(tag_names, ["OrderRow"]);

    let raw_html_texts: Vec<&str> = component_script
        .raw_html_values
        .iter()
        .map(|value| source_text[value.clone()].trim())
        .collect();
    assert_eq!(raw_html_texts, ["order.note"]);
    assert_eq!(component_script.repeated_elements.len(), 1);
}

#[test]
fn reads_a_broken_file_to_its_end() {
    for source_text in [
        "<p>{order",
        "<p title={order",
        "{#each orders as order}",
        "{/each}",
        "<script>let order = 1",
        "<",
        "{",
    ] {
        assert_eq!(
            ComponentScript::read(source_text, ComponentFramework::Svelte)
                .code
                .len(),
            source_text.len()
        );
    }
}
