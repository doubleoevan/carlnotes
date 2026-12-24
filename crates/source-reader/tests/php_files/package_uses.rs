//! Checks the uses of classes and functions from packages outside the selection, which a Tech Stack read returns.

use crate::projects::{COMPOSER_PATH, COMPOSER_TEXT};
use crate::support::{list_package_uses, read_files};

/// Names the file that uses the packages.
const CLIENT_PATH: &str = "app/Services/PriceClient.php";

/// Lists the package uses of one file of an application.
fn list_client_uses(client_text: &str) -> Vec<String> {
    let read_result = read_files(
        "upgrades",
        &[(COMPOSER_PATH, COMPOSER_TEXT), (CLIENT_PATH, client_text)],
    );
    list_package_uses(&read_result, CLIENT_PATH)
}

/// Holds a class that calls a library's client on line 10 and reads the result of the call.
const CLIENT_TEXT: &str = r"<?php
namespace App\Services;

use GuzzleHttp\Client;

class PriceClient {
    public function __construct(private Client $client) {}

    public function read(string $path): string {
        return $this->client->request('GET', $path)->getBody()->getContents();
    }
}
";

#[test]
fn returns_a_use_of_a_library_class() {
    // leave out the calls after the first one, which can belong to a class of another package
    assert_eq!(
        list_client_uses(CLIENT_TEXT),
        [r"GuzzleHttp\Client Client.request:10 x3"]
    );
}

#[test]
fn returns_each_use_with_the_name_of_a_grouped_import() {
    let client_text = "<?php\nnamespace App\\Services;\n\nuse Carbon\\{Carbon as Date, CarbonPeriod};\n\n$start = Date::now();\n$end = Date::now();\n";
    assert_eq!(
        list_client_uses(client_text),
        [r"Carbon\Carbon Date.now:6 x1", r"Carbon\Carbon Date.now:7 x1"]
    );
}

#[test]
fn returns_a_construction_and_a_call_by_the_full_name() {
    let client_text = r"<?php
namespace App\Services;

use Acme\Tax;
use League\Csv\Writer as CsvWriter;

class PriceClient {
    public function write() {
        $rates = new Tax\Rates();
        return [new CsvWriter('a.csv'), \Ramsey\Uuid\Uuid::uuid7(), $rates->find('de')];
    }
}
";
    assert_eq!(
        list_client_uses(client_text),
        [
            r"Acme\Tax\Rates Rates.Rates:9 x1",
            r"League\Csv\Writer CsvWriter.Writer:10 x3",
            r"Ramsey\Uuid\Uuid Uuid.uuid7:10 x3",
            r"Acme\Tax\Rates Rates.find:10 x3"
        ]
    );
}

#[test]
fn returns_a_call_of_a_function_with_a_namespace() {
    let client_text = r"<?php
namespace App\Services;

use GuzzleHttp\Psr7;
use function App\Support\to_cents;
use function GuzzleHttp\Promise\settle as wait;

$body = Psr7\stream_for('a');
$results = wait([$body]);
$cents = to_cents(1);
$rows = collect([\App\Support\to_cents(2)]);
";
    let support_text =
        "<?php\nnamespace App\\Support;\n\nfunction to_cents(int $euros): int { return $euros * 100; }\n";

    // declare `to_cents` in the project. nothing says which package declares `collect`
    let read_result = read_files(
        "upgrades",
        &[
            (COMPOSER_PATH, COMPOSER_TEXT),
            ("app/Support/money.php", support_text),
            (CLIENT_PATH, client_text),
        ],
    );
    assert_eq!(
        list_package_uses(&read_result, CLIENT_PATH),
        [
            r"GuzzleHttp\Psr7\stream_for stream_for.stream_for:8 x1",
            r"GuzzleHttp\Promise\settle wait.settle:9 x1"
        ]
    );
}

#[test]
fn leaves_the_names_of_php_and_of_the_project() {
    let client_text = r"<?php
namespace App\Services;

use Pdo\Mysql;
use Socket\Raw\Factory;

function read(\PDO $pdo, Mysql $mysql, MissingRates $rates, \datetimeimmutable $day) {
    $pdo->query('select 1');
    $mysql->getWarningCount();
    $rates->find('de');
    return json_encode([$day->modify('+1 day'), new \ArrayObject([]), (new Factory())->createServer('a')]);
}
";

    // leave out PHP's own class `Socket`. a package has a namespace of the same name
    assert_eq!(
        list_client_uses(client_text),
        [
            r"Socket\Raw\Factory Factory.Factory:11 x5",
            r"Socket\Raw\Factory Factory.createServer:11 x5"
        ]
    );
}

#[test]
fn returns_no_use_for_a_parent_an_attribute_a_type_a_constant_and_an_inherited_method() {
    let client_text = r"<?php
namespace App\Services;

use GuzzleHttp\Client;
use GuzzleHttp\RequestOptions;
use Symfony\Component\DependencyInjection\Attribute\Autoconfigure;

#[Autoconfigure(public: true)]
class PriceClient extends Client {
    public function read(?Client $other): array {
        $options = [RequestOptions::TIMEOUT => 2];
        return [$this->request('GET', '/', $options), collect($options)->all()];
    }
}
";
    assert_eq!(list_client_uses(client_text), Vec::<String>::new());
}

#[test]
fn names_a_facade_and_the_rows_of_a_package_by_their_own_class() {
    let client_text = r"<?php
namespace App\Services;

use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Facades\Cache;
use Spatie\Permission\Models\Role;

function read(Builder $query) {
    $prices = Cache::remember('prices', 60, $read);
    $page = \Http::get('https://prices.example');
    (new Role())->givePermissionTo('sell');
    $names = Role::where('guard', 'web')->get()->pluck('name');
    return $query->where('a', 1)->paginate();
}
";

    // leave out the later calls on line 12, which run on a query and on its rows. the class of the role is the class of
    // the rows
    assert_eq!(
        list_client_uses(client_text),
        [
            r"Illuminate\Support\Facades\Cache Cache.remember:9 x1",
            r"Illuminate\Support\Facades\Http Http.get:10 x1",
            r"Spatie\Permission\Models\Role Role.Role:11 x2",
            r"Spatie\Permission\Models\Role Role.givePermissionTo:11 x2",
            r"Spatie\Permission\Models\Role Role.where:12 x3",
            r"Illuminate\Database\Eloquent\Builder Builder.where:13 x2",
            r"Illuminate\Database\Eloquent\Builder Builder.paginate:13 x2"
        ]
    );
}

#[test]
fn returns_no_package_use_to_the_other_kinds_and_for_a_template() {
    for inspection_kind in ["performance", "quality", "security"] {
        let read_result = read_files(
            inspection_kind,
            &[(COMPOSER_PATH, COMPOSER_TEXT), (CLIENT_PATH, CLIENT_TEXT)],
        );
        assert!(
            list_package_uses(&read_result, CLIENT_PATH).is_empty(),
            "{inspection_kind}"
        );
    }

    // expect no use from a template, although it names a class too
    let template_path = "resources/views/prices.blade.php";
    let read_result = read_files("upgrades", &[(template_path, "{{ \\Carbon\\Carbon::now() }}\n")]);
    assert!(list_package_uses(&read_result, template_path).is_empty());
}
