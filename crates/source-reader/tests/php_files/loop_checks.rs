//! Checks which loops run their code for each element of a list. A list that the code writes itself has a fixed length.

use crate::projects::list_page_checks;

#[test]
fn leaves_out_a_loop_with_a_fixed_or_a_batched_list() {
    let page_text = r"<?php
use App\Models\Order;
use Illuminate\Support\Facades\Cache;

foreach (['open', 'paid'] as $status) { Order::where('status', $status)->count(); }
foreach ([$first, $second] as $id) { Order::find($id); }
foreach (array_chunk($ids, 500) as $batch) { Order::whereIn('id', $batch)->update(['paid' => true]); }
collect($ids)->chunk(500)->each(fn ($batch) => Order::whereIn('id', $batch)->delete());
foreach ($ids as $id) { Cache::remember($id, 60, fn () => Order::count()); }
Order::chunk(500, function ($orders) { Order::whereIn('id', $orders->pluck('id'))->update(['sent' => true]); });
Order::chunkById(500, function ($orders) {
    foreach ($orders as $order) { $order->customer->name; }
});
";
    assert_eq!(list_page_checks(page_text), ["loopQuery:12 PHP Order->customer"]);
}

#[test]
fn leaves_out_the_lists_inside_a_fixed_array() {
    let page_text = r"<?php
use Illuminate\Support\Facades\DB;

class Cleaner {
    private const COLUMNS = ['orders' => ['note', 'city'], 'items' => ['name']];
    public function clean(array $orders, array $items) {
        foreach (self::COLUMNS as $table => $columns) {
            foreach ($columns as $column) { DB::table($table)->update([$column => null]); }
        }
        $lists = ['orders' => $orders, 'items' => $items];
        foreach ($lists as $table => $ids) {
            foreach ($ids as $id) { DB::table($table)->where('id', $id)->delete(); }
        }
    }
}
";
    assert_eq!(
        list_page_checks(page_text),
        ["loopQuery:12 PHP DB::table->where->delete"]
    );
}

#[test]
fn reads_the_condition_of_a_loop_with_the_code_around_it() {
    let page_text = r"<?php
use App\Models\Order;

while (Order::where('number', $number)->exists()) { $number = random_int(1, 9999); }
do { $number = random_int(1, 9999); } while (Order::where('number', $number)->count() > 0);
while ($order = $waiting->next()) { Order::where('number', $order->number)->delete(); }
foreach ($slugs as $slug) {
    while (Order::where('slug', $slug)->exists()) { $slug .= '-1'; }
}
";
    assert_eq!(
        list_page_checks(page_text),
        [
            "loopQuery:6 PHP Order::where->delete",
            "loopQuery:8 PHP Order::where->exists",
        ]
    );
}

#[test]
fn leaves_out_a_loop_over_a_list_that_the_code_writes() {
    let page_text = r"<?php
use App\Models\Order;

class Regions {
    public static $names = ['north', 'south'];
    private const ALL = ['north', 'south', 'west'];
    private array $cities = ['north' => ['Oslo', 'Bergen']];
    private array $extra = ['east'];
    public function count(bool $isLong): array {
        foreach (self::$names as $name) { $counts[] = Order::where('region', $name)->count(); }
        foreach ($this->cities['north'] as $city) { $counts[] = Order::where('city', $city)->count(); }
        foreach ($isLong ? self::ALL : self::$names as $name) { $counts[] = Order::where('region', $name)->count(); }
        foreach ([...self::ALL, ...$this->extra] as $name) { $counts[] = Order::where('region', $name)->count(); }
        foreach (['region' => self::ALL]['region'] as $name) { $counts[] = Order::where('region', $name)->count(); }
        return $counts;
    }
}
foreach (Regions::$names as $name) { Order::where('region', $name)->count(); }
";
    assert_eq!(list_page_checks(page_text), Vec::<String>::new());
}

