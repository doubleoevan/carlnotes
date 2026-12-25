//! Test recovery and component locations in the original file.
use crate::support::{find_reading, read_files};

#[test]
fn keeps_a_valid_script_next_to_an_unsupported_block() {
    for (file_path, file_text) in [
        (
            "Form.vue",
            "<script lang='coffee'>ignored()</script>\r\n<script setup lang='ts'>function saveForm() {\r\n}</script>",
        ),
        (
            "Form.svelte",
            "<script context='module' lang='coffee'>ignored()</script>\n<script>function saveForm() {\n}</script>",
        ),
        (
            "List.svelte",
            "<script module>export let formName = 'é'</script>\n<script>function saveForm() {\n}</script>",
        ),
        (
            "Page.vue",
            "<template>{{ (broken+ }}</template>\n<script>function saveForm() {\n}</script>",
        ),
    ] {
        let readings = read_files("quality", &[(file_path, file_text)]);
        let source_file = &find_reading(&readings, file_path).source_file;
        // Find the intact declaration after recovery.
        let found_symbol = source_file
            .symbols
            .iter()
            .find(|symbol| &*symbol.name == "saveForm")
            .unwrap();
        assert_eq!((found_symbol.line, found_symbol.end_line), (2, 3), "{file_path}");
    }
}
#[test]
fn finds_independent_typed_requests_in_composables() {
    let files = [
        ("nuxt.config.ts", ""),
        ("Page.vue", "<template>{{ useSchedule() }}</template>"),
        (
            "composables/useSchedule.ts",
            r#"export function useSchedule(){
    onMounted(async()=>{
        const venue=await $fetch<string>("/api/venue")
        const opening=await $fetch<string>("/api/opening-time")
        show(venue,opening)
    })
}"#,
        ),
    ];
    let read_result = read_files("performance", &files);
    // Check the operation at its original line.
    let reading = find_reading(&read_result, "composables/useSchedule.ts");
    assert!(
        reading
            .candidates
            .iter()
            .any(|lead| lead.check_name == "blockingRequest" && lead.line == 4)
    );
}

#[test]
fn names_the_hook_and_the_watched_field() {
    let sources = [
        (
            "Row.vue",
            "<script>export default { watch: { orders: { handler() {} } } }\nwatchEffect(() => {\n})</script>",
            "orders",
            "watchEffect",
        ),
        (
            "Row.svelte",
            "<script>$: total = orders.length;\n$effect.pre(() => {\n})</script>",
            "total",
            "$effect.pre",
        ),
    ];
    for (path, source, field, hook) in sources {
        let read_result = read_files("quality", &[(path, source)]);
        let symbols = &find_reading(&read_result, path).source_file.symbols;
        assert!(symbols.iter().any(|item| &*item.name == field && item.line == 1));
        assert!(
            // Verify the complete callback range.
            symbols
                .iter()
                .any(|item| &*item.name == hook && (item.line, item.end_line) == (2, 3))
        );
    }
}
