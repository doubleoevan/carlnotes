//! Checks the repositories, the query builders and the models of Laravel packages, which stand outside the read, and
//! the repositories that a project writes itself.

use crate::projects::{COMPOSER_PATH, COMPOSER_TEXT, PAGE_PATH, REPOSITORY_PATH, list_page_checks, read_beside_models};
use crate::support::list_checks;

/// Holds a repository of the package `prettus/l5-repository`.
const REPOSITORY_TEXT: &str = r"<?php
namespace App\Repositories;

use App\Models\Order;
use Prettus\Repository\Eloquent\BaseRepository;

class OrderRepository extends BaseRepository {
    public function model() { return Order::class; }
}
";

/// Reads one page beside the models and other files and lists the candidates of the page.
fn list_page_checks_beside_models(other_files: &[(&str, &str)], page_text: &str) -> Vec<String> {
    let source_files = [other_files, &[(PAGE_PATH, page_text)]].concat();
    list_checks(&read_beside_models(&source_files), PAGE_PATH)
}

#[test]
fn finds_the_queries_of_a_package_repository() {
    let page_text = r"<?php
namespace App;

use App\Repositories\OrderRepository;

function report(OrderRepository $orders, array $orderIds): void {
    foreach ($orderIds as $orderId) {
        echo $orders->find($orderId)->status;
        $orders->update(['status' => 'sent'], $orderId);
    }
    foreach ($orders->paginate(20) as $order) {
        echo $order->customer->name;
    }
    foreach ($orders->with(['customer'])->paginate(20) as $order) {
        echo $order->customer->name;
    }
    foreach ($orders->findWhereIn('id', $orderIds) as $order) {
        echo $order->status;
    }
    $latestOrders = $orders->limit(5)->get();
    $openOrders = $orders->findWhere(['status' => 'open']);
    $allOrders = $orders->all();
    $orders->deleteWhere(['status' => 'open']);
}
";
    assert_eq!(
        list_page_checks_beside_models(&[(REPOSITORY_PATH, REPOSITORY_TEXT)], page_text),
        [
            "loopQuery:8 PHP OrderRepository->find",
            "loopQuery:9 PHP OrderRepository->update",
            "loopQuery:12 PHP Order->customer",
            "unboundedRead:21 PHP OrderRepository->findWhere",
            "unboundedRead:22 PHP OrderRepository->all",
        ]
    );
}

#[test]
fn reads_the_model_that_a_package_repository_names() {
    let page_text = r"<?php
namespace App;

use App\Repositories\OrderRepository;

function report(OrderRepository $orders): void {
    foreach ($orders->paginate(20) as $order) {
        echo $order->customer->name;
    }
}
";
    for model_value in [
        r"'App\Models\Order'",
        r"'App\\Models\\Order'",
        r#""App\\Models\\Order""#,
    ] {
        let repository_text = REPOSITORY_TEXT.replace("Order::class", model_value);
        assert_eq!(
            list_page_checks_beside_models(&[(REPOSITORY_PATH, &repository_text)], page_text),
            ["loopQuery:8 PHP Order->customer"],
            "{model_value}"
        );
    }
}

