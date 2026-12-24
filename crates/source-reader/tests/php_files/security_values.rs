//! Checks what makes a value safe for a Security check, what undoes it and what passes a value on.

use crate::projects::{COMPOSER_PATH, COMPOSER_TEXT, MODEL_FILES, PAGE_PATH};
use crate::support::{list_checks, read_files};

/// Checks that each line that ends in `//` and the name of a check gives that candidate, and that no other line gives one.
fn check_marked_lines(page_text: &str) {
    let source_files = [MODEL_FILES.as_slice(), &[(PAGE_PATH, page_text)]].concat();
    let found_checks = list_checks(&read_files("security", &source_files), PAGE_PATH);
    let found_lines: Vec<&str> = found_checks
        .iter()
        .filter_map(|found_check| found_check.split(' ').next())
        .collect();

    // read the marks
    let numbered_lines = page_text.lines().zip(1..);
    let marked_lines: Vec<String> = numbered_lines
        .filter_map(|(line_text, line_number)| {
            let (_, check_name) = line_text.rsplit_once("; // ")?;
            Some(format!("{check_name}:{line_number}"))
        })
        .collect();

    // expect a candidate on each marked line and on no other
    assert_eq!(found_lines, marked_lines);
}

#[test]
fn counts_what_another_server_or_a_store_sends() {
    check_marked_lines(
        r#"<?php
use GuzzleHttp\Client;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\HtmlString;
function save(PDO $store) {
    $client = new Client(['base_uri' => 'https://api.example.com']);
    $response = $client->get('/users/1');
    $user = json_decode($response->getBody(), true);
    $store->query("INSERT INTO users (name) VALUES ('" . $user['name'] . "')"); // rawQuery
    exec('convert ' . $user['avatar'] . ' out.png'); // shellCommand
    unlink($user['file']); // fileSystemPath
    Http::get($user['next']); // requestUrl
    new HtmlString($user['bio']); // rawHtml
    foreach ($user['notes'] as $note) {
        new HtmlString($note); // rawHtml
    }
    $redis = new Redis();
    $job = json_decode($redis->lPop('jobs'), true);
    exec('convert ' . $job['path']); // shellCommand
    exec('convert ' . escapeshellarg($job['path']));
    exec('convert ' . json_decode('"photo.png"'));
}
"#,
    );
}

#[test]
fn counts_a_decoded_value_as_unsafe() {
    check_marked_lines(
        r#"<?php
echo htmlspecialchars_decode(htmlspecialchars($_GET['name'])); // rawHtml
echo html_entity_decode(htmlentities($_GET['name'])); // rawHtml
echo trim(rawurldecode(urlencode($_GET['name']))); // rawHtml
echo htmlspecialchars(urldecode($_GET['name']));
echo stripslashes(htmlspecialchars($_GET['name']));
unlink('/srv/files/' . urldecode(basename($_GET['file']))); // fileSystemPath
unlink('/srv/files/' . basename(urldecode($_GET['file'])));
include '/srv/pages/' . base64_decode(basename($_GET['page'])) . '.php'; // dynamicCode
exec('ls ' . iconv('UTF-8', 'GBK', escapeshellarg($_GET['folder']))); // shellCommand
$name = mb_convert_encoding(mysqli_real_escape_string($store, $_GET['name']), 'UTF-8', 'GBK');
mysqli_query($store, "select * from orders where name = '$name'"); // rawQuery
$name = stripslashes(mysqli_real_escape_string($store, $_GET['name']));
mysqli_query($store, "select * from orders where name = '$name'"); // rawQuery
"#,
    );
}

#[test]
fn waits_for_the_constants_of_a_returned_value() {
    // declare `Zoo` after the class that names its constant
    check_marked_lines(
        r#"<?php
class Orders {
    const TABLE = 'orders';
    const TOOL = '/usr/bin/print';
    private $table = self::TABLE;
    private $tables = ['items' => self::TABLE . '_items', 'animals' => Zoo::TABLE];
    private $folder = Zoo::FOLDER;
    function __construct(private PDO $store, string $folder) { $this->folder = $folder; }
    function command(string $file) { return self::TOOL . ' ' . $file; }
    function query() { return 'SELECT * FROM ' . self::TABLE . ' JOIN ' . Zoo::TABLE; }
    function itemQuery() { return "SELECT * FROM {$this->table} JOIN {$this->tables['items']}"; }
    function folderQuery() { return "SELECT * FROM {$this->folder}"; }
    function read(string $file) {
        exec($this->command($file)); // shellCommand
        $this->store->query($this->query());
        $this->store->query($this->itemQuery());
        $this->store->query($this->folderQuery()); // rawQuery
        $this->store->query("SELECT * FROM {$this->tables['animals']}");
    }
}
class Zoo {
    const TABLE = 'animals';
    const FOLDER = 'zoo';
}
"#,
    );
}

