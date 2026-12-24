//! Checks the HTML that a page prints and the HTML that a response holds.

use crate::security_checks::{list_security_checks, list_security_checks_beside_models};

#[test]
fn finds_request_data_that_a_function_or_a_list_passes_on() {
    let page_text = r#"<?php
echo trim($_GET['name']);
echo nl2br(strtoupper($_POST['note']));
echo sprintf('<b>%s</b>', $_GET['name']);
echo htmlspecialchars(trim($_GET['name']));
echo sprintf('<b>%d</b>', $_GET['count']);
echo count($_POST['notes']) . ' notes';
echo json_encode(['name' => $_GET['name']]);
echo draw_field('name', $_GET['name']);
foreach ($_POST['notes'] as $key => $note) {
    echo '<li>' . $note . '</li>';
    echo '<li id="' . $key . '">';
    echo '<li>' . htmlspecialchars($note) . '</li>';
}
$range = explode(',', $_GET['range']);
echo $range[0];
$order = json_decode(file_get_contents('php://input'), true);
echo $order['name'];
$list = '';
foreach ($_GET['notes'] as $note) {
    $list .= '<li>' . $note . '</li>';
}
echo $list;
echo '<b>', count($_GET['notes']), '</b><i>', $_GET['name'], '</i>';
echo '<b>', htmlspecialchars($_GET['name']), '</b>';
echo strip_tags($_GET['note']);
echo strip_tags($_GET['note'], '<b>');
"#;
    let found_lines = [2, 3, 4, 8, 11, 12, 16, 18, 23, 24, 27];
    assert_eq!(
        list_security_checks(page_text),
        found_lines.map(|check_line| format!("rawHtml:{check_line} PHP echo"))
    );
}

#[test]
fn finds_request_data_in_a_call_that_prints() {
    let page_text = r#"<?php
if ($page === null) {
    die("No page {$_GET['page']}");
}
if ($page === false) {
    exit($_GET['page']);
}
printf('<b>%s</b> of %s', 'x', $_GET['name']);
wp_die('<b>' . $_POST['note'] . '</b>');
printf('<b>%d</b>', $_GET['count']);
printf('<b>%s</b>', htmlspecialchars($_GET['name']));
wp_die(esc_html($_POST['note']));
die($page);
exit;
"#;
    assert_eq!(
        list_security_checks(page_text),
        [3, 6, 8, 9].map(|check_line| format!("rawHtml:{check_line} PHP echo"))
    );
}

#[test]
fn finds_a_response_that_the_request_or_a_row_fills() {
    let page_text = r#"<?php
use App\Models\Order;
use Illuminate\Http\Request;
use Illuminate\Http\Response as LaravelResponse;
use Illuminate\Support\Facades\Response;
use Laminas\Diactoros\Response\HtmlResponse;
use Psr\Http\Message\ResponseInterface;
use Symfony\Component\HttpFoundation\Response as SymfonyResponse;
function show(Request $request, ResponseInterface $response, Order $order, $note) {
    response($request->input('name'));
    response('<b>' . $order->note . '</b>');
    response()->make(nl2br($order->note));
    Response::make('<b>' . $request->name . '</b>');
    new LaravelResponse($order->note);
    new SymfonyResponse('<b>' . $request->input('name') . '</b>');
    new HtmlResponse($order->note);
    $response->getBody()->write($order->note);
    response($request->input('page'), 200, ['Content-Type' => 'text/html']);
    response($request->input('page'), 200, ['Content-Type' => 'text/html; charset=UTF-8']);
    response($request->input('page'), 200, ['Content-Type' => 'text/xml']);
    response(json_encode(['note' => $order->note]));

    // return a value of the code, an escaped value and an array, which make no page that a visitor shapes
    response($note);
    response($this->render($request->input('name')));
    response(e($order->note));
    response(['note' => $order->note]);
    response(json_encode(['note' => $order->note], JSON_HEX_TAG));
    response($request->input('rows'), 200, ['Content-Type' => 'text/csv']);
    new SymfonyResponse($order->note, 200, ['content-type' => 'text/plain']);

    // expect no echo of the framework's request, because the reader writes down one only for the request variables of
    // PHP
    echo $request->input('name');
}
"#;
    let found_operations = [
        "10 PHP response",
        "11 PHP response",
        "12 PHP response->make",
        "13 PHP Response::make",
        "14 PHP Response",
        "15 PHP Response",
        "16 PHP HtmlResponse",
        "17 PHP ResponseInterface->getBody->write",
        "18 PHP response",
        "19 PHP response",
        "20 PHP response",
        "21 PHP response",
    ];
    assert_eq!(
        list_security_checks_beside_models(page_text),
        found_operations.map(|found_operation| format!("rawHtml:{found_operation}"))
    );
}

#[test]
fn finds_request_data_behind_an_unknown_text_and_in_a_mapped_list() {
    let page_text = r#"<?php
$id = $_GET['id'] ?? '';
echo $link . $id;
echo $title . trim($_GET['name']);
echo $title . intval($_GET['page']);
$note = array_map('trim', $_POST);
echo $note['name'];
echo implode(', ', array_keys($_GET));
echo implode(', ', array_map('htmlspecialchars', $_GET['tags']));
$tags = array_map(fn ($tag) => '<b>' . trim($tag) . '</b>', $_GET['tags']);
echo implode(', ', $tags);
$tags = array_map(fn ($tag) => '<b>' . htmlspecialchars($tag) . '</b>', $_GET['tags']);
echo implode(', ', $tags);
echo parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH);
"#;
    assert_eq!(
        list_security_checks(page_text),
        [3, 4, 7, 8, 11, 14].map(|check_line| format!("rawHtml:{check_line} PHP echo"))
    );
}
