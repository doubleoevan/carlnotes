//! Checks the calls in loops whose function runs a query itself.

use serde_json::json;

use crate::projects::{PAGE_PATH, REPOSITORY_PATH, list_page_checks, read_beside_models};
use crate::support::{find_reading, list_checks};

/// Holds a repository with two queries in one method.
const REPOSITORY_TEXT: &str = r"<?php
namespace App\Repositories;

use App\Models\Order;

class OrderRepository {
    public function close(int $id): void {
        $order = Order::find($id);
        $order->update(['closed' => true]);
    }
}
";

/// Names a model with a method that runs a query.
const TICKET_PATH: &str = "app/Models/Ticket.php";

/// Holds a model with a method that counts its items and one that reads its own column.
const TICKET_TEXT: &str = r"<?php
namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class Ticket extends Model {
    public function items() { return $this->hasMany(Item::class); }
    public function countItems(): int { return $this->items()->count(); }
    public function title(): string { return trim($this->subject); }
}
";

#[test]
fn finds_a_query_in_a_called_function() {
    let page_text = r"<?php
use App\Models\Order;
use Illuminate\Support\Facades\DB;

function find_order(int $id) { return Order::find($id); }

trait StoresTotals {
    public function storeTotal(): void { Order::query()->update(['total' => 0]); }
}

class Report {
    use StoresTotals;

    public static function countOrders(int $id): int { return Order::where('customer_id', $id)->count(); }
    private function archive(int $id): void {
        DB::transaction(function () use ($id) { Order::destroy($id); });
    }
    private function closeAll(array $ids): void {
        collect($ids)->each(fn ($id) => Order::whereKey($id)->update(['closed' => true]));
    }
    public function run(array $ids, array $groups): void {
        foreach ($ids as $id) {
            find_order($id);
            self::countOrders($id);
            $this->archive($id);
            $this->storeTotal();
        }
        collect($groups)->each(fn ($group) => $this->closeAll($group));
        $this->archive(1);
    }
}
";
    assert_eq!(
        list_page_checks(page_text),
        [
            "loopQuery:19 PHP Order::whereKey->update",
            "loopQuery:23 PHP find_order",
            "loopQuery:24 PHP Report->countOrders",
            "loopQuery:25 PHP Report->archive",
            "loopQuery:26 PHP StoresTotals->storeTotal",
            "loopQuery:28 PHP Report->closeAll",
        ]
    );
}

#[test]
fn names_the_location_of_the_first_query() {
    let page_text = r"<?php
use App\Repositories\OrderRepository;

function close_orders(OrderRepository $orders, array $ids) {
    foreach ($ids as $id) { $orders->close($id); }
}
";
    let read_result = read_beside_models(&[(PAGE_PATH, page_text), (REPOSITORY_PATH, REPOSITORY_TEXT)]);
    let source_candidates = &find_reading(&read_result, PAGE_PATH).candidates;
    assert_eq!(
        serde_json::to_value(source_candidates).unwrap(),
        json!([{
            "path": PAGE_PATH,
            "line": 5,
            "checkName": "loopQuery",
            "checkObservation": "PHP OrderRepository->close",
            "subject": "databaseQueries",
            "queryPath": REPOSITORY_PATH,
            "queryLine": 8,
        }])
    );

    // expect no candidate for the query itself, which is in no loop
    assert!(list_checks(&read_result, REPOSITORY_PATH).is_empty());
}

