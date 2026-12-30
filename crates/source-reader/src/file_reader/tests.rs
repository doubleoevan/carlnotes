//! Check individual source readings.
use super::*;
use crate::repository_map::file_imports::MAXIMUM_CALLS;

/// Reads one file of a selection.
fn read_file(paths: &[&str], source_text: &str) -> FileReading {
    let selected_paths: Vec<String> = paths.iter().map(|path| (*path).to_owned()).collect();
    let import_resolver = ImportResolver::new(&selected_paths, &[]);
    FileReader::new(InspectionKind::Quality, import_resolver)
        .unwrap()
        .read(selected_paths[0].clone(), source_text)
        .unwrap()
}

/// Writes each call as its name, its path and its line.
fn to_call_names(file_reading: &FileReading) -> Vec<String> {
    let calls = file_reading.source_file.calls.iter();
    calls
        .map(|call| format!("{} {}:{}", call.name, call.path, call.line))
        .collect()
}

#[test]
fn reads_python_bindings_and_limits_method_ranges() {
    let file = read_file(
        &["src/app.py", "src/items.py"],
        "from items import fetch as load\nclass Shop:\n    @cached\n    async def list(self):\n        return load()\n\ndef helper(load):\n    return load()\n",
    );
    assert_eq!(to_call_names(&file), ["fetch src/items.py:5"]);
    let class_method = &file.source_file.symbols.unpacked_rows[1];
    assert_eq!(class_method.start_line.map(u32::from), Some(3));
    assert_eq!(class_method.end_line, 5);
}

#[test]
fn reads_a_script() {
    let file_reading = read_file(
        &["src/index.ts", "src/store.ts", "src/money.ts"],
        "import { findOrders as find } from './store'\nimport * as money from './money'\nimport hono from 'hono'\n\
             import other from './other'\nfind()\nmoney.format(5)\nhono()\nexport function run() {}\n",
    );
    let source_file = &file_reading.source_file;
    assert_eq!((source_file.lines, &*source_file.language), (9, "typescript"));
    assert_eq!(source_file.references, ["src/money.ts", "src/store.ts"]);
    assert_eq!(source_file.unresolved, ["./other", "hono"]);
    assert_eq!(source_file.symbols.iter().count(), 1);
    assert_eq!(
        to_call_names(&file_reading),
        ["findOrders src/store.ts:5", "format src/money.ts:6"]
    );
    assert_eq!(file_reading.call_sites.package_call_sites.iter().count(), 1);
}

#[test]
fn limits_the_calls_of_one_file() {
    let call_lines = "find()\n".repeat(MAXIMUM_CALLS + 100);
    let source_text = format!("import {{ find }} from './store'\n{call_lines}");
    let file_reading = read_file(&["src/index.ts", "src/store.ts"], &source_text);
    assert_eq!(file_reading.source_file.calls.len(), MAXIMUM_CALLS);
}

#[test]
fn reads_a_blade_template_as_lines() {
    let template_path = "resources/views/orders/index.blade.php";
    let source_text = "@php\n$rows = Order::all();\n@endphp\n@foreach ($orders as $order)\n{{ $order->total }}\n@endforeach\n\
                           <?php foreach ($rows as $row) { DB::select('select 1'); } ?>\n";
    let template_file = read_file(&[template_path, "app/Models/Order.php"], source_text).source_file;

    // expect no symbols, no calls and no signals of the map
    assert_eq!(&*template_file.language, "blade");
    assert_eq!(to_file_language(template_path).support, LanguageSupport::Lines);
    assert_eq!(
        (template_file.symbols.iter().count(), template_file.calls.len()),
        (0, 0)
    );
    assert!(template_file.routes.is_empty() && template_file.jobs.is_empty() && template_file.queries.is_empty());
}

#[test]
fn reads_a_drupal_module_as_php() {
    let module_path = "modules/shop/shop.module";
    let module_file = read_file(&[module_path], "<?php\n\nfunction shop_theme() {}\n").source_file;
    assert_eq!(&*module_file.language, "php");
    assert!(matches!(
        to_file_language(module_path).support,
        LanguageSupport::Syntax(SyntaxLanguage::Php)
    ));
    let module_symbols = module_file.symbols.iter();
    let module_symbols: Vec<String> = module_symbols
        .map(|source_symbol| source_symbol.describe_symbol())
        .collect();
    assert_eq!(module_symbols, ["Function shop_theme 3-3-3"]);
}

