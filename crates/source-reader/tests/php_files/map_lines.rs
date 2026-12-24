//! Checks the lines that register a route or run a query.

use crate::projects::MODEL_FILES;
use crate::support::{find_reading, read_files};

/// Reads one file beside the models and returns its route lines and its query lines.
fn read_map_lines(source_text: &str) -> (Vec<usize>, Vec<usize>) {
    let mut source_files = MODEL_FILES.to_vec();
    source_files.push(("app/page.php", source_text));
    let read_result = read_files("performance", &source_files);
    let source_file = &find_reading(&read_result, "app/page.php").source_file;
    (source_file.routes.clone(), source_file.queries.clone())
}

#[test]
fn lists_only_real_routes_and_queries() {
    let page_text = r"<?php
use Illuminate\Http\Request;
use Illuminate\Support\Facades\{Cache, DB, Route};

function page(Request $request) {
    $request->get('/orders');
    Cache::get('orders');
    config()->get('app.name');
    Route::get('/orders', [OrderController::class, 'index']);
    DB::select($sql);
}
";
    assert_eq!(read_map_lines(page_text), (vec![9], vec![10]));
}

#[test]
fn lists_the_routes_of_each_framework() {
    let page_text = r"<?php
use Illuminate\Support\Facades\Route;
use Slim\Factory\AppFactory;
use Slim\Routing\RouteCollectorProxy;
use Symfony\Component\Routing\Attribute\Route as WebRoute;

class OrderController {
    #[WebRoute('/orders')]
    public function index() {}
}

$app = AppFactory::create();
$app->get('/orders', $list);
$app->group('/shop', function (RouteCollectorProxy $group) {
    $group->post('/orders', $create);
});
Route::middleware('auth')->get('/account', $show);
Route::middleware('auth')->prefix('shop')->group(function () {
    Route::resource('orders', OrderController::class);
});
register_rest_route('shop/v1', '/orders', $options);
add_action('shop_nightly_cleanup', 'list_orders');
";
    let (route_lines, query_lines) = read_map_lines(page_text);

    // expect the lines of a group's routes and not the one of the group
    assert_eq!(route_lines, [8, 13, 15, 17, 19, 21]);
    assert!(query_lines.is_empty());
}

#[test]
fn lists_the_workers_for_every_inspection_kind() {
    let page_text = r"<?php
namespace App\Listeners;

use Illuminate\Console\Scheduling\Schedule;
use Illuminate\Contracts\Queue\ShouldQueue;
use Symfony\Component\Messenger\Attribute\AsMessageHandler;

class SendInvoice implements ShouldQueue {}
class LogOrder {}
class ShipOrder {
    #[AsMessageHandler]
    public function ship() {}
}
function plan(Schedule $schedule) {
    $schedule->job(new SendInvoice())->daily();
}
wp_schedule_event(time(), 'daily', 'shop_report');
";
    for inspection_kind in ["performance", "security", "quality", "upgrades"] {
        let read_result = read_files(inspection_kind, &[("app/page.php", page_text)]);
        let source_file = &find_reading(&read_result, "app/page.php").source_file;
        assert_eq!(source_file.jobs, [8, 11, 15, 17], "{inspection_kind}");

        // expect no route line for a listener that waits in a queue, because it handles no request
        assert_eq!(source_file.routes, [9, 10], "{inspection_kind}");
    }
}

#[test]
fn lists_the_queries_of_each_library() {
    let page_text = r"<?php
use App\Models\Order;
use Doctrine\DBAL\Connection;
use Doctrine\ORM\EntityManagerInterface;
use Illuminate\Support\Facades\DB;

function page(PDO $pdo, mysqli $database, Connection $connection, EntityManagerInterface $manager, Order $order) {
    global $wpdb;
    $orders = Order::where('status', 'open')
        ->latest()
        ->get();
    $order->items()->count();
    $order->save();
    $orders->load('customer');
    DB::table('orders')->where('id', 1)->update(['status' => 'paid']);
    DB::connection('reports')->select('select 1');
    $pdo->query('select 1');
    $pdo->prepare('select 1')->execute();
    $statement = $pdo->prepare('select 1');
    $statement->execute();
    $database->query('select 1');
    $connection->fetchAllAssociative('select 1');
    $connection->createQueryBuilder()->select('id')->from('orders')->executeQuery();
    $manager->getRepository(Order::class)->findAll();
    $manager->flush();
    $wpdb->get_results('select 1');
    $posts = new WP_Query(['post_type' => 'order']);
    mysqli_query($database, 'select 1');
}
";
    let (route_lines, query_lines) = read_map_lines(page_text);
    assert!(route_lines.is_empty());
    assert_eq!(
        query_lines,
        [11, 12, 13, 14, 15, 16, 17, 18, 20, 21, 22, 23, 24, 25, 26, 27, 28]
    );
}

#[test]
fn leaves_out_the_calls_that_only_build_a_query() {
    let page_text = r"<?php
use App\Models\Order;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\{DB, Http};

function page(Collection $names, $unknown) {
    $query = Order::with('customer')->where('status', 'open');
    $names->first();
    $names->get('a');
    Http::get('https://example.com');
    $unknown->get();
    $unknown->save();
    DB::transaction(fn () => 1);
    Order::make(['status' => 'open']);
    Order::query()->toSql();
}
";
    assert_eq!(read_map_lines(page_text), (Vec::new(), Vec::new()));
}
