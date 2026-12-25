//! Reads small files that someone crafted to use up the time or the memory of a read. Each read has to end in the time
//! that a file of its length needs.

use std::time::{Duration, Instant};

use source_reader::read_result::ReadResult;

use crate::projects::COMPOSER_PATH;
use crate::support::{list_checks, list_references, list_unresolved, read_files};

/// Limits the time of one read in the slow build of the tests.
const READ_TIME_LIMIT: Duration = Duration::from_secs(5);

/// Limits the time of the read with the most declarations and calls. A slow CI machine needs 5.4 seconds for it.
const MANY_DECLARATIONS_READ_TIME_LIMIT: Duration = Duration::from_secs(8);

/// Declares a model of Laravel.
const MODEL_TEXT: &str = r"class Order extends \Illuminate\Database\Eloquent\Model {}";

/// Reads files for one inspection kind and checks the time.
fn read_in_time(inspection_kind: &str, source_files: &[(&str, &str)]) -> ReadResult {
    read_within_time_limit(inspection_kind, source_files, READ_TIME_LIMIT)
}

/// Reads files for one inspection kind and checks the time against a limit.
fn read_within_time_limit(inspection_kind: &str, source_files: &[(&str, &str)], time_limit: Duration) -> ReadResult {
    let started_at = Instant::now();
    let read_result = read_files(inspection_kind, source_files);
    let read_time = started_at.elapsed();
    assert!(read_time < time_limit, "{read_time:?}");
    read_result
}

/// Writes one text many times, each time with its place.
fn repeat_text(repeat_count: usize, to_text: impl Fn(usize) -> String) -> String {
    (0..repeat_count).map(to_text).collect()
}

/// Writes four variables. The first is a list of the items, and each later one is a list that names the one before it
/// 127 times, each time after the sign.
fn write_nested_lists(first_items: &str, spread_sign: &str) -> String {
    let later_lists = repeat_text(3, |list_index| {
        let list_items = format!("{spread_sign}$list{list_index}, ").repeat(127);
        format!("$list{} = [{list_items}];\n", list_index + 1)
    });
    format!("$list0 = [{first_items}];\n{later_lists}")
}

