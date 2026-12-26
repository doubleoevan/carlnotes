//! Checks the queries in loops and the reads with no limit of Laravel models, and of code that writes its own SQL.

use crate::projects::{COMPOSER_PATH, COMPOSER_TEXT, MODEL_FILES, PAGE_PATH, list_page_checks, read_beside_models};
use crate::support::{list_checks, read_files, read_selected};

#[test]
fn finds_a_lazy_relation_in_a_loop() {
    let page_text = r"<?php
use App\Models\Order;

$orders = Order::latest()->limit(50)->get();
foreach ($orders as $order) {
    echo $order->customer->name, $order->customer->email, $order->status;
    foreach ($order->items as $item) {
        echo $item->product->name;
    }
}
$orders->each(fn ($order) => $order->customer->name);
$names = $orders->map(function ($order) {
    return $order->customer->name;
});
array_map(fn (Order $order) => $order->customer->name, $orders);
echo $orders->first()->customer->name;
array_map(fn ($id, $order) => $order->items, $ids, $orders->all());
array_map(
    fn ($order) => array_map(fn ($item) => $item->product->name, $order->items->all()),
    Order::with('items')->limit(50)->get()->all(),
);
";
    assert_eq!(
        list_page_checks(page_text),
        [
            "loopQuery:6 PHP Order->customer",
            "loopQuery:7 PHP Order->items",
            "loopQuery:8 PHP Item->product",
            "loopQuery:11 PHP Order->customer",
            "loopQuery:13 PHP Order->customer",
            "loopQuery:15 PHP Order->customer",
            "loopQuery:17 PHP Order->items",
            "loopQuery:19 PHP Item->product",
        ]
    );
}

#[test]
fn leaves_out_a_relation_that_is_loaded() {
    let page_text = r"<?php
use App\Models\Order;

foreach (Order::with('customer')->limit(50)->get() as $order) {
    echo $order->customer->name;
    echo $order->items->count();
}
foreach (Order::with(['customer' => fn ($query) => $query->select('id')])->limit(50)->get() as $order) {
    echo $order->customer->name;
}
foreach (Order::with('items.product')->limit(50)->get() as $order) {
    foreach ($order->items as $item) {
        echo $item->product->name;
    }
}
$orders = Order::limit(50)->get();
$orders->load('customer');
foreach ($orders as $order) {
    echo $order->customer->name;
}
foreach (Order::limit(50)->get()->loadMissing('customer') as $order) {
    echo $order->customer->name;
}
foreach (Order::limit(50)->get()->fresh(['customer']) as $order) {
    echo $order->customer->name;
}
foreach (Order::withCount('items')->limit(50)->get() as $order) {
    echo $order->items_count;
}
foreach (Order::with($relations)->limit(50)->get() as $order) {
    echo $order->customer->name;
}
";
    assert_eq!(list_page_checks(page_text), ["loopQuery:6 PHP Order->items"]);
}

#[test]
fn leaves_out_the_relations_that_a_model_always_loads() {
    let ticket_text = r"<?php
namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class Ticket extends Model {
    protected $with = ['customer'];
    public function customer() { return $this->belongsTo(Customer::class); }
    public function items() { return $this->hasMany(Item::class); }
}
";
    let page_text = r"<?php
use App\Models\Ticket;

foreach (Ticket::limit(50)->get() as $ticket) {
    echo $ticket->customer->name;
    echo $ticket->items->count();
}
";
    let read_result = read_beside_models(&[("app/Models/Ticket.php", ticket_text), (PAGE_PATH, page_text)]);
    assert_eq!(list_checks(&read_result, PAGE_PATH), ["loopQuery:6 PHP Ticket->items"]);
}

#[test]
fn leaves_out_the_relations_that_a_project_always_loads() {
    let provider_text = r"<?php
namespace App\Providers;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Support\ServiceProvider;

class AppServiceProvider extends ServiceProvider {
    public function boot(): void { Model::automaticallyEagerLoadRelationships(); }
}
";
    let page_text = r"<?php
use App\Models\Order;

foreach (Order::limit(50)->get() as $order) {
    echo $order->customer->name;
    echo Order::find($order->parent_id)->status;
}
";
    let read_result = read_beside_models(&[
        ("app/Providers/AppServiceProvider.php", provider_text),
        (PAGE_PATH, page_text),
    ]);
    assert_eq!(list_checks(&read_result, PAGE_PATH), ["loopQuery:6 PHP Order::find"]);
}