#[test]
fn reads_the_end_of_a_long_returned_text() {
    // join 40 constants of 120 bytes, which are longer than the text that a lookup keeps
    let table_name = "a".repeat(120);
    let table_names = ["self::TABLE"; 40].join(" . ");
    check_marked_lines(&format!(
        r"<?php
class Orders {{
    const TABLE = '{table_name}';
    function fixedQuery() {{ return {table_names}; }}
    function namedQuery(string $name) {{ return {table_names} . $name; }}
    function read(PDO $store, string $name) {{
        $store->query($this->fixedQuery());
        $store->query($this->namedQuery($name)); // rawQuery
    }}
}}
"
    ));
}

#[test]
fn keeps_request_data_beside_other_values_of_a_text() {
    check_marked_lines(
        r#"<?php
use Illuminate\Http\Request;
use Illuminate\Http\Response;
function show(Request $request, string $category, $folder, App\Models\Order $order) {
    $words = $request->query->get('words');
    new Response("<p>No results for $words in $category</p>"); // rawHtml
    $html = "<h1>$category</h1>";
    $html .= $order->note;
    response($html); // rawHtml
    response("<h1>$category</h1>");
    mail('shop@example.com', 'Hi', 'Hello', '', $folder . ' -f' . $request->input('from')); // shellCommand
    call_user_func($category . $request->input('action')); // dynamicCode
    imagecreatefromjpeg($folder . $request->input('file')); // fileSystemPath
}
"#,
    );
}

#[test]
fn follows_request_data_through_a_sum_of_lists() {
    check_marked_lines(
        r#"<?php
use Illuminate\Http\Request;
class Search {
    const DEFAULTS = ['sort' => 'id'];
    function run(Request $request, PDO $store) {
        $input = $_GET + $_POST;
        $store->query("select * from orders where name = '" . $input['name'] . "'"); // rawQuery
        echo $input['name']; // rawHtml
        $options = ['sort' => 'id'];
        $options += $_POST;
        $store->query('select * from orders order by ' . $options['order']); // rawQuery
        $options = $request->all() + self::DEFAULTS;
        exec('sort ' . $options['file']); // shellCommand

        // add numbers, whose sum is a number
        $store->query('select * from orders limit ' . ($_GET['page'] + $_GET['size']));
        $store->query('select * from orders limit ' . ($_GET['page'] + 1));
        echo $_GET['page'] + $_GET['size'];
        echo $_GET['page'] + 1, ' of ', $_GET['page'] + 10;
    }
}
"#,
    );
}

#[test]
fn finds_a_stored_host_that_a_function_trims() {
    check_marked_lines(
        r#"<?php
use GuzzleHttp\Client;
use Illuminate\Support\Facades\Http;
function send(App\Models\Order $order, Client $client) {
    Http::get(rtrim($order->webhook, '/') . '/events'); // requestUrl
    $address = rtrim($order->webhook, '/');
    Http::post("$address/events"); // requestUrl
    $client->request('POST', rtrim($order->webhook, '/') . '/events'); // requestUrl
    new Client(['base_uri' => rtrim($order->webhook, '/') . '/']); // requestUrl
    Http::get('https://' . trim($order->host) . '/events'); // requestUrl
    Http::get('https://' . parse_url($order->webhook, PHP_URL_HOST) . '/icon.png'); // requestUrl
    Http::get(rtrim(config('shop.address'), '/') . '/events');
}
"#,
    );
}

#[test]
fn finds_a_requested_host_in_a_call_that_reads_a_path() {
    check_marked_lines(
        r#"<?php
$scheme = is_ssl() ? 'https' : 'http';
include $scheme . '://' . $_GET['host'] . '/header.php'; // dynamicCode
require_once "http://{$_GET['host']}/header.php"; // dynamicCode
include 'https://example.com/' . basename($_GET['page']) . '.php';
parse_ini_file($scheme . '://' . $_GET['host'] . '/shop.ini'); // requestUrl
imagecreatefromjpeg('https://' . $_GET['host'] . '/photo.jpg'); // requestUrl
$page = new DOMDocument();
$page->load("http://{$_GET['host']}/feed.xml"); // requestUrl
new SplFileObject("http://{$_GET['host']}/orders.csv"); // requestUrl
curl_init('http' . (empty($_SERVER['HTTPS']) ? '' : 's') . '://' . $_SERVER['HTTP_HOST'] . '/cron.php'); // requestUrl
curl_init('http' . (empty($_SERVER['HTTPS']) ? '' : 's') . '://example.com/cron.php');
"#,
    );
}

