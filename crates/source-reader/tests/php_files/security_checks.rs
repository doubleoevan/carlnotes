//! Checks the operations of the Security checks, each with a value that can change and with a literal. The query texts,
//! and the paths with the web addresses, have files of their own.

use source_reader::read_result::SourceCandidate;

use crate::projects::{COMPOSER_PATH, COMPOSER_TEXT, MODEL_FILES, PAGE_PATH};
use crate::support::{find_reading, list_checks, read_files};

/// Stands for the argument of a call.
const ARGUMENT_MARK: &str = "ARGUMENT";

/// Reads one file for a Security inspection and lists its candidates.
pub fn list_security_checks(page_text: &str) -> Vec<String> {
    let source_files = [(COMPOSER_PATH, COMPOSER_TEXT), (PAGE_PATH, page_text)];
    list_checks(&read_files("security", &source_files), PAGE_PATH)
}

/// Reads one file beside the models for a Security inspection and lists its candidates.
pub fn list_security_checks_beside_models(page_text: &str) -> Vec<String> {
    let source_files = [MODEL_FILES.as_slice(), &[(PAGE_PATH, page_text)]].concat();
    list_checks(&read_files("security", &source_files), PAGE_PATH)
}

/// Writes each call with a value that can change and then with a literal, and checks that only the first line yields a
/// candidate of the check.
pub fn assert_call_candidates(check_name: &str, file_head: &str, fixed_argument: &str, call_texts: &[&str]) {
    let mut page_text = format!("{file_head}\n");
    for call_text in call_texts {
        for argument_text in ["$value", fixed_argument] {
            page_text.push_str(&format!("{};\n", call_text.replace(ARGUMENT_MARK, argument_text)));
        }
    }
    let found_checks = list_security_checks(&format!("{page_text}}}\n"));

    // show the code of each candidate, so that a failure names the call
    let page_lines: Vec<&str> = page_text.lines().collect();
    let found_calls: Vec<&str> = found_checks
        .iter()
        .filter_map(|found_check| {
            let line_text = found_check.strip_prefix(check_name)?.strip_prefix(':')?;

            // return the code of the line whose number comes before the observation
            let line_number: usize = line_text.split(' ').next()?.parse().ok()?;
            page_lines.get(line_number - 1).copied()
        })
        .collect();

    // only the first line of each call has the value
    let expected_calls: Vec<String> = call_texts
        .iter()
        .map(|call_text| format!("{};", call_text.replace(ARGUMENT_MARK, "$value")))
        .collect();
    assert_eq!(found_calls, expected_calls);
}