#[test]
fn follows_an_interface_to_the_only_class_behind_it() {
    let contract_text = r"<?php
namespace App\Contracts;

interface Purchase {}
";
    let purchase_text = r"<?php
namespace App\Models;

use App\Contracts\Purchase as PurchaseContract;
use Illuminate\Database\Eloquent\Model;

class Purchase extends Model implements PurchaseContract {
    public function customer() { return $this->belongsTo(Customer::class); }
}
";
    let interface_text = r"<?php
namespace App\Repositories;

use Prettus\Repository\Contracts\RepositoryInterface;

interface PurchaseRepository extends RepositoryInterface {}
";
    let repository_text = r"<?php
namespace App\Repositories;

use App\Contracts\Purchase;
use Prettus\Repository\Eloquent\BaseRepository;

class PurchaseRepositoryEloquent extends BaseRepository implements PurchaseRepository {
    public function model() { return Purchase::class; }
}
";
    let page_text = r"<?php
namespace App;

use App\Repositories\PurchaseRepository;

function report(PurchaseRepository $purchases): void {
    foreach ($purchases->paginate(20) as $purchase) {
        echo $purchase->customer->name;
        $purchases->find($purchase->parent_id);
    }
}
";
    let project_files = [
        ("app/Contracts/Purchase.php", contract_text),
        ("app/Models/Purchase.php", purchase_text),
        ("app/Repositories/PurchaseRepository.php", interface_text),
        ("app/Repositories/PurchaseRepositoryEloquent.php", repository_text),
    ];
    assert_eq!(
        list_page_checks_beside_models(&project_files, page_text),
        [
            "loopQuery:8 PHP Purchase->customer",
            "loopQuery:9 PHP PurchaseRepository->find",
        ]
    );

    // add a second model behind the interface, so nothing says which rows the repository reads
    let archive_text = purchase_text.replace("class Purchase", "class ArchivedPurchase");
    let archive_file = ("app/Models/ArchivedPurchase.php", archive_text.as_str());
    assert_eq!(
        list_page_checks_beside_models(&[project_files.as_slice(), &[archive_file]].concat(), page_text),
        ["loopQuery:9 PHP PurchaseRepository->find"]
    );

    // add a second model behind an interface that extends the first one
    let refund_contract_text = "<?php\nnamespace App\\Contracts;\n\ninterface Refund extends Purchase {}\n";
    let refund_text = purchase_text
        .replace("Contracts\\Purchase as", "Contracts\\Refund as")
        .replace("class Purchase", "class Refund");
    let refund_files = [
        ("app/Contracts/Refund.php", refund_contract_text),
        ("app/Models/Refund.php", refund_text.as_str()),
    ];
    assert_eq!(
        list_page_checks_beside_models(&[project_files.as_slice(), &refund_files].concat(), page_text),
        ["loopQuery:9 PHP PurchaseRepository->find"]
    );
}

#[test]
fn reads_the_model_that_a_package_repository_holds() {
    let repository_text = r"<?php
namespace App\Repositories;

use App\Models\Order;
use Prettus\Repository\Eloquent\BaseRepository;

class OrderRepository extends BaseRepository {
    public function model() { return Order::class; }

    public function store(array $totals): void {
        foreach ($totals as $number => $total) {
            $order = $this->model->where('number', $number)->first();
            echo $order->status;
        }
    }

    public function listOpen() { return $this->model->where('status', 'open')->get(); }

    public function create(array $values) { return parent::create($values); }
}
";
    let page_text = r"<?php
namespace App;

use App\Repositories\OrderRepository;

function import(OrderRepository $orders, array $rows): void {
    foreach ($rows as $row) {
        $orders->create($row);
    }
}
";
    let read_result = read_beside_models(&[(REPOSITORY_PATH, repository_text), (PAGE_PATH, page_text)]);
    assert_eq!(
        list_checks(&read_result, REPOSITORY_PATH),
        [
            "loopQuery:12 PHP OrderRepository->model->where->first",
            "unboundedRead:17 PHP OrderRepository->model->where->get",
        ]
    );

    // expect an overriding method to run the query of the package's own method
    assert_eq!(
        list_checks(&read_result, PAGE_PATH),
        ["loopQuery:8 PHP OrderRepository->create"]
    );
}

#[test]
fn types_the_rows_of_a_query_builder_package() {
    let page_text = r"<?php
use App\Models\Order;
use Spatie\QueryBuilder\QueryBuilder;

foreach (QueryBuilder::for(Order::class)->allowedFilters('status')->paginate(20) as $order) {
    echo $order->customer->name;
}
foreach (QueryBuilder::for(Order::with('customer'))->paginate(20) as $order) {
    echo $order->customer->name;
    echo $order->items->count();
}
foreach (QueryBuilder::for(Order::class)->allowedIncludes('customer')->paginate(20) as $order) {
    echo $order->customer->name;
}
$orders = QueryBuilder::for(Order::class)->allowedFilters('status')->get();
";
    assert_eq!(
        list_page_checks(page_text),
        [
            "loopQuery:6 PHP Order->customer",
            "loopQuery:10 PHP Order->items",
            "unboundedRead:15 PHP QueryBuilder::for->allowedFilters->get",
        ]
    );
}

#[test]
fn reads_the_models_of_packages() {
    let page_text = r"<?php
use Spatie\Permission\Models\Role;

foreach ($names as $name) {
    Role::create(['name' => $name]);
}
$roles = Role::all();
";
    assert_eq!(
        list_page_checks(page_text),
        ["loopQuery:5 PHP Role::create", "unboundedRead:7 PHP Role::all"]
    );
}

