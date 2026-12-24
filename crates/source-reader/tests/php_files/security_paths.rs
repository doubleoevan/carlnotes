//! Checks the paths of files and the web addresses that the Security checks read.

use crate::security_checks::{assert_call_candidates, list_security_checks, list_security_checks_beside_models};

#[test]
fn finds_a_path_that_can_change() {
    let file_head = r"<?php
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Storage;
use Illuminate\Contracts\Filesystem\Filesystem as Disk;
use League\Flysystem\FilesystemOperator;
use Symfony\Component\Filesystem\Filesystem;
use Symfony\Component\HttpFoundation\BinaryFileResponse;
function run(
    UploadedFile $photo, Disk $disk, FilesystemOperator $operator, Filesystem $files, $value
) {";
    assert_call_candidates(
        "fileSystemPath",
        file_head,
        "'orders.csv'",
        &[
            "file_get_contents(ARGUMENT)",
            "file_put_contents(storage_path('app/' . ARGUMENT), 'x')",
            "fopen(ARGUMENT, 'r')",
            "readfile('/srv/files/' . ARGUMENT)",
            "unlink(ARGUMENT)",
            "copy(ARGUMENT, '/srv/files/copy')",
            "copy('/srv/files/copy', ARGUMENT)",
            "rename('/srv/files/copy', to: ARGUMENT)",
            "move_uploaded_file($_FILES['photo']['tmp_name'], '/srv/files/' . ARGUMENT)",
            "Storage::get(ARGUMENT)",
            "Storage::disk('s3')->download(ARGUMENT)",
            "File::delete(ARGUMENT)",
            "$disk->put(ARGUMENT, 'x')",
            "$operator->read(ARGUMENT)",
            "$files->dumpFile(ARGUMENT, 'x')",
            "response()->download(ARGUMENT)",
            "response()->file(ARGUMENT)",
            "new BinaryFileResponse(ARGUMENT)",
            "new SplFileObject(ARGUMENT)",
            "$photo->storeAs('photos', ARGUMENT)",
            "request()->file('photo')->storeAs('photos', ARGUMENT)",
        ],
    );

    // use the name that the server gives an uploaded file, and a folder with a fixed file, which comes from the code
    // that made the object
    let page_text = r"<?php
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
class Photos {
    public function __construct(private string $folder) {}
    public function store(Request $request, string $name) {
        $photo = $request->file('photo');
        $photo->store('photos');
        $photo->storeAs('photos', $photo->hashName());
        $photo->storeAs('photos', Str::uuid() . '.' . $photo->extension());
        $photo->storeAs('photos', $photo->getClientOriginalName());
        file_get_contents($photo->getRealPath());
        file_get_contents($this->folder . '/settings.json');
        file_get_contents($this->folder . '/' . $name);
        file_get_contents($this->folder . '/' . basename($name));
        file_get_contents($this->folder . $name);
        file_get_contents('https://api.example.com/orders/' . $name);
        file_put_contents(sys_get_temp_dir() . '/' . uniqid() . '.csv', $name);
        Storage::put('orders/' . $request->integer('id') . '.json', $name);
    }
}
";
    assert_eq!(
        list_security_checks(page_text),
        [
            "fileSystemPath:12 PHP Request->file->storeAs",
            "fileSystemPath:15 PHP file_get_contents",
            "fileSystemPath:17 PHP file_get_contents",
        ]
    );
}

#[test]
fn leaves_out_a_fixed_file_of_a_folder_that_can_change() {
    let page_text = r#"<?php
include $root . '/includes/header.php';
include "$root/includes/header.php";
include $root . 'includes/session.' . $extension;
include $_GET['root'] . '/includes/header.php';
include $root . 'includes/session.' . $_GET['extension'];
include $page . '.php';
include $root . '/pages/' . $page . '.php';
file_put_contents($folder . '/cache/orders.json', '[]');
file_put_contents($folder . '/cache/' . $name, '[]');
"#;
    assert_eq!(
        list_security_checks(page_text),
        [
            "dynamicCode:5 PHP include",
            "dynamicCode:6 PHP include",
            "dynamicCode:7 PHP include",
            "dynamicCode:8 PHP include",
            "fileSystemPath:10 PHP file_put_contents",
        ]
    );
}

#[test]
fn finds_a_file_that_a_visitor_or_a_row_names() {
    // keep the end of an uploaded file's name, as `basename` does. it decides whether the server runs the file
    let page_text = r"<?php
$target = 'uploads/' . basename($_FILES['photo']['name']);
move_uploaded_file($_FILES['photo']['tmp_name'], $target);
move_uploaded_file($_FILES['photo']['tmp_name'], 'uploads/' . (int) $_GET['id'] . '.jpg');
$pdo = new PDO($address);
$photo = $pdo->query('select file_name from photos limit 1')->fetch();
readfile($photo['file_name']);
$photo = $connection->query('select file_name from photos limit 1')->fetchAssoc();
readfile($photo['file_name']);
";
    assert_eq!(
        list_security_checks(page_text),
        [
            "fileSystemPath:3 PHP move_uploaded_file",
            "fileSystemPath:7 PHP readfile",
            "fileSystemPath:9 PHP readfile",
        ]
    );
}

#[test]
fn finds_a_path_of_a_library_that_a_visitor_or_a_row_shapes() {
    // read pictures and archives from paths of the code's own. any other value that can change is left out
    let page_text = r#"<?php
use PhpOffice\PhpSpreadsheet\IOFactory;
$order = App\Models\Order::first();
$archive = new ZipArchive();
$document = new DOMDocument();
getimagesize('photos/' . $_GET['photo']);
imagecreatefromjpeg('photos/' . $order->photo);
imagejpeg($image, 'photos/' . $_FILES['photo']['name']);
$archive->extractTo('files/' . $_POST['folder']);
$document->load('orders/' . $_GET['order'] . '.xml');
new DirectoryIterator('files/' . $_GET['folder']);
IOFactory::load('sheets/' . $_GET['sheet']);
wp_delete_file('files/' . $_POST['file']);

// use paths that are the code's own, the server's or a plain name
getimagesize($path);
getimagesize($_FILES["photo"]["tmp_name"]);
imagecreatefromjpeg('photos/' . basename($order->photo));
imagejpeg($image, $path);
$archive->open($path);
$document->load(__DIR__ . '/orders.xml');
file_get_contents($_FILES["photo"]["tmp_name"]);
"#;
    let found_operations = [
        "6 PHP getimagesize",
        "7 PHP imagecreatefromjpeg",
        "8 PHP imagejpeg",
        "9 PHP ZipArchive->extractTo",
        "10 PHP DOMDocument->load",
        "11 PHP DirectoryIterator",
        "12 PHP IOFactory::load",
        "13 PHP wp_delete_file",
    ];
    assert_eq!(
        list_security_checks_beside_models(page_text),
        found_operations.map(|found_operation| format!("fileSystemPath:{found_operation}"))
    );
}

#[test]
fn finds_an_address_whose_host_can_change() {
    let file_head = r"<?php
use GuzzleHttp\Client;
use GuzzleHttp\Psr7\Request;
use Illuminate\Support\Facades\Http;
use Symfony\Component\HttpClient\HttpClient;
use Symfony\Contracts\HttpClient\HttpClientInterface;
function run(Client $client, HttpClientInterface $http, $handle, $value) {";
    assert_call_candidates(
        "requestUrl",
        file_head,
        "'https://api.example.com'",
        &[
            "Http::get(ARGUMENT)",
            "Http::withToken('x')->timeout(3)->post(url: ARGUMENT)",
            "Http::send('GET', ARGUMENT)",
            "$client->get(ARGUMENT)",
            "$client->request('GET', ARGUMENT)",
            "$client->postAsync(ARGUMENT)",
            "new Request('GET', ARGUMENT)",
            "new SoapClient(ARGUMENT)",
            "$http->request('GET', ARGUMENT)",
            "HttpClient::create()->request('GET', ARGUMENT)",
            "curl_init(ARGUMENT)",
            "curl_setopt($handle, CURLOPT_URL, ARGUMENT)",
            "curl_setopt_array($handle, [CURLOPT_TIMEOUT => 3, CURLOPT_URL => ARGUMENT])",
            "get_headers(ARGUMENT)",
            "wp_remote_get(ARGUMENT)",
            "wp_remote_post(ARGUMENT)",
        ],
    );

    // import the clients of the other frameworks
    let file_head = r"<?php
use Cake\Http\Client as CakeClient;
use CodeIgniter\HTTP\CURLRequest;
use Joomla\CMS\Http\HttpFactory;
use Laminas\Http\Client as LaminasClient;
use OCP\Http\Client\IClientService;
use TYPO3\CMS\Core\Http\RequestFactory;
use WpOrg\Requests\Requests;
use yii\httpclient\Client as YiiClient;
function run(
    CakeClient $cake, CURLRequest $curl, LaminasClient $laminas, IClientService $service, RequestFactory $typo,
    YiiClient $yii, $value
) {";
    assert_call_candidates(
        "requestUrl",
        file_head,
        "'https://api.example.com'",
        &[
            "$cake->post(ARGUMENT)",
            "$curl->request('GET', ARGUMENT)",
            "\\Drupal::httpClient()->get(ARGUMENT)",
            "(new HttpFactory())->getHttp()->get(ARGUMENT)",
            "$laminas->setUri(ARGUMENT)",
            "$service->newClient()->put(ARGUMENT)",
            "$typo->request(ARGUMENT)",
            "Requests::get(ARGUMENT)",
            "$yii->createRequest()->setMethod('GET')->setUrl(ARGUMENT)",
        ],
    );

    // change the path of an address and not its host
    let page_text = r#"<?php
use Illuminate\Support\Facades\Http;
class Rates {
    private const HOST = 'https://rates.example.com';
    private const REGION = 'eu.';
    public function __construct(private string $baseUrl, private string $url) {}
    public function read($id, $host, $handle) {
        Http::get("https://api.example.com/orders/{$id}");
        Http::get("https://{$host}/orders");
        Http::get(self::HOST . '/orders/' . $id);
        Http::get(config('services.rates.url') . '/orders/' . $id);
        Http::get($this->baseUrl . '/orders/' . $id);
        Http::get(rtrim($this->baseUrl, '/') . "/orders/{$id}");
        Http::get($this->url);
        Http::get('/orders/' . $id);
        Http::get('//' . $host);
        Http::get(route('orders.show', $id));
        curl_setopt($handle, CURLOPT_POSTFIELDS, $id);
        file_get_contents('http://' . $host . '/orders');
        wp_safe_remote_get($host);
        Http::get('https://api.example.com' . $id);
        Http::get('https://' . 'api.' . $host . '/orders');
        Http::get('https://' . self::REGION . $host . '/orders');
        Http::get('https://' . self::REGION . 'example.com/orders/' . $id);
    }
}
"#;
    assert_eq!(
        list_security_checks(page_text),
        [
            "requestUrl:9 PHP Http::get",
            "requestUrl:14 PHP Http::get",
            "requestUrl:16 PHP Http::get",
            "requestUrl:19 PHP file_get_contents",
            "requestUrl:21 PHP Http::get",
            "requestUrl:22 PHP Http::get",
            "requestUrl:23 PHP Http::get",
        ]
    );
}

#[test]
fn finds_a_host_that_a_row_holds() {
    let page_text = r#"<?php
use GuzzleHttp\Client;
use Illuminate\Support\Facades\Http;
use Symfony\Component\HttpClient\HttpClient;
$customer = App\Models\Customer::first();
Http::get($customer->site . '/status');
Http::baseUrl($customer->site)->get('/status');
new Client(['timeout' => 5, 'base_uri' => 'https://' . $customer->host]);
HttpClient::create(['base_uri' => $customer->site]);
HttpClient::createForBaseUri($customer->site);
fsockopen('ssl://' . $customer->host, 443);
stream_socket_client("tcp://{$customer->host}:25");

// use a client's address, which is a setting most of the time
Http::baseUrl($url)->get('/status');
new Client(['base_uri' => $url]);
fsockopen($host, 443);
stream_socket_client('unix:///var/run/' . $customer->host);
new Client(['base_uri' => 'https://status.example.com/' . $customer->host]);
"#;
    let found_operations = [
        "6 PHP Http::get",
        "7 PHP Http::baseUrl",
        "8 PHP Client",
        "9 PHP HttpClient::create",
        "10 PHP HttpClient::createForBaseUri",
        "11 PHP fsockopen",
        "12 PHP stream_socket_client",
    ];
    assert_eq!(
        list_security_checks_beside_models(page_text),
        found_operations.map(|found_operation| format!("requestUrl:{found_operation}"))
    );
}

#[test]
fn finds_a_folder_or_a_host_that_a_visitor_chooses() {
    // read the properties of a request, which a visitor sends, and those of the class's own object, which the code sets
    let page_text = r#"<?php
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Storage;
class Sites {
    public function __construct(private string $baseUrl, private string $folder) {}
    public function read(Request $request, $id) {
        Http::get($request->site . '/api/status');
        Http::get("{$request->site}/api/status");
        Http::get(rtrim($request->site, '/') . '/api/status');
        Http::get("https://{$request->site}/api/status");
        Http::get($this->baseUrl . '/api/status');
        Storage::get($request->folder . '/report.pdf');
        Storage::get($this->folder . '/report.pdf');
        include $request->folder . '/config.php';
        include $this->folder . '/config.php';
        curl_init(getenv('HTTP_X_SITE'));
        curl_init(getenv('SITE_ADDRESS'));
    }

    // pass a whole address, which both functions return as it is
    public function call(Request $request, $id) {
        Http::get(url($request->input('site')));
        Http::get(asset($request->input('photo')));
        Http::get(url('/api/orders/' . $id));
        Http::get(url("api/orders/{$id}"));
        Http::get(url($this->baseUrl . '/api/status'));
    }
}
"#;
    assert_eq!(
        list_security_checks(page_text),
        [
            "requestUrl:8 PHP Http::get",
            "requestUrl:9 PHP Http::get",
            "requestUrl:10 PHP Http::get",
            "requestUrl:11 PHP Http::get",
            "fileSystemPath:13 PHP Storage::get",
            "dynamicCode:15 PHP include",
            "requestUrl:17 PHP curl_init",
            "requestUrl:23 PHP Http::get",
            "requestUrl:24 PHP Http::get",
        ]
    );
}

#[test]
fn finds_a_host_after_a_separate_scheme() {
    // write the whole host after the scheme, and relative addresses, which keep the host of their client
    let page_text = r#"<?php
$scheme = is_ssl() ? 'https' : 'http';
file_get_contents("{$scheme}://{$_GET['host']}/orders");
file_get_contents($scheme . '://api.' . $_GET['region'] . '.example.com/orders');
file_get_contents($scheme . '://api.example.com/orders/' . $_GET['id']);
curl_init(SCHEME . '://' . $_GET['host']);
curl_init(SCHEME . '://api.example.com/orders/' . $_GET['id']);
$client = new GuzzleHttp\Client();
$client->get('orders' . $_GET['id']);
"#;
    assert_eq!(
        list_security_checks(page_text),
        [
            "requestUrl:3 PHP file_get_contents",
            "requestUrl:4 PHP file_get_contents",
            "requestUrl:6 PHP curl_init",
        ]
    );
}