#[test]
fn finds_a_command_that_can_change() {
    let file_head = r"<?php
use Illuminate\Process\Factory;
use Illuminate\Support\Facades\Process;
use Symfony\Component\Process\Process as SymfonyProcess;
use Spatie\Ssh\Ssh;
use phpseclib\Net\SSH2 as OldSSH2;
use phpseclib3\Net\SSH2;
function run(Factory $processes, SSH2 $server, OldSSH2 $old_server, $value) {";
    assert_call_candidates(
        "shellCommand",
        file_head,
        "'ls -l'",
        &[
            "exec(ARGUMENT)",
            "passthru(ARGUMENT)",
            "pcntl_exec(ARGUMENT)",
            "popen(ARGUMENT, 'r')",
            "proc_open(ARGUMENT, [], $pipes)",
            "shell_exec(ARGUMENT)",
            "system(ARGUMENT)",
            "ssh2_exec($session, ARGUMENT)",
            "Process::run(ARGUMENT)",
            "Process::path('/srv')->timeout(9)->start(ARGUMENT)",
            "Process::command(ARGUMENT)->run()",
            "$processes->run(ARGUMENT)",
            "$processes->timeout(9)->run(ARGUMENT)",
            "SymfonyProcess::fromShellCommandline(command: ARGUMENT)",
            "$server->exec(ARGUMENT)",
            "$old_server->exec(ARGUMENT)",
            "Ssh::create('root', 'shop.example.com')->execute(ARGUMENT)",
            "$log = `git log {ARGUMENT}`",
        ],
    );

    // pass a list of arguments, which starts no shell, and an escaped value, which stays one argument. `array_map`
    // gives each parameter the items of a list of its own
    let page_text = r"<?php
use Illuminate\Support\Facades\Process;
function run($value, array $files, int $id) {
    Process::run(['git', 'log', $value]);
    proc_open(['ls', $value], [], $pipes);
    exec('ls ' . escapeshellarg($value));
    exec('ls ' . implode(' ', array_map('escapeshellarg', $files)));
    exec('kill ' . (int) $value);
    exec(sprintf('kill -9 %d', $value));
    exec(sprintf('kill -9 %s', $value));
    exec('kill ' . $id);
    exec($id > 3 ? 'ls' : $value);
    exec(implode(' ', array_map(fn ($tool, $file) => $tool, ['ls', 'du'], $files)));
    exec(implode(' ', array_map(fn ($tool, $file) => $file, ['ls', 'du'], $files)));
    exec(implode(' ', array_map('trim', ['ls', 'du'], $files)));
}
";
    assert_eq!(
        list_security_checks(page_text),
        [
            "shellCommand:10 PHP exec",
            "shellCommand:12 PHP exec",
            "shellCommand:14 PHP exec",
            "shellCommand:15 PHP exec",
        ]
    );
}

#[test]
fn finds_a_command_that_another_call_builds() {
    // pass a text to `Process`, which older versions of Symfony run in a shell, and a last argument to `mail`, which
    // goes to a command
    let page_text = r"<?php
use Symfony\Component\Process\Process;
new Process('git clone ' . $address);
new Process(['git', 'clone', $address]);
new Process($command);
mail('shop@example.com', 'New order', 'Hello', '', '-f' . $_POST['from']);
mail('shop@example.com', 'New order', 'Hello', '', '-f' . $sender);
mail($_POST['to'], $_POST['subject'], $_POST['text']);
";
    assert_eq!(
        list_security_checks(page_text),
        ["shellCommand:3 PHP Process", "shellCommand:6 PHP mail"]
    );
}

#[test]
fn finds_code_that_can_change() {
    let file_head = r"<?php
use Illuminate\Support\Facades\Blade;
use Symfony\Component\ExpressionLanguage\ExpressionLanguage;
use Twig\Environment;
function run(Environment $twig, ExpressionLanguage $language, $value) {";
    assert_call_candidates(
        "dynamicCode",
        file_head,
        "'orders.php'",
        &[
            "eval(ARGUMENT)",
            "create_function('$row', ARGUMENT)",
            "unserialize(ARGUMENT)",
            "include ARGUMENT",
            "require_once 'pages/' . ARGUMENT",
            "Blade::render(ARGUMENT)",
            "Blade::compileString(ARGUMENT)",
            "$twig->createTemplate(ARGUMENT)",
            "$language->evaluate(ARGUMENT)",
        ],
    );

    // only a value of the request matters for the functions that take any data
    let page_text = r"<?php
class Page {
    private const FOLDER = __DIR__ . '/pages';
    public function __construct(private string $folder) {}
    public function show($value, $data) {
        extract($data);
        extract($_GET);
        call_user_func($data);
        call_user_func($_POST['action'], $data);
        unserialize($value, ['allowed_classes' => false]);
        unserialize($value, options: ['allowed_classes' => [Order::class]]);
        unserialize($value, ['max_depth' => 3]);
        include self::FOLDER . '/' . basename($value) . '.php';
        include self::FOLDER . '/orders.php';
        include $this->folder . '/orders.php';
        include $this->folder . '/' . $value;
        include $_SERVER['DOCUMENT_ROOT'] . '/orders.php';
        unserialize($value, ['allowed_classes' => true]);
        unserialize($value, options: ['allowed_classes' => TRUE]);
        assert($value);
        unserialize($value, ['allowed_classes' => false, 'allowed_classes' => true]);
    }
}
";
    assert_eq!(
        list_security_checks(page_text),
        [
            "dynamicCode:7 PHP extract",
            "dynamicCode:9 PHP call_user_func",
            "dynamicCode:12 PHP unserialize",
            "dynamicCode:16 PHP include",
            "dynamicCode:18 PHP unserialize",
            "dynamicCode:19 PHP unserialize",
            "dynamicCode:21 PHP unserialize",
        ]
    );
}

#[test]
fn finds_code_that_the_request_names() {
    let page_text = r"<?php
$action = $_GET['action'];
$action();
$_POST['callback']($id);
$page->$action();
$page->{'show' . $_GET['part']}();
Page::$action();
new $action($id);
maybe_unserialize($_COOKIE['cart']);

// call what the code names itself
$callback();
$page->$method();
new $type($id);
Page::show($action);
maybe_unserialize($settings);
";
    let found_calls = [3, 4, 5, 6, 7, 8].map(|check_line| format!("dynamicCode:{check_line} PHP call_user_func"));
    let found_checks = [
        found_calls.as_slice(),
        &["dynamicCode:9 PHP maybe_unserialize".to_owned()],
    ]
    .concat();
    assert_eq!(list_security_checks(page_text), found_checks);
}

#[test]
fn finds_html_that_can_change() {
    let file_head = r"<?php
use Illuminate\Support\HtmlString;
use Twig\Markup;
function run($value) {";
    assert_call_candidates(
        "rawHtml",
        file_head,
        "'<b>Orders</b>'",
        &["new HtmlString(ARGUMENT)", "new Markup(ARGUMENT, 'UTF-8')"],
    );

    // only a value of the request counts for an `echo`
    let page_text = r#"<?php
use Illuminate\Support\HtmlString;
echo $_GET['name'], '!';
echo "Hello {$_POST['name']}";
print 'Hello ' . $_REQUEST['name'];
echo htmlspecialchars($_GET['name']);
echo '<a href="' . esc_url($_GET['link']) . '">' . esc_html($_GET['name']) . '</a>';
echo (int) $_GET['page'];
echo $name;
new HtmlString(e($name));
new HtmlString('<b>' . e($name) . '</b>');
new HtmlString('<b>' . $name . '</b>');
?>
<h1><?= $_GET['title'] ?></h1>
<h1><?= htmlspecialchars($_GET['title']) ?></h1>
<h1><?= $title ?></h1>
"#;
    assert_eq!(
        list_security_checks(page_text),
        [
            "rawHtml:3 PHP echo",
            "rawHtml:4 PHP echo",
            "rawHtml:5 PHP echo",
            "rawHtml:12 PHP HtmlString",
            "rawHtml:14 PHP echo",
        ]
    );
}

#[test]
fn marks_a_value_that_a_visitor_sent() {
    let page_text = r#"<?php
use Illuminate\Http\Request;
function show(Request $request, $sort) {
    $connection->query('select * from orders order by ' . $sort);
    $connection->query('select * from orders order by ' . $_GET['sort']);
    $connection->query('select * from orders order by ' . $request->input('sort'));
    $connection->query('select * from orders where name = ' . $request->user()->name);
    shell_exec('convert ' . $request->input('file'));
    include $sort . '.php';
    $connection->query('select * from orders order by ' . getenv('HTTP_X_SORT'));
}
"#;
    let source_files = [(COMPOSER_PATH, COMPOSER_TEXT), (PAGE_PATH, page_text)];
    let read_result = read_files("security", &source_files);

    // expect no mark on the row of the signed-in user, which is no value that the visitor sent
    let to_line_and_mark =
        |source_candidate: &SourceCandidate| (source_candidate.line, source_candidate.has_request_data);
    let source_candidates = find_reading(&read_result, PAGE_PATH).candidates.iter();
    let found_marks: Vec<(usize, bool)> = source_candidates.map(to_line_and_mark).collect();
    assert_eq!(
        found_marks,
        [
            (4, false),
            (5, true),
            (6, true),
            (7, false),
            (8, true),
            (9, false),
            (10, true)
        ]
    );
}

#[test]
fn reads_what_other_files_say_about_a_value() {
    let status_text = r"<?php
namespace App\Support;
enum Status: string {
    case Paid = 'paid';
    public const DEFAULT_SORT = 'created_at desc';
    public function sort(): string { return $this === self::Paid ? 'total' : 'id'; }
    public function label(): string { return ucfirst($this->name); }
    public function weight(): int { return 1; }
}
";
    let setting_text = r"<?php
namespace App\Support;
class Setting {
    public readonly int $year;
    private string $table = 'orders';
    protected $sort = 'id';
    public function sortBy($sort) { $this->sort = $sort; }
    public function table() { return $this->table; }
    public function read(string $name) { return $this->values[$name]; }
}
";
    let page_text = r#"<?php
use App\Models\Order;
use App\Support\Setting;
use App\Support\Status;
use Illuminate\Support\Facades\DB;
function run(Status $status, Setting $setting, Order $order) {
    DB::select("select * from orders where status = '{$status->value}'");
    DB::select('select * from orders order by ' . Status::DEFAULT_SORT);
    DB::select('select * from orders order by ' . $status->sort());
    DB::select('select * from orders where weight = ' . $status->weight());
    DB::select('select * from orders where year = ' . $setting->year);
    DB::select('select * from ' . $setting->table());
    DB::select('select * from orders where id = ' . $order->id);
    DB::select('select * from orders where id = ' . $order->getKey());
    DB::select('select * from ' . $order->getTable());
    DB::select('select * from orders where note = ' . $order->note);
    DB::select('select * from orders order by ' . $setting->sort);
    DB::select('select * from orders order by ' . $setting->read('sort'));
    DB::select('select * from ' . config('app.table'));
}
"#;
    let source_files = [
        MODEL_FILES.as_slice(),
        &[
            ("app/Support/Setting.php", setting_text),
            ("app/Support/Status.php", status_text),
            (PAGE_PATH, page_text),
        ],
    ]
    .concat();
    assert_eq!(
        list_checks(&read_files("security", &source_files), PAGE_PATH),
        [
            "rawQuery:16 PHP DB::select",
            "rawQuery:17 PHP DB::select",
            "rawQuery:18 PHP DB::select",
        ]
    );
}

#[test]
fn leaves_out_code_that_sets_up_a_database() {
    for parent_name in [
        r"Illuminate\Database\Migrations\Migration",
        r"Illuminate\Database\Seeder",
        r"Doctrine\Migrations\AbstractMigration",
        r"Phinx\Migration\AbstractMigration",
        r"App\Support\Command",
    ] {
        let page_text = format!(
            "<?php\nuse {parent_name} as Base;\nuse Illuminate\\Support\\Facades\\DB;\nclass Page extends Base {{\n    public function run($table) {{\n        DB::statement(\"drop table {{$table}}\");\n    }}\n}}\n"
        );
        let expected_checks: &[&str] = match parent_name {
            r"App\Support\Command" => &["rawQuery:6 PHP DB::statement"],
            _ => &[],
        };
        assert_eq!(list_security_checks(&page_text), expected_checks, "{parent_name}");
    }
}

#[test]
fn finds_raw_output_in_a_template() {
    let blade_text = r#"<h1>{{ $order->note }}</h1>
<p>{!! $order->note !!}</p>
<p>{!! nl2br(e($order->note)) !!}</p>
<p>{!! '<b>new</b>' !!}</p>
<p>{!! old('note') !!}</p>
{!! $orders->links() !!}
{!! view_render_event('shop.orders.list.before', ['orders' => $orders]) !!}
{!! Form::text('note', $order->note) !!}
{{-- {!! $order->note !!} --}}
<script>const order = {!! json_encode($order) !!}</script>
{!! !empty($note) ? $note : '' !!}
<p>{!! e($order->name) !!} {!! $order->note !!}</p>
<p>{!! e($order->name) !!} {!! e($order->note) !!}</p>
"#;
    let twig_text = r#"<h1>{{ order.note }}</h1>
<p>{{ order.note|raw }}</p>
<p>{{ order.note | markdown | raw }}</p>
<p>{{ order.note|e|raw }}</p>
<p>{{ order.note|striptags('<b>')|raw }}</p>
<p>{{ '<b>new</b>'|raw }}</p>
{# {{ order.note|raw }} #}
{{ form_widget(form)|raw }}
{% autoescape false %}
<p>{{ order.note|striptags|raw }}</p>
<input name="note" value="{{ order.note|striptags|raw }}">
  Note: {{ order.note | striptags() | raw }}
{% set note = order.note|striptags|raw %}
  value="{{ order.note|striptags|raw }}"
<p>{{ order.name|e|raw }} {{ order.note|raw }}</p>
<p>{{ order.name|e|raw }} {{ order.note|e|raw }}</p>
"#;
    let (blade_path, twig_path) = ("resources/views/order.blade.php", "templates/order.html.twig");
    let read_result = read_files("security", &[(blade_path, blade_text), (twig_path, twig_text)]);

    // expect what the rule saw in each candidate, because the Security checks reject one with no observation
    let to_check_text = |check_line| format!("rawHtml:{check_line} template output that is not escaped");
    assert_eq!(list_checks(&read_result, blade_path), [2, 5, 11, 12].map(to_check_text));
    assert_eq!(
        list_checks(&read_result, twig_path),
        [2, 3, 5, 9, 11, 14, 15].map(to_check_text)
    );
}