#[test]
fn finds_the_queries_that_a_model_object_starts() {
    let base_text = r"<?php
namespace App\Repositories;

use Illuminate\Database\Eloquent\Model;

abstract class BaseRepository {
    public function __construct(protected Model $model) {}

    public function find($id) { return $this->model->find($id); }

    public function all() { return $this->model->all(); }

    public function listByStatus($status) { return $this->model->whereStatus($status)->get(); }

    public function rename(Model $record) { return $record->setAttribute('name', 'x')->save(); }
}
";
    let repository_text = r"<?php
namespace App\Repositories;

use App\Models\Order;

class OrderRepository extends BaseRepository {
    public function __construct(private Order $order) { parent::__construct($order); }

    public function listPage() { return $this->order->paginate(20); }

    public function search($status) {
        return $this->order->when($status, fn ($query) => $query->where('status', $status))->get();
    }
}
";
    let page_text = r"<?php
namespace App;

use App\Repositories\OrderRepository;

function report(OrderRepository $orders, array $orderIds): void {
    foreach ($orderIds as $orderId) {
        $orders->find($orderId);
    }
    foreach ($orders->listPage() as $order) {
        echo $order->customer->name;
    }
}
";
    let base_path = "app/Repositories/BaseRepository.php";
    let read_result = read_beside_models(&[
        (base_path, base_text),
        (REPOSITORY_PATH, repository_text),
        (PAGE_PATH, page_text),
    ]);
    assert_eq!(
        list_checks(&read_result, base_path),
        [
            "unboundedRead:11 PHP BaseRepository->model->all",
            "unboundedRead:13 PHP BaseRepository->model->whereStatus->get",
        ]
    );
    assert_eq!(
        list_checks(&read_result, REPOSITORY_PATH),
        ["unboundedRead:12 PHP OrderRepository->order->when->get"]
    );
    assert_eq!(
        list_checks(&read_result, PAGE_PATH),
        [
            "loopQuery:8 PHP BaseRepository->find",
            "loopQuery:11 PHP Order->customer"
        ]
    );
}

#[test]
fn reads_a_declared_collection_as_rows() {
    let page_text = r"<?php
namespace App;

use App\Models\Order;
use Illuminate\Database\Eloquent\Collection;

function listOrders(array $orderIds): Collection {
    return Order::query()->getInChunks('id', $orderIds);
}

function report(array $orderIds): void {
    foreach (listOrders($orderIds)->where('status', 'open')->all() as $order) {
        echo $order->customer->name;
    }
}

function remove(Collection $records): void {
    foreach ($records as $record) {
        $record->delete();
    }
}
";
    assert_eq!(
        list_page_checks(page_text),
        ["loopQuery:13 PHP Order->customer", "loopQuery:19 PHP delete"]
    );
}

#[test]
fn leaves_out_a_property_that_only_gets_a_value() {
    let page_text = r"<?php
use App\Models\Order;

foreach (Order::limit(50)->get() as $order) {
    $order->items = [];
    $order->customer = null;
}
foreach (Order::limit(50)->get() as $order) {
    $order->customer->name = 'x';
}
";
    assert_eq!(list_page_checks(page_text), ["loopQuery:9 PHP Order->customer"]);
}

#[test]
fn counts_the_cases_of_an_enum_as_a_fixed_list() {
    let status_text = r"<?php
namespace App\Enums;

enum OrderStatus: string {
    case Open = 'open';
    case Sent = 'sent';
}
";
    let page_text = r"<?php
use App\Enums\OrderStatus;
use App\Models\Order;

foreach (OrderStatus::cases() as $status) {
    echo Order::where('status', $status)->count();
}
foreach (collect(OrderStatus::cases()) as $status) {
    echo Order::where('status', $status)->count();
}
foreach ($order->cases() as $case) {
    echo Order::where('status', $case)->count();
}
";
    assert_eq!(
        list_page_checks_beside_models(&[("app/Enums/OrderStatus.php", status_text)], page_text),
        ["loopQuery:12 PHP Order::where->count"]
    );
}

#[test]
fn leaves_out_the_queries_of_a_settings_migration() {
    let migration_text = r"<?php
use App\Models\Order;
use Spatie\LaravelSettings\Migrations\SettingsMigration;

return new class extends SettingsMigration {
    public function up(): void {
        foreach (Order::all() as $order) { $order->delete(); }
    }
};
";
    let migration_path = "database/settings/2026_01_01_000000_create_order_settings.php";
    let read_result = read_beside_models(&[(COMPOSER_PATH, COMPOSER_TEXT), (migration_path, migration_text)]);
    assert!(list_checks(&read_result, migration_path).is_empty());
}
