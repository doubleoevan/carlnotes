//! Checks which values of a PHP file can come from a request, and what else counts as a call.

use super::list_operations;

/// Lists the calls of `run` in a file with their arguments.
fn list_run_operations(source_text: &str) -> Vec<String> {
    let mut run_operations = list_operations(source_text);
    run_operations.retain(|operation_line| operation_line.contains(" |run("));
    run_operations
}

#[test]
fn reads_the_parts_of_the_language_that_a_check_reads_as_calls() {
    let source_text = "<?php\nfunction page() {\n?>\n<p><?= $_GET['name'] ?></p><?= htmlspecialchars($_GET['name']) ?>\n<?php\n    echo 'Hi ', $_POST['name'];\n    print($_COOKIE['a']);\n    echo $title;\n    $out = `ls {$_GET['dir']}`;\n    require_once __DIR__ . '/x.php';\n    include $template;\n    strlen(...);\n    $call = $this->run(...);\n    define('ROOT', __DIR__);\n    global $wpdb;\n    $wpdb->query('delete from orders');\n}\n";
    assert_eq!(
        list_operations(source_text),
        [
            "4 |echo(request) @page",
            "4 |htmlspecialchars(request) @page",
            "4 |echo(|htmlspecialchars(request)) @page",
            "6 |echo(request) @page",
            "7 |echo(request) @page",
            "9 |shell_exec(request) @page",
            "10 |include(join(folder, '/x.php')) @page",
            "11 |include(?) @page",
            "16 (wpdb)->query(query(constant)) @page",
        ]
    );
}

#[test]
fn reads_a_call_that_prints_or_that_the_request_names() {
    let source_text = r#"<?php
die('No page ' . $_GET['page']);
printf('<b>%s</b>', $_GET['name']);
exit(1);
echo '<b>', $_GET['name'], '</b>', trim($_GET['note']), $title;
echo nl2br($_POST['note']);
echo $page->render($_POST['note']);
$_GET['action']($id);
$page->{$_GET['action']}();
new $_GET['type'];
$callback($id);
"#;
    assert_eq!(
        list_operations(source_text),
        [
            "2 |die(request)",
            "2 |echo(request)",
            "3 |printf(constant, request)",
            "3 |echo(request)",
            "5 |trim(request)",
            "5 |echo(request)",
            "6 |nl2br(request)",
            "6 |echo(|nl2br(request))",
            "8 |call_user_func(request)",
            "9 |call_user_func(request)",
            "10 |call_user_func(request)",
            "10 new request()",
        ]
    );
}

#[test]
fn reads_the_functions_that_return_a_value_of_the_request() {
    let source_text = r#"<?php
run(filter_input(INPUT_GET, 'name'), filter_input(INPUT_POST, 'note', FILTER_UNSAFE_RAW));
run(filter_input(INPUT_GET, 'id', FILTER_VALIDATE_INT), filter_var($_GET['id'], FILTER_SANITIZE_NUMBER_INT));
run(file_get_contents('php://input'));

// another filter changes a text, the server fills its own names, and a file holds no request
filter_input(INPUT_GET, 'name', FILTER_SANITIZE_SPECIAL_CHARS);
filter_input(INPUT_SERVER, 'SERVER_NAME');
file_get_contents('orders.csv');
"#;
    assert_eq!(
        list_operations(source_text),
        [
            "2 |filter_input(constant(|INPUT_GET), 'name')",
            "2 |filter_input(constant(|INPUT_POST), 'note', constant(|FILTER_UNSAFE_RAW))",
            "2 |run(request, request)",
            "3 |filter_input(constant(|INPUT_GET), 'id', constant(|FILTER_VALIDATE_INT))",
            "3 |filter_var(request, constant(|FILTER_SANITIZE_NUMBER_INT))",
            "3 |run(constant, constant)",
            "4 |file_get_contents('php://input')",
            "4 |run(request)",
            "7 |filter_input(constant(|INPUT_GET), 'name', constant(|FILTER_SANITIZE_SPECIAL_CHARS))",
            "8 |filter_input(constant(|INPUT_SERVER), 'SERVER_NAME')",
            "9 |file_get_contents('orders.csv')",
        ]
    );
}

#[test]
fn passes_on_what_a_function_leaves_of_the_request() {
    let source_text = r"<?php
run(filter_var($_GET['name']), filter_var($_GET['link'], FILTER_VALIDATE_URL));
run(filter_input(INPUT_SERVER, 'HTTP_HOST'), getenv('HTTP_HOST'), getenv('QUERY_STRING'), getenv('APP_KEY'));
run(pathinfo($_GET['file'], PATHINFO_DIRNAME), pathinfo($_GET['file'])['dirname'], pathinfo($_GET['file'])['filename']);
run($_GET + $_POST, $request->query() + ['page' => 1], $_GET['page'] + 1, $count + $step);
$options += $_POST;
run($options, __dir__ . '/orders.php', __File__);
";
    assert_eq!(
        list_run_operations(source_text),
        [
            "2 |run(request, request)",
            "3 |run(request, request, request, |getenv('APP_KEY'))",
            "4 |run(|dirname(request, constant(|PATHINFO_DIRNAME)), |dirname(request), |pathinfo(request)[])",
            "5 |run([?, ...request, ?, ...request], [?, ...?, ?, ...['page', '1']], constant, constant)",
            "7 |run([?, ...?, ?, ...request], join(folder, '/orders.php'), path)",
        ]
    );
}