#[test]
fn finds_the_queries_and_the_writes_of_a_loop() {
    let page_text = r"<?php
use App\Models\{Customer, Order};
use Illuminate\Support\Facades\{Cache, DB, Http};

foreach ($ids as $id) {
    $order = Order::find($id);
    $order->update(['status' => 'paid']);
    $order->save();
    $order->items()->count();
    $customer = Customer::where('order_id', $id)->first();
    DB::table('logs')->insert(['order_id' => $id]);
    DB::select('select * from orders where id = ?', [$id]);
    DB::transaction(function () use ($order) { $order->delete(); });
    Http::get($url);
    Cache::get($id);
    $request->get('page');
    $rows = $collection->all();
}
for ($page = 0; $page < 10; $page++) {
    $rows = Order::forPage($page, 100)->get();
    foreach ($rows as $row) { echo $row->status; }
    $first = Order::where('page', $page)->first();
}
collect($ids)->each(function ($id) { Order::destroy($id); });
Order::whereIn('id', $ids)->update(['status' => 'open']);
foreach ($ids as $id) { $order = Order::firstOrNew(['id' => $id]); $row = Order::make(['id' => $id]); }
";
    assert_eq!(
        list_page_checks(page_text),
        [
            "loopQuery:6 PHP Order::find",
            "loopQuery:7 PHP Order->update",
            "loopQuery:8 PHP Order->save",
            "loopQuery:9 PHP Order->items->count",
            "loopQuery:10 PHP Customer::where->first",
            "loopQuery:11 PHP DB::table->insert",
            "loopQuery:12 PHP DB::select",
            "loopQuery:13 PHP Order->delete",
            "blockingRequest:14 PHP Http::get",
            "loopQuery:22 PHP Order::where->first",
            "loopQuery:24 PHP Order::destroy",
            "loopQuery:26 PHP Order::firstOrNew",
        ]
    );
}

#[test]
fn reads_batches_and_finds_a_relation_behind_a_cursor() {
    let page_text = r"<?php
use App\Models\Order;

foreach (Order::with('customer')->lazy() as $order) { echo $order->customer->name; }
foreach (Order::lazyById(200) as $order) { echo $order->status; }
foreach (Order::with('customer')->cursor() as $order) { echo $order->customer->name; }
";
    assert_eq!(list_page_checks(page_text), ["loopQuery:6 PHP Order->customer"]);
}

#[test]
fn finds_a_read_with_no_limit() {
    let page_text = r"<?php
use App\Models\Order;
use Illuminate\Support\Facades\DB;

Order::all();
Order::where('status', 'open')->get();
Order::with('items')->orderBy('id')->get();
DB::table('orders')->get();
Order::limit(50)->get();
Order::take(50)->get();
Order::query()->forPage(2, 50)->get();
Order::first();
Order::paginate();
Order::where('status', 'open')->simplePaginate(20);
Order::cursorPaginate(20);
Order::whereIn('id', $ids)->get();
Order::pluck('id');
Order::where('status', 'open')->count();
$order->items()->get();
$orders = Order::limit(50)->get();
$orders->get($id);
$orders->all();
$query = Order::query();
$query->limit(10);
$query->get();
Order::when($paid, fn ($query) => $query->limit(10))->get();
";
    assert_eq!(
        list_page_checks(page_text),
        [
            "unboundedRead:5 PHP Order::all",
            "unboundedRead:6 PHP Order::where->get",
            "unboundedRead:7 PHP Order::with->orderBy->get",
            "unboundedRead:8 PHP DB::table->get",
        ]
    );
}