/// Writes a Composer file whose empty prefix leads to 1,024 folders.
fn write_many_folders() -> String {
    let folder_names = repeat_text(1024, |folder_index| format!(r#""folder{folder_index}","#));
    format!(
        r#"{{"autoload": {{"psr-4": {{"": [{}]}}}}}}"#,
        folder_names.trim_end_matches(',')
    )
}

#[test]
fn reads_lists_inside_the_data_of_a_template() {
    let nested_lists = write_nested_lists(
        &repeat_text(127, |name_index| format!("'name{name_index}' => 1, ")),
        "...",
    );
    let page_text = format!("<?php\n{nested_lists}{}", "view('orders', $list3);\n".repeat(520));
    let source_files = [
        ("resources/views/orders.blade.php", "{{ $name1 }}"),
        ("page.php", &page_text),
    ];
    let read_result = read_in_time("performance", &source_files);
    assert_eq!(
        list_references(&read_result, "page.php"),
        ["resources/views/orders.blade.php"]
    );
}

#[test]
fn reads_lists_inside_the_relations_of_a_query() {
    let query_text = format!("Order::with({}'items')->get();\n", "$list3, ".repeat(15));
    let page_text = format!(
        "<?php\n{MODEL_TEXT}\n{}{}",
        write_nested_lists("", ""),
        query_text.repeat(8)
    );
    let read_result = read_in_time("performance", &[("page.php", &page_text)]);
    assert_eq!(list_checks(&read_result, "page.php").len(), 8);
}

#[test]
fn follows_aliases_of_aliases_through_many_folders() {
    // give each name eight aliases, and each of the names that they stand for eight more
    let first_aliases = repeat_text(100, |alias_index| format!("class_alias('B', 'A{alias_index}');\n"));
    let alias_text =
        format!("<?php\n{first_aliases}class_alias('C', 'B');\nclass_alias('D', 'C');\nclass_alias('E', 'D');\n");
    let alias_paths: Vec<String> = (0..8).map(|file_index| format!("aliases{file_index}.php")).collect();
    let page_text = format!(
        "<?php\n{}",
        repeat_text(100, |file_index| format!("new A{file_index};\n"))
    );

    // add a Composer file with many folders, because the reader looks for a name with no file in each of them
    let folders_text = write_many_folders();
    let mut source_files = vec![(COMPOSER_PATH, folders_text.as_str()), ("page.php", page_text.as_str())];
    source_files.extend(
        alias_paths
            .iter()
            .map(|alias_path| (alias_path.as_str(), alias_text.as_str())),
    );
    read_in_time("security", &source_files);
}

#[test]
fn searches_each_value_of_a_file_once() {
    // put a text with many parts into a text with many parts
    let text_operations = format!(
        "$x = \"a{}\";\n$y = \"$u{}\";\necho $y;\n",
        "$q".repeat(50_000),
        "$x".repeat(50_000)
    );

    // put each list into the one after it
    let list_items = "1,".repeat(120);
    let outer_lists = format!("$a = [{list_items}$a];\n").repeat(255);
    let list_operations = format!("$a = [{list_items}$q];\n{outer_lists}{}", "echo $a;\n".repeat(4000));

    // give a host and a path hundreds of parts, which no call may read again
    let long_host = format!(
        "$h = \"https://h{}\";\n{}",
        "$c".repeat(250),
        "curl_init($h);\n".repeat(2000)
    );
    let long_path = format!(
        "$p = \"$c{}\";\n{}",
        "{$o->name}".repeat(250),
        "include $p;\n".repeat(4000)
    );
    for statement_text in [text_operations, list_operations, long_host, long_path] {
        let page_text = format!("<?php\nfunction page($u, $q, $c, $o) {{\n{statement_text}}}\n");
        read_in_time("security", &[("page.php", &page_text)]);
    }
}

#[test]
fn lists_a_limited_number_of_missing_imports() {
    let import_names = repeat_text(20_000, |name_index| format!("Name{name_index}, "));
    let page_text = format!("<?php\nuse App\\{}\\{{{import_names}}};\n", "a".repeat(400));
    let composer_text = r#"{"autoload": {"psr-4": {"App\\": "app/"}}}"#;
    let source_files = [
        (COMPOSER_PATH, composer_text),
        ("page.php", &page_text),
        ("app/Order.php", "<?php\nnamespace App;\nclass Order {}\n"),
        ("orders.php", "<?php\nnew App\\Order();\n"),
    ];
    let read_result = read_in_time("quality", &source_files);
    assert_eq!(list_unresolved(&read_result, "page.php").len(), 256);

    // expect the files beside it to keep their links
    assert_eq!(list_references(&read_result, "orders.php"), ["app/Order.php"]);
}

#[test]
fn searches_a_limited_number_of_parents_for_a_method() {
    let page_text = format!(
        "<?php\ninterface Order extends Order{} {{}}\nfunction read(Order $order) {{ {} }}\n",
        ", Order".repeat(20_000),
        "$order->total(); ".repeat(8000)
    );
    read_in_time("security", &[("page.php", &page_text)]);
}

#[test]
fn looks_a_controller_up_once_for_many_routes() {
    let controller_names = repeat_text(120, |controller_index| format!("'Controller{controller_index}@show', "));
    let page_text = format!(
        "<?php\nuse Illuminate\\Support\\Facades\\Route;\n$actions = [{controller_names}];\n{}",
        "Route::get('orders', $actions);\n".repeat(4000)
    );
    let folders_text = write_many_folders();
    read_in_time(
        "security",
        &[(COMPOSER_PATH, &folders_text), ("routes.php", &page_text)],
    );
}

#[test]
fn reads_a_constant_that_a_type_declares_many_times() {
    let page_text = format!(
        "<?php\nclass Orders {{\n{}public function read($order) {{ {} }}\n}}\n",
        "const NAMES = self::NAMES;\n".repeat(7000),
        "$order->load(['items' => [self::NAMES]]); ".repeat(512)
    );
    read_in_time("performance", &[("page.php", &page_text)]);
}

#[test]
fn searches_a_limited_number_of_classes_for_a_called_method() {
    let declared_methods = repeat_text(3000, |method_index| format!("function read{method_index}(); "));
    let interface_text = format!(
        "interface Rows {{ {declared_methods} }}\ninterface Orders extends Rows{} {{}}",
        ", Rows".repeat(62)
    );
    let called_methods = repeat_text(3000, |method_index| format!("$orders->read{method_index}(); "));
    let page_text = format!(
        "<?php\n{interface_text}\nfunction run(Orders $orders, $rows) {{ foreach ($rows as $row) {{ {called_methods} }} }}\n"
    );

    // declare thousands of classes below the interface, each of which can hold the called method
    let class_text = format!(
        "<?php\n{}",
        repeat_text(6000, |method_index| format!(
            "class Orders{method_index} implements Orders {{}}\n"
        ))
    );
    read_in_time("performance", &[("page.php", &page_text), ("classes.php", &class_text)]);
}

#[test]
fn reads_closures_inside_each_other() {
    let closure_text = format!(
        "<?php\n$read = {}[{}];\n",
        "fn ($row) => ".repeat(10_000),
        "$name, ".repeat(20_000)
    );
    read_in_time("security", &[("page.php", &closure_text)]);
}

#[test]
fn searches_the_closures_of_a_limited_number_of_pools() {
    let pool_text = "Http::pool(function ($pool) { foreach ([1] as $id) { $pool->get('/'); } });\n";
    let page_text = format!(
        "<?php\nuse Illuminate\\Support\\Facades\\Http;\n{}",
        pool_text.repeat(2000)
    );
    let read_result = read_in_time("performance", &[("page.php", &page_text)]);

    // expect no candidate for a loop over fixed values, which starts a fixed number of requests
    let count_pools = |read_result: &ReadResult| {
        let check_lines = list_checks(read_result, "page.php").into_iter();
        check_lines
            .filter(|check_line| check_line.starts_with("unboundedRead"))
            .count()
    };
    assert_eq!(count_pools(&read_result), 0);

    // expect a candidate for each pool up to the limit. a pool past it counts as one with a fixed number of requests
    let page_text = page_text.replace("[1]", "$ids");
    let read_result = read_in_time("performance", &[("page.php", &page_text)]);
    assert_eq!(count_pools(&read_result), 256);
}

#[test]
fn finds_a_function_that_files_declare_many_times() {
    let helper_text = format!("<?php\n{}", "function load() {}\n".repeat(8000));
    let page_text = format!("<?php\n{}", "load();\n".repeat(8000));
    let file_paths: Vec<(String, String)> = (0..8)
        .map(|file_index| (format!("helpers{file_index}.php"), format!("page{file_index}.php")))
        .collect();

    // expect the first declaration of each file for each call
    let mut source_files = Vec::new();
    for (helper_path, page_path) in &file_paths {
        source_files.push((helper_path.as_str(), helper_text.as_str()));
        source_files.push((page_path.as_str(), page_text.as_str()));
    }
    let read_result = read_within_time_limit("security", &source_files, MANY_DECLARATIONS_READ_TIME_LIMIT);
    assert_eq!(list_references(&read_result, "page0.php").len(), 8);
}