#[test]
fn finds_a_loop_over_a_list_that_the_code_fills() {
    let page_text = r"<?php
use App\Models\Order;

class Collector {
    private array $orderIds = [];
    private array $seen = ['customers' => []];
    private static array $cities = ['Oslo'];
    public function collect(array $rows): void {
        foreach ($rows as $row) {
            $this->orderIds[] = $row['order_id'];
            $this->seen['customers'][$row['customer_id']] = true;
            array_push(self::$cities, $row['city']);
        }
        foreach ($this->orderIds as $orderId) { Order::find($orderId); }
        foreach ($this->seen['customers'] as $customerId => $isSeen) { Order::find($customerId); }
        foreach (self::$cities as $city) { Order::where('city', $city)->count(); }
    }
    public function count(array $rows, $collection): void {
        [$seen, $ids, $pushed, $shared] = [[], ['customers' => []], [], []];
        $seen = [];
        $ids = ['customers' => []];
        $pushed = [];
        $shared = [];
        foreach ($rows as $row) {
            $seen[$row['customer_id']] = true;
            $ids['customers'][$row['customer_id']][] = 5;
            array_unshift($pushed, 5);
        }
        $collection->each(function ($row) use (&$shared) { $shared[] = 5; });
        foreach ($seen as $customerId => $isSeen) { Order::find($customerId); }
        foreach ($ids['customers'] as $customerId => $orderIds) { Order::find($customerId); }
        foreach ($pushed as $orderId) { Order::find($orderId); }
        foreach ($shared as $orderId) { Order::find($orderId); }
    }
}
";
    let found_lines: Vec<String> = [14, 15, 16, 30, 31, 32, 33]
        .into_iter()
        .map(|code_line| match code_line {
            16 => format!("loopQuery:{code_line} PHP Order::where->count"),
            _ => format!("loopQuery:{code_line} PHP Order::find"),
        })
        .collect();
    assert_eq!(list_page_checks(page_text), found_lines);
}

#[test]
fn keeps_the_rows_of_a_list_that_the_code_fills() {
    let page_text = r"<?php
use App\Models\Order;

class Basket {
    private array $orders = [];
    public function add(Order $order): void {
        $this->orders[] = $order;
    }
    public function names(): array {
        $data = ['orders' => Order::limit(5)->get(), 'title' => 'Orders'];
        $rows = Order::limit(5)->get();
        $rows[] = new Order();
        foreach ($this->orders as $order) { $names[] = $order->customer->name; }
        foreach ($data['orders'] as $order) { $names[] = $order->customer->name; }
        foreach ($rows as $order) { $names[] = $order->customer->name; }
        return $names;
    }
}
";
    assert_eq!(
        list_page_checks(page_text),
        [
            "loopQuery:13 PHP Order->customer",
            "loopQuery:14 PHP Order->customer",
            "loopQuery:15 PHP Order->customer",
        ]
    );
}

#[test]
fn finds_the_queries_of_rows_that_only_a_comment_or_a_union_types() {
    let page_text = r"<?php
use App\Models\Customer;
use App\Models\Order;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Support\Collection;
class Page {
    /** @param Collection<int, Order|Customer> $rows */
    public function touchAny($rows): void {
        foreach ($rows as $row) { $row->newQueryWithoutScopes()->whereKey($row->getKey())->toBase()->update(['seen' => 1]); }
    }
    public function find(Order|Customer $row, array $names): void {
        foreach ($names as $name) { $row->items()->where('name', $name)->first(); }
    }
    /** @param Collection<int, Model> $rows */
    public function touchEvery($rows): void {
        foreach ($rows as $row) { $row->newQuery()->whereKey(1)->update(['seen' => 1]); }
    }
    public function refresh(array $rows): void {
        $orders = collect();
        foreach ($rows as $row) { $orders->push($row->order); }
        $orders->each(static function (Order $order): void { $order->refresh(); });
        collect(['a', 'b'])->each(function ($name): void { Order::where('name', $name)->first(); });
    }
}
";
    assert_eq!(
        list_page_checks(page_text),
        [
            "loopQuery:9 PHP Order->newQueryWithoutScopes->whereKey->toBase->update",
            "loopQuery:12 PHP Order->items->where->first",
            "loopQuery:16 PHP Model->newQuery->whereKey->update",
            "loopQuery:21 PHP Order->refresh",
        ]
    );
}