#[test]
fn follows_a_scope_and_a_method_of_the_project() {
    let ticket_text = r"<?php
namespace App\Models;

use Illuminate\Database\Eloquent\Attributes\Scope;
use Illuminate\Database\Eloquent\Model;

class Ticket extends Model {
    public function customer() { return $this->belongsTo(Customer::class); }
    public function scopeWithCustomer($query) { return $query->with('customer'); }
    public function scopeNewest($query): void { $query->with('customer')->limit(20); }
    #[Scope]
    protected function loaded($query): void { $query->with('customer'); }
    public static function open() { return static::where('open', true)->limit(20)->get(); }
    public static function closed() { return self::where('open', false)->get(); }
}
";
    let page_text = r"<?php
use App\Models\Ticket;

foreach (Ticket::withCustomer()->limit(20)->get() as $ticket) { echo $ticket->customer->name; }
foreach (Ticket::newest()->get() as $ticket) { echo $ticket->customer->name; }
foreach (Ticket::where('open', true)->loaded()->limit(20)->get() as $ticket) { echo $ticket->customer->name; }
foreach (Ticket::open() as $ticket) { echo $ticket->customer->name; }
";
    let read_result = read_beside_models(&[("app/Models/Ticket.php", ticket_text), (PAGE_PATH, page_text)]);
    assert_eq!(
        list_checks(&read_result, PAGE_PATH),
        ["loopQuery:7 PHP Ticket->customer"]
    );
    assert_eq!(
        list_checks(&read_result, "app/Models/Ticket.php"),
        ["unboundedRead:14 PHP Ticket::where->get"]
    );
}

#[test]
fn reads_the_text_of_a_query() {
    let page_text = r#"<?php
use Doctrine\DBAL\Connection;

$pdo = new PDO($dsn);
$pdo->query('SELECT * FROM users')->fetchAll();
$pdo->query('SELECT * FROM users LIMIT 20')->fetchAll();
$pdo->query("SELECT count(*) FROM users WHERE city = '$city'")->fetchColumn();
$statement = $pdo->prepare('SELECT * FROM users WHERE city = ?');
$statement->execute([$city]);
$by_key = $pdo->prepare('SELECT * FROM users u WHERE u.id = :id');
foreach ($ids as $id) {
    $by_key->execute(['id' => $id]);
    $pdo->exec('UPDATE users SET seen = 1 WHERE id = ' . (int) $id);
}
$rows = mysqli_query($db, 'SELECT * FROM orders');
while ($row = mysqli_fetch_assoc($rows)) {
    mysqli_query($db, 'SELECT * FROM items WHERE order_id = ' . intval($row['id']) . ' LIMIT 5');
}
$mysqli = new mysqli($host);
$mysqli->query('SELECT name FROM customers ORDER BY name');
function list_users(Connection $connection) {
    $connection->fetchAllAssociative('SELECT * FROM users');
    $connection->fetchAllAssociative('SELECT * FROM users LIMIT 10');
    $connection->executeQuery('SELECT * FROM users')->fetchAllAssociative();
    $connection->fetchOne('SELECT name FROM users');
}
"#;
    assert_eq!(
        list_page_checks(page_text),
        [
            "unboundedRead:5 PHP PDO->query",
            "unboundedRead:9 PHP PDO->prepare->execute",
            "loopQuery:12 PHP PDO->prepare->execute",
            "loopQuery:13 PHP PDO->exec",
            "unboundedRead:15 PHP mysqli_query",
            "loopQuery:17 PHP mysqli_query",
            "unboundedRead:20 PHP mysqli->query",
            "unboundedRead:22 PHP Connection->fetchAllAssociative",
            "unboundedRead:24 PHP Connection->executeQuery",
        ]
    );
}

#[test]
fn reads_the_text_of_a_query_on_an_object_with_no_declaration() {
    // set the connection in another file, so only the text says that the call reaches a database
    let page_text = r#"<?php
$connection->query('SELECT * FROM orders ORDER BY id');
$connection->query('SELECT * FROM orders LIMIT 20');
$connection->query('SELECT * FROM orders WHERE city = ' . $city);
$text = 'SELECT * FROM orders';
$text .= ' WHERE city = ' . $city;
$connection->query($text);
$text = 'SELECT * FROM orders' . $order;
$connection->query($text);
foreach ($ids as $id) {
    $connection->query("SELECT name FROM customers WHERE order_id = $id")->fetch_assoc();
    $connection->prepare('UPDATE orders SET seen = 1 WHERE id = ?');
    run_query('UPDATE orders SET seen = 1 WHERE id = ' . (int) $id);
    $log->info("Delete file from import $id");
}
$connection->getAll('SELECT * FROM orders');
$text = 'SELECT * FROM orders';
if ($city) {
    $text .= ' WHERE city = ' . $city;
}
$text .= ' ORDER BY id';
$connection->query($text);
foreach ($ids as $id) {
    $connection->query($text);
}
"#;
    assert_eq!(
        list_page_checks(page_text),
        [
            "unboundedRead:2 PHP query",
            "unboundedRead:9 PHP query",
            "loopQuery:11 PHP query",
            "loopQuery:13 PHP run_query",
            "unboundedRead:16 PHP getAll",
            "loopQuery:24 PHP query",
        ]
    );
}