#[test]
fn finds_code_that_a_part_of_the_request_names() {
    check_marked_lines(
        r#"<?php
list($class, $method) = explode('/', $_GET['route']);
$page = new $class(); // dynamicCode
$page->$method(); // dynamicCode
$controller = ucfirst($_GET['page']) . 'Controller';
new $controller(); // dynamicCode
$callback = strtolower($_GET['callback']);
$callback($_GET['name']); // dynamicCode
$callback = $_GET['order'] === 'up' ? 'sort' : 'rsort';
$callback($rows);
"#,
    );
}

#[test]
fn keeps_an_escape_to_the_place_that_it_is_made_for() {
    check_marked_lines(
        r#"<?php
call_user_func(sanitize_key($_POST['callback']), $_POST['note']); // dynamicCode
call_user_func(basename($_POST['callback'])); // dynamicCode
include '/srv/pages/' . sanitize_key($_POST['page']) . '.php';
mail('shop@example.com', 'Hi', 'Hello', '', '-f' . escapeshellarg($_POST['from'])); // shellCommand
mail('shop@example.com', 'Hi', 'Hello', '', '-f' . escapeshellcmd($_POST['from'])); // shellCommand
exec('tar -cf backup.tar ' . escapeshellcmd($_GET['files'])); // shellCommand
exec('tar -cf backup.tar ' . escapeshellarg($_GET['files']));
$path = pathinfo($_GET['photo']);
unlink($path['dirname'] . '/' . $path['filename'] . '-small.jpg'); // fileSystemPath
unlink('/srv/photos/' . $path['filename'] . '-small.jpg');
readfile('/srv/photos/' . pathinfo($_GET['photo'], PATHINFO_DIRNAME) . '/cover.jpg'); // fileSystemPath
readfile('/srv/photos/' . pathinfo($_GET['photo'], PATHINFO_BASENAME));
echo filter_var($_GET['name']); // rawHtml
echo '<a href="' . filter_var($_GET['link'], FILTER_VALIDATE_URL) . '">'; // rawHtml
echo filter_var($_GET['name'], FILTER_SANITIZE_SPECIAL_CHARS);
echo filter_var($_GET['page'], FILTER_VALIDATE_INT);
echo filter_var($_GET['page'], FILTER_VALIDATE_INT, ['options' => ['default' => $_GET['first']]]); // rawHtml
echo filter_var($_GET['page'], FILTER_VALIDATE_INT, ['options' => $_GET['options']]); // rawHtml
echo filter_var($_GET['page'], FILTER_VALIDATE_INT, ['options' => ['default' => 1, 'min_range' => 1]]);
function listOrders($first, int $second, $filter_options) {
    $page = filter_input(INPUT_GET, 'page', FILTER_VALIDATE_INT, ['options' => ['default' => $first]]);
    DB::select("select * from orders limit 20 offset $page"); // rawQuery
    $page = filter_input(INPUT_GET, 'page', FILTER_VALIDATE_INT, ['options' => ['default' => $second]]);
    DB::select("select * from orders limit 20 offset $page");
    $page = filter_input(INPUT_GET, 'page', FILTER_VALIDATE_INT, ['options' => ['min_range' => $first]]);
    DB::select("select * from orders limit 20 offset $page");
    $page = filter_input(INPUT_GET, 'page', FILTER_VALIDATE_INT, $filter_options);
    DB::select("select * from orders limit 20 offset $page");
    $page = filter_var($first, FILTER_VALIDATE_INT, FILTER_NULL_ON_FAILURE);
    DB::select("select * from orders limit 20 offset $page");
}
"#,
    );
}

#[test]
fn counts_a_value_for_its_place_in_a_page() {
    check_marked_lines(
        r#"<h1>Orders</h1>
<script>const filter = <?= json_encode($_GET['filter']) ?>;</script>
<?php
echo json_encode($_GET['name']); // rawHtml
echo '<p data-name="', wp_json_encode($_GET['name']), '"></p>'; // rawHtml
echo '<script>const name = ' . json_encode($_GET['name']) . ';</script>';
echo json_encode($_GET['name'], JSON_HEX_TAG | JSON_HEX_APOS);
echo '<p>' . strip_tags($_GET['name']) . '</p>';
echo '<input value="' . strip_tags($_GET['name']) . '">'; // rawHtml
$name = wp_kses_post($_GET['name']);
echo "<input title='$name'>"; // rawHtml
echo "<p>$name</p>";
"#,
    );

    // expect a page for JSON whose type the file does not send, because PHP sends the type of a page
    check_marked_lines("<?php\necho json_encode($_GET['name']); // rawHtml\n");
    check_marked_lines(
        "<?php\nheader('Content-Type: application/json');\necho json_encode(['</p>', $_GET['name']]);\n",
    );
}