#[test]
fn reads_no_script_import_from_a_template() {
    for template_path in ["resources/views/import.blade.php", "templates/import.html.twig"] {
        let source_text = "<h1>{{ trans('entities.import') }}</h1>\n<p>{{ trans('entities.import_desc') }}</p>\n";
        let template_file = read_file(&[template_path], source_text).source_file;
        assert!(
            template_file.unresolved.is_empty(),
            "{template_path}: {:?}",
            template_file.unresolved
        );
    }
}

#[test]
fn reads_a_php_file_as_syntax() {
    let source_text =
        "<?php\nclass OrderController\n{\n    public function index() { return Cache::get('orders'); }\n}\n";
    let source_file = read_file(&["app/Http/Controllers/OrderController.php"], source_text).source_file;
    assert_eq!((source_file.lines, &*source_file.language), (6, "php"));
    assert_eq!(source_file.symbols.iter().count(), 2);
    assert!(source_file.routes.is_empty());
}

#[test]
fn reads_a_file_without_a_grammar() {
    let file_reading = read_file(
        &["lib/index.lua", "lib/store.lua"],
        "local store = require('./store')\nfunction run()\nend",
    );
    assert_eq!(file_reading.source_file.language, "lua");
    assert_eq!(file_reading.source_file.symbols.unpacked_rows[0].name, "run");
    assert_eq!(file_reading.source_file.unresolved, ["./store"]);
}

#[test]
fn bind_runtime_helpers_and_statement_owners_for_reviews() {
    let paths = ["app.ts", "helper.ts", "types.ts", "other.ts"].map(str::to_owned);
    let source = "import { fn as work } from './helper'; import type { T } from './types'; import { other } from './other';\nconst api = create();\napi.get('/example',\n  async (other: T) => { try { return await work(other()); } catch { return 0; } });\n// api.get('not a call')\n";
    let reader = FileReader::new(InspectionKind::Upgrades, ImportResolver::new(&paths, &[])).unwrap();
    // Check the receiver range and exclude both type imports and shadowed callback parameters.
    let file = reader.read(paths[0].clone(), source).unwrap();
    let usage = file.source_file.script_uses.unwrap();
    assert_eq!(usage.helpers, ["helper.ts"]);
    assert_eq!(usage.handled, ["helper.ts"]);
    assert_eq!(usage.receivers, [("api".to_owned(), 3, 4)]);
}

#[test]
fn follow_outer_catch_across_finally_and_nested_catch() {
    let paths = ["app.ts", "helper.ts", "fallback.ts"].map(str::to_owned);
    let source = "import { work } from './helper'; import { retry } from './fallback';
        try {
            try { work(); } finally { clean(); }
            try { start(); } catch { retry(); }
        } catch { recover(); }";
    let reader = FileReader::new(InspectionKind::Upgrades, ImportResolver::new(&paths, &[])).unwrap();
    // Attribute both synchronous calls to the outer handler.
    let file = reader.read(paths[0].clone(), source).unwrap();
    let usage = file.source_file.script_uses.unwrap();
    assert_eq!(usage.handled, ["fallback.ts", "helper.ts"]);
}

#[test]
fn keep_later_callbacks_out_of_the_callers_handler() {
    let paths = ["app.ts", "helper.ts", "other.ts", "direct.ts"].map(str::to_owned);
    let source =
        "import { work } from './helper'; import * as other from './other'; import * as direct from './direct';
        try {
            setTimeout(work, 0);
            setTimeout(other.run, 0);
            setTimeout(() => work(), 0);
            function* later() { yield other.run(); }
            direct.run();
        } catch { recover(); }";
    let reader = FileReader::new(InspectionKind::Upgrades, ImportResolver::new(&paths, &[])).unwrap();
    // Count the delayed callbacks as helpers but only the direct invocation as handled.
    let file = reader.read(paths[0].clone(), source).unwrap();
    let usage = file.source_file.script_uses.unwrap();
    assert_eq!(usage.helpers, ["direct.ts", "helper.ts", "other.ts"]);
    assert_eq!(usage.handled, ["direct.ts"]);
}