#[test]
fn reads_what_no_visitor_can_choose_as_a_constant() {
    let source_text = "<?php\nrun($_SERVER['DOCUMENT_ROOT'], $_SERVER['HTTP_HOST'], $_FILES['photo']['tmp_name'], $_FILES['photo']['name']);\nrun(array_map(intval(...), $_POST['ids']));\nrun(sprintf('kill -%d %d', $signal, $pid), sprintf(\"%s: %'010d%% of %1\\$s\", $title, $share), sprintf('%1$d %1$s', $title));\necho 'Hi ' . $_GET['name'];\necho trim($_GET['name']), $title;\nglobal $wpdb;\nrun($wpdb->prefix . 'orders');\n";
    assert_eq!(
        list_operations(source_text),
        [
            "2 |run(constant, request, constant, request)",
            "3 |array_map('intval', request)",
            "3 |run(|array_map('intval', request))",
            "4 |sprintf(constant, constant, constant)",
            "4 |sprintf(constant, ?, constant)",
            "4 |sprintf(constant, ?)",
            "4 |run(|sprintf(constant, constant, constant), |sprintf(constant, ?, constant), |sprintf(constant, ?))",
            "5 |echo(request)",
            "6 |trim(request)",
            "6 |echo(|trim(request))",
            "8 |run(join(constant, 'orders'))",
        ]
    );
}

#[test]
fn keeps_an_argument_that_a_format_can_write_as_a_text() {
    // write a percent sign as an escape, a `*` that takes an argument of its own and a spread list that moves the later
    // ones
    let source_text = r#"<?php
sprintf("\x25s %d", $title, $pid);
sprintf('%*d %s', $width, $pid, $title);
sprintf('%d %s', ...$values);
sprintf('%ls %ld', $title, $pid);
sprintf("%1\$d", $pid);
"#;
    assert_eq!(
        list_operations(source_text),
        [
            "2 |sprintf(constant, ?, ?)",
            "3 |sprintf(constant, ?, ?, ?)",
            "4 |sprintf(constant, ...?)",
            "5 |sprintf(constant, ?, constant)",
            "6 |sprintf(constant, constant)",
        ]
    );
}

#[test]
fn keeps_a_value_that_can_change_past_each_limit() {
    // let the last argument of a long call stand for all of the later ones
    let call_text = format!("<?php\nrun({});\n", "'a', ".repeat(70));
    let expected_text = format!("2 |run({}?)", "'a', ".repeat(64));
    assert_eq!(list_operations(&call_text), [expected_text]);

    // expect a value of the request in the place of a written one
    let choice_text = r"<?php
run(match ($id) { 1 => 'a', 2 => 'b', 3 => 'c', 4 => 'd', 5 => 'e', 6 => 'f', 7 => 'g', 8 => 'h', 9 => $_GET['a'] });
";
    assert_eq!(
        list_operations(choice_text),
        ["2 |run(choice('a', 'b', 'c', 'd', 'e', 'f', 'g', request))"]
    );
}

#[test]
fn tells_a_text_of_two_texts_from_a_number() {
    let source_text = r"<?php
run($_GET['a'] ^ $key, $_GET['b'] & 3, $flags | JSON_PRETTY_PRINT);
$text = $_GET['a'];
$text |= $key;
run($text);
";
    assert_eq!(
        list_operations(source_text),
        [
            "2 |run(choice(request, ?), constant, constant)",
            "5 |run(choice(request, ?))",
        ]
    );
}

#[test]
fn reads_an_item_by_its_key_in_either_quote() {
    let source_text = r#"<?php
$pages = ["home" => 'home.php', 'cart' => $_GET['page']];
run($pages["home"], $pages['home'], $pages["cart"], $pages["$name"], $pages[$name], $pages["c\x61rt"]);
"#;

    // expect any item of the list for a key that can change or that writes a character with a backslash
    let any_page = "['home', 'home.php', 'cart', request][]";
    assert_eq!(
        list_operations(source_text),
        [format!(
            "3 |run('home.php', 'home.php', request, {any_page}, {any_page}, {any_page})"
        )]
    );
}

#[test]
fn reads_the_keys_of_the_server_only_where_it_writes_them() {
    let source_text = r"<?php
run($_GET['tmp_name'], $_POST['DOCUMENT_ROOT'], $_FILES['photos']['tmp_name'][0]);
foreach ($_FILES as $upload) { run($upload['tmp_name'], $upload['name']); }
";
    assert_eq!(
        list_operations(source_text),
        [
            "2 |run(request, request, constant[])",
            "3 |run(constant, item(request)[]) in foreach",
        ]
    );
}