#[test]
fn counts_a_property_that_other_code_can_write() {
    check_marked_lines(
        r#"<?php
use App\Models\Order;
use Livewire\Component;
class OrderSearch extends Component {
    public $search = '';
    public int $page = 1;
    private $state = 'open';
    public function render() {
        Order::whereRaw("name like '%{$this->search}%'")->limit(20)->get(); // rawQuery
        Order::whereRaw("state = '{$this->state}'")->limit(20)->get();
        Order::whereRaw("page = {$this->page}")->limit(20)->get();
    }
}
class Tool {
    public static $folder = '/tmp';
    public $shape = 'square';
    public $size = 'small';
    public readonly string $name;
    public private(set) string $shell = 'bash';
    protected $user = 'nobody';
    protected $command = 'ls';
    public function __construct() { $this->name = 'ls'; }
    public function withCommand($command) {
        $tool = clone $this;
        $tool->command = $command;
        return $tool;
    }
    public function run() {
        exec('ls ' . self::$folder); // shellCommand
        exec($this->command); // shellCommand
        exec("su {$this->user}");
        exec($this->name);
        exec($this->shell);
        exec("draw {$this->shape}"); // shellCommand
        exec("draw {$this->size}");
    }
}
class Settings {
    private $command = 'ls';
    public function __construct(array $options) {
        foreach ($options as $name => $value) { $this->$name = $value; }
    }
    public function run() {
        exec($this->command); // shellCommand
    }
}
class Shell {
    public static function create($command) {
        $shell = new self();
        $shell->command = $command;
        return $shell;
    }
    public function run() {
        exec($this->command); // shellCommand
        exec($this->folder);
    }
    private $command = 'ls';
    private $folder = '/tmp';
}
function run(Tool $tool, $settings) {
    Tool::$folder = $settings['folder'];
    $tool->shape = $settings['shape'];
    $tool->size = 'large';
    $settings->user = $settings['user'];
    $settings->shell = $settings['shell'];
    exec('ls ' . $tool::$folder); // shellCommand
    exec($tool->name);
    exec($tool->size);
}
"#,
    );

    // expect the same for a property that another file sets, no matter which file comes first
    let class_text = r#"<?php
class Tool {
    public $size = 'small';
    public $shape = 'square';
    function run() {
        exec("draw {$this->size}");
        exec("draw {$this->shape}");
    }
}
"#;
    let change_text = r#"<?php
$first = 1;
function change($tool, $size) {
    $tool->first = $first;
    $tool->shape = $size;
}
"#;
    for (class_path, change_path) in [("a.php", "b.php"), ("b.php", "a.php")] {
        let source_files = [(class_path, class_text), (change_path, change_text)];
        let found_checks = list_checks(&read_files("security", &source_files), class_path);
        assert_eq!(found_checks, ["shellCommand:7 PHP exec"]);
    }
}

#[test]
fn reads_every_part_of_a_long_value() {
    let count_checks = |page_text: String| {
        let page_text = format!("<?php\n{page_text}\n");
        let source_files = [(COMPOSER_PATH, COMPOSER_TEXT), (PAGE_PATH, page_text.as_str())];
        list_checks(&read_files("security", &source_files), PAGE_PATH).len()
    };

    // expect a candidate only if one of the parts can change, no matter how many a text has
    let folder_names = "TOOL_FOLDER . ".repeat(300);
    assert_eq!(count_checks(format!("exec({folder_names}'run');")), 0);
    assert_eq!(count_checks(format!("exec({folder_names}$name);")), 1);

    // build a whole page in one text, as an old script does. the search for request data reads only the last parts. a
    // page that starts with html is request data as a whole
    let count_page_checks = |part_count: usize| {
        let later_parts = " . '<b>' . $title . '</b>'".repeat(part_count);
        ["Orders", "<h1>"].map(|first_text| count_checks(format!("echo '{first_text}' . $_GET['name']{later_parts};")))
    };
    assert_eq!([20, 200].map(count_page_checks), [[1, 1], [0, 1]]);

    // give the host of an address many parts. it ends at a slash, and any later part counts if the reader finds no
    // slash in time
    let count_address_checks = |part_count: usize| {
        let host_parts = "HOST . ".repeat(part_count);
        count_checks(format!(
            "const HOST = 'shop-';\ncurl_init('https://' . {host_parts}'example.com/orders/' . $id);"
        ))
    };
    assert_eq!([2, 10].map(count_address_checks), [0, 1]);
}