#[test]
fn reads_the_queries_of_wordpress() {
    let page_text = r#"<?php
function shop_orders() {
    global $wpdb;
    $wpdb->get_results("SELECT * FROM {$wpdb->prefix}orders");
    $wpdb->get_results("SELECT * FROM {$wpdb->prefix}orders LIMIT 50");
    $wpdb->get_results($wpdb->prepare("SELECT * FROM {$wpdb->prefix}orders WHERE city = %s", $city));
    $wpdb->get_row($wpdb->prepare("SELECT * FROM {$wpdb->prefix}orders WHERE city = %s", $city));
    $wpdb->get_var("SELECT name FROM {$wpdb->prefix}orders");
    foreach ($ids as $id) {
        $wpdb->update($wpdb->prefix . 'orders', ['sent' => 1], ['id' => $id]);
        get_post_meta($id, 'color', true);
    }
}
"#;
    let source_files = [("wp-content/plugins/shop/shop.php", page_text)];
    assert_eq!(
        list_checks(&read_files("performance", &source_files), source_files[0].0),
        [
            "unboundedRead:4 PHP wpdb->get_results",
            "unboundedRead:6 PHP wpdb->get_results",
            "loopQuery:10 PHP wpdb->update",
        ]
    );
}

#[test]
fn leaves_out_seeders_and_migrations() {
    let seeder_text = r"<?php
namespace Database\Seeders;

use App\Models\Order;
use Illuminate\Database\Seeder;

class OrderSeeder extends Seeder {
    public function run(): void { foreach (range(1, $count) as $number) { Order::create(['number' => $number]); } }
}
";
    let factory_text = r"<?php
namespace Database\Factories;

use App\Models\Customer;
use Illuminate\Database\Eloquent\Factories\Factory;

class OrderFactory extends Factory {
    public function definition(): array { return ['customer_id' => Customer::all()->random()->id]; }
}
";
    let migration_text = r"<?php
use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

return new class extends Migration {
    public function up(): void {
        foreach (DB::table('orders')->get() as $order) {
            DB::table('orders')->where('id', $order->id)->update(['total' => $order->price]);
        }
        sleep(1);
    }
};
";
    let read_result = read_beside_models(&[
        ("database/seeders/OrderSeeder.php", seeder_text),
        ("database/factories/OrderFactory.php", factory_text),
        ("database/migrations/2026_01_01_fill_totals.php", migration_text),
    ]);
    for file_path in [
        "database/seeders/OrderSeeder.php",
        "database/factories/OrderFactory.php",
        "database/migrations/2026_01_01_fill_totals.php",
    ] {
        assert_eq!(
            list_checks(&read_result, file_path),
            Vec::<String>::new(),
            "{file_path}"
        );
    }
}

#[test]
fn lists_no_candidate_that_a_split_read_cannot_prove() {
    let page_text = r"<?php
use App\Models\Order;

foreach (Order::limit(50)->get() as $order) { echo $order->customer->name; }
$orders = Order::all();
";
    let selected_paths: Vec<&str> = MODEL_FILES
        .iter()
        .map(|(file_path, _)| *file_path)
        .chain([PAGE_PATH])
        .collect();

    // read a batch with no model, so the reader cannot say what `Order` is
    let page_batch = [(COMPOSER_PATH, COMPOSER_TEXT), (PAGE_PATH, page_text)];
    let split_result = read_selected("performance", &page_batch, &selected_paths);
    assert!(list_checks(&split_result, PAGE_PATH).is_empty());

    // expect both from the whole read
    assert_eq!(
        list_page_checks(page_text),
        ["loopQuery:4 PHP Order->customer", "unboundedRead:5 PHP Order::all"]
    );
}
