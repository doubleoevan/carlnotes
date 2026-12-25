//! Reads components that someone crafted to use up the time of a read. Each one has to end in the time that a file of
//! its length needs.

use std::time::{Duration, Instant};

use source_reader::component_syntax::component_script::{ComponentFramework, ComponentScript};
use source_reader::component_syntax::script_expression::scan_expression;

/// Limits the time of one component in the slow build of the tests.
const TIME_LIMIT: Duration = Duration::from_secs(3);

/// Reads a component of many repeated texts and checks the time.
fn read_in_time(framework: ComponentFramework, first_text: &str, repeated_text: &str, last_text: &str) {
    let source_text = format!("{first_text}{}{last_text}", repeated_text.repeat(100_000));
    let started_at = Instant::now();
    let component_script = ComponentScript::read(&source_text, framework);

    // the code still has every byte
    let read_time = started_at.elapsed();
    assert_eq!(component_script.code.len(), source_text.len(), "{repeated_text}");
    assert!(read_time < TIME_LIMIT, "{repeated_text} {read_time:?}");
}

#[test]
fn bounds_unclosed_patterns_without_spending_lookahead_on_division() {
    // Keep the closing brace of both divisions and patterns with a slash inside a character class.
    for expression in [
        "{total / count}",
        "{total / count / size}",
        "{/[/}]/.test(text) && /x/.test(text)}",
    ] {
        let closing_brace = scan_expression(expression.as_bytes(), 1).map(|scan| scan.end);
        assert_eq!(closing_brace, Some(expression.len() - 1));
    }

    // Repeat an unclosed character class on a single line.
    read_in_time(ComponentFramework::Svelte, "{x + ", "/[ ", "}");
}

#[test]
fn reads_marks_that_nothing_closes() {
    for repeated_text in ["{{", "<!-", "<a ", "<a b=\"", "<script>", "</p>", "<template>"] {
        read_in_time(ComponentFramework::Vue, "<template>", repeated_text, "</template>");
    }
    for repeated_text in [
        "{",
        "{a ",
        "{'",
        "{`",
        "{/*",
        "{/a",
        "<a b={",
        "{#each a as b}",
        "{/each}",
    ] {
        read_in_time(ComponentFramework::Svelte, "", repeated_text, "");
    }
}

#[test]
fn reads_elements_that_close_in_no_order() {
    // each closing tag names an element that is not open
    let open_elements = "<p>".repeat(100_000);
    let first_text = format!("<template>{open_elements}");
    read_in_time(ComponentFramework::Vue, &first_text, "</b>", "</template>");
    read_in_time(
        ComponentFramework::Vue,
        "<template>",
        "<p v-for=\"a in b\">",
        "</template>",
    );
}

#[test]
fn bounds_nested_arguments_without_losing_earlier_row_requests() {
    use crate::support::{list_checks, read_files};
    for prefix in ["fetch(", "watch(rows,"] {
        // Keep a normal request before a chain of overlapping argument ranges.
        let row = format!(
            "<script>fetch('/row'); {}'x'{}</script>",
            prefix.repeat(128),
            ")".repeat(128)
        );
        let list = "<script>import Row from './Row.svelte'</script>\n{#each rows as item}<Row/>{/each}";
        // Confirm the early request still joins to the list.
        let read_result = read_files("performance", &[("Row.svelte", &row), ("List.svelte", list)]);
        assert!(
            list_checks(&read_result, "List.svelte")
                .iter()
                .any(|site| site.starts_with("loopQuery:2"))
        );
    }
}

#[test]
fn reads_deeply_nested_code_in_every_kind() {
    use crate::support::read_files;
    let package_json = r#"{"dependencies":{"nuxt":"^4.0.0"}}"#;
    for (opening_code, closing_code) in [
        ("format(", ")"),
        ("{ format(row);", "}"),
        ("() => { format(row);", "}"),
        ("[format(row),", "]"),
        ("load().then((rows) => { orders.value = rows;", "})"),
    ] {
        let nested_code = format!("{}{}", opening_code.repeat(2_000), closing_code.repeat(2_000));
        let component_text = format!("<script setup>\nonMounted(async () => {{ {nested_code} }})\n</script>");
        let started_at = Instant::now();
        for inspection_kind in ["performance", "security", "quality", "upgrades"] {
            let source_files = [("package.json", package_json), ("pages/orders.vue", &component_text)];
            read_files(inspection_kind, &source_files);
        }

        // a walk that asks every node for its parent takes minutes here
        let total_read_time = started_at.elapsed();
        assert!(total_read_time < 4 * TIME_LIMIT, "{opening_code} {total_read_time:?}");
    }
}