#[test]
fn finds_a_query_that_half_of_the_implementations_run() {
    let page_text = r"<?php
use App\Models\Order;

interface Prices { public function price(int $id): int; public function cost(int $id): int; public function tax(int $id): int; }
abstract class BasePrices implements Prices {
    public function tax(int $id): int { return Order::where('id', $id)->value('tax'); }
}
class FixedPrices extends BasePrices {
    public function price(int $id): int { return 1; }
    public function cost(int $id): int { return 1; }
}
class RandomPrices extends BasePrices {
    public function price(int $id): int { return rand(); }
    public function cost(int $id): int { return Order::where('id', $id)->value('cost'); }
}
class StoredPrices extends FixedPrices {
    public function price(int $id): int { return Order::where('id', $id)->value('price'); }
}
function list_prices(Prices $prices, FixedPrices $fixedPrices, array $ids) {
    foreach ($ids as $id) {
        $prices->price($id);
        $prices->cost($id);
        $prices->tax($id);
        $fixedPrices->price($id);
    }
}
";
    // run a query in one of three `price` methods, in one of two `cost` methods and in the only `tax` method. a call on
    // `FixedPrices` reaches two `price` methods, and one of them runs a query
    assert_eq!(
        list_page_checks(page_text),
        [
            "loopQuery:22 PHP Prices->cost",
            "loopQuery:23 PHP Prices->tax",
            "loopQuery:24 PHP FixedPrices->price",
        ]
    );
}

#[test]
fn leaves_out_a_query_that_no_loop_repeats() {
    let page_text = r"<?php
use App\Models\Order;
use Illuminate\Support\Facades\Cache;

class Report {
    private const STATES = ['open', 'closed'];

    private function count(string $state): int { return Order::where('state', $state)->count(); }
    private function countTwice(string $state): int { return $this->count($state) * 2; }
    private function countLater(string $state): void { dispatch(function () use ($state) { Order::where('state', $state)->count(); }); }
    private function toCounter(): Closure { return fn ($state) => Order::where('state', $state)->count(); }
    private function remember(string $state): int { return Cache::remember($state, 60, fn () => Order::where('state', $state)->count()); }
    private function keep(string $state): int { return $this->orderCache->get($state) ?? Order::where('state', $state)->count(); }

    public function run(array $states): void {
        foreach (self::STATES as $state) { $this->count($state); }
        while ($this->count('open') > 0) { $this->count('late'); }
        collect($states)->chunk(100)->each(fn ($page) => $this->count($page[0]));
        foreach ($states as $state) {
            $this->countTwice($state);
            $this->countLater($state);
            $this->toCounter();
            $this->remember($state);
            $this->keep($state);
        }
    }
}
";
    assert!(list_page_checks(page_text).is_empty());
}

#[test]
fn leaves_out_the_loops_that_fill_a_database() {
    let page_text = r"<?php
use App\Models\Order;
use Illuminate\Database\Seeder;

class OrderSeeder extends Seeder {
    public function run(array $ids): void {
        foreach ($ids as $id) { $this->add($id); }
    }
    private function add(int $id): void { Order::create(['id' => $id]); }
}
";
    assert!(list_page_checks(page_text).is_empty());
}

#[test]
fn follows_the_rows_of_a_template_and_of_a_resource() {
    let controller_text = r"<?php
namespace App\Http\Controllers;

use App\Http\Resources\TicketResource;
use App\Models\Ticket;

class TicketController {
    public function index() { return view('tickets', ['tickets' => Ticket::paginate()]); }
    public function list() { return TicketResource::collection(Ticket::paginate()); }
}
";
    let resource_text = r"<?php
namespace App\Http\Resources;

use Illuminate\Http\Resources\Json\JsonResource;

class TicketResource extends JsonResource {
    public function toArray($request) {
        return ['title' => $this->title(), 'items' => $this->countItems()];
    }
}
";
    let template_text = r"@foreach ($tickets as $ticket)
  {{ $ticket->title() }}
  {{ $ticket->countItems() }}
@endforeach
";

    // call the method that counts from the template and from the resource, for each row
    let read_result = read_beside_models(&[
        ("app/Http/Controllers/TicketController.php", controller_text),
        ("app/Http/Resources/TicketResource.php", resource_text),
        ("resources/views/tickets.blade.php", template_text),
        (TICKET_PATH, TICKET_TEXT),
    ]);
    for (file_path, call_line) in [
        ("app/Http/Resources/TicketResource.php", 8),
        ("resources/views/tickets.blade.php", 3),
    ] {
        assert_eq!(
            list_checks(&read_result, file_path),
            [format!("loopQuery:{call_line} PHP Ticket->countItems")]
        );
    }
}
