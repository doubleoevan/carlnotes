//! Checks the code that a Vue component stands for.

use source_reader::component_syntax::component_script::{ComponentFramework, ComponentScript};

use crate::component_code::to_compact_code;

/// Checks the code of one template after the other.
fn assert_template_code(templates: &[(&str, &str)]) {
    for (template, expected_code) in templates {
        let source_text = format!("<template>{template}</template>");
        assert_eq!(
            to_compact_code(&source_text, ComponentFramework::Vue),
            *expected_code,
            "{template}"
        );
    }
}

#[test]
fn keeps_each_script_block_in_its_place() {
    let source_text = concat!(
        "<!-- <script>ignored()</script> -->\n",
        "<script lang=\"ts\">\nexport const pageSize = 20\n</script>\n",
        "<script setup lang=\"ts\">\nconst orders = await loadOrders(pageSize)\n</script>\n",
        "<style scoped>\n.row { color: red }\n</style>\n",
        "<i18n>\n{ \"title\": \"Orders\" }\n</i18n>\n",
    );

    let component_script = ComponentScript::read(source_text, ComponentFramework::Vue);
    assert_eq!(component_script.script_language, "ts");
    assert_eq!(component_script.script_blocks.len(), 2);
    let code_lines: Vec<&str> = component_script.code.lines().map(str::trim_end).collect();
    assert_eq!(code_lines[2], "export const pageSize = 20");
    assert_eq!(code_lines[5], "const orders = await loadOrders(pageSize)");
    assert!(code_lines[7..].iter().all(|line| line.is_empty()));
}

#[test]
fn imports_a_script_from_another_file() {
    assert_eq!(
        to_compact_code("<script src=\"./orderList.js\"></script>", ComponentFramework::Vue),
        "import \"./orderList.js\";;"
    );
}

#[test]
fn turns_values_and_attributes_into_expressions() {
    assert_template_code(&[
        ("<p>{{ order.total }}</p>", ";( order.total );"),
        ("<p title=\"order.total\">order.total</p>", ""),
        ("<p :title=\"toTitle(order)\" />", ";(toTitle(order));"),
        ("<p v-bind:title=\"toTitle(order)\"></p>", ";(toTitle(order));"),
        ("<p v-if=\"orders.length > 1\" :a='b' />", ";(orders.length > 1); ;(b);"),
        ("<p :class=\"{ open: isOpen }\" />", ";({ open: isOpen });"),
        ("<p :title=\"a &amp;&amp; b\" />", ";(a & & b);"),
        ("<p v-pre>{{ notRead }}<b :a=\"notRead\" /></p>", ""),
        ("<!-- {{ notRead }} --><p>{{ }}</p>", ""),
    ]);
}

#[test]
fn turns_a_handler_into_a_function() {
    assert_template_code(&[
        ("<button @click=\"save(order)\" />", ";()=>{save(order)};"),
        ("<button v-on:click.prevent=\"open = true\" />", ";()=>{open = true};"),
        ("<button @click=\"save\" />", ";()=>{save};"),
    ]);
}

#[test]
fn turns_a_repeated_element_into_a_loop() {
    assert_template_code(&[
        (
            "<li v-for=\"order in orders\" :key=\"order.id\">{{ order.name }}</li>",
            "for(let order in orders){ ;(order.id);;( order.name );}",
        ),
        (
            "<li v-for=\"(order, index) of orders\"><b>{{ index }}</b></li>",
            "for(let [order, index] of orders){ ;( index ); }",
        ),
        (
            "<li v-for=\"{ id } in orders\" v-bind:a=\"id\" />",
            "for(let { id } in orders){ ;(id); }",
        ),
        ("<OrderRow v-for=\"order in orders\" />", "for(let order in orders){ }"),
    ]);
}

#[test]
fn leaves_out_the_names_that_a_slot_declares() {
    assert_template_code(&[
        (
            "<List><template #row=\"{ order }\">{{ order.id }}</template></List>",
            ";( order.id );",
        ),
        ("<List v-slot=\"{ order }\">{{ order.id }}</List>", ";( order.id );"),
    ]);
}

#[test]
fn notes_tags_loops_and_raw_html() {
    let source_text = "<template><List><OrderRow v-for=\"a in b\" v-html=\"a.note\" /></List></template>";
    let component_script = ComponentScript::read(source_text, ComponentFramework::Vue);

    let tag_names: Vec<&str> = component_script
        .template_tags
        .iter()
        .map(|template_tag| template_tag.name.as_str())
        .collect();
    assert_eq!(tag_names, ["List", "OrderRow"]);

    let raw_html_texts: Vec<&str> = component_script
        .raw_html_values
        .iter()
        .map(|value| &source_text[value.clone()])
        .collect();
    assert_eq!(raw_html_texts, ["a.note"]);
    assert_eq!(component_script.repeated_elements.len(), 1);
}

#[test]
fn reads_a_broken_file_to_its_end() {
    for source_text in [
        "<template><p>{{ order",
        "<template><p :a=\"order",
        "<script>const order = 1",
        "<template></p></template></template>",
        "<",
        "<template",
        "<template lang=\"pug\">p {{ order }}</template>",
    ] {
        assert_eq!(
            ComponentScript::read(source_text, ComponentFramework::Vue).code.len(),
            source_text.len()
        );
    }
}
