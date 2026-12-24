//! Checks which relations count as loaded if the rows come from another method, another file or a route.

use crate::projects::{PAGE_PATH, list_page_checks, read_beside_models};
use crate::support::list_checks;

/// Holds a shelf with books that lead back to it, and with copies that do not.
const SHELF_TEXT: &str = r"<?php
namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class Shelf extends Model {
    public function books() { return $this->hasMany(Book::class)->chaperone(); }
    public function boardBooks() { return $this->hasMany(Book::class, 'reading_board_id')->inverse(); }
    public function copies() { return $this->hasMany(Book::class); }
    public function signedCopies() { return $this->hasMany(Book::class)->with('author'); }
    public function listAuthors() {
        $this->loadMissing('copies');
        foreach ($this->copies as $copy) { echo $copy->author->name; }
    }
}
";

/// Holds a book with a shelf, a board and an author.
const BOOK_TEXT: &str = r"<?php
namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class Book extends Model {
    public function shelf() { return $this->belongsTo(Shelf::class); }
    public function readingBoard() { return $this->belongsTo(Shelf::class); }
    public function author() { return $this->belongsTo(Customer::class); }
}
";

/// Lists the checks of a page beside a shelf and a book.
fn list_shelf_checks(page_text: &str) -> Vec<String> {
    let read_result = read_beside_models(&[
        ("app/Models/Shelf.php", SHELF_TEXT),
        ("app/Models/Book.php", BOOK_TEXT),
        (PAGE_PATH, page_text),
    ]);
    list_checks(&read_result, PAGE_PATH)
}

#[test]
fn gives_a_declared_row_the_relations_that_its_file_loads() {
    let page_text = r"<?php
use App\Models\{Item, Order};

class OrderPage {
    public function find(int $id) { return Order::with('items.product')->find($id); }
    /** @param Order[] $orders */
    public function listNames(array $orders) {
        foreach ($orders as $order) {
            echo $order->customer->name;
            echo $order->items->count();
            $order->items->each(fn (Item $item) => $item->product->name);
        }
    }
    public function listOpen() {
        foreach (Order::with('items')->limit(50)->get() as $order) {
            foreach ($order->items as $item) { echo $item->product->name; }
        }
    }
}
";
    assert_eq!(
        list_page_checks(page_text),
        ["loopQuery:9 PHP Order->customer", "loopQuery:16 PHP Item->product"]
    );
}

#[test]
fn reads_each_way_to_load_a_relation() {
    let list_code_checks = |loading_code: &str| {
        let page_text = format!(
            "<?php\nuse App\\Models\\Order;\nclass OrderPage {{\n    private const RELATIONS = ['customer'];\n    private array $relations = ['customer'];\n    public function read($order) {{ return {loading_code}; }}\n    /** @param Order[] $orders */\n    public function write(array $orders) {{ foreach ($orders as $order) {{ echo $order->customer->name; }} }}\n}}\n"
        );
        list_page_checks(&page_text)
    };
    for loading_code in [
        "Order::with('customer')",
        "Order::with('customer:id,name', 'items')",
        "Order::with(['customer' => fn ($query) => $query->select('id')])",
        "Order::with(['customer' => ['city']])",
        "Order::withOnly('customer')",
        "Order::withWhereHas('customer', fn ($query) => $query->select('id'))",
        "Order::with(self::RELATIONS)",
        "Order::with($this->relations)",
        "Order::with(array_merge(self::RELATIONS, ['items']))",
        "$order->load('customer')",
        "$order->loadMissing(['customer'])",
        "$order->fresh('customer')",
        "$order->loadMorph('owner', [Order::class => ['customer']])",
        "$order->setRelation('customer', $customer)",
        "$order->relationLoaded('customer')",
        "$this->whenLoaded('customer')",
    ] {
        assert_eq!(list_code_checks(loading_code), Vec::<String>::new(), "{loading_code}");
    }

    // load no relation of an order, or none that the file shows
    for other_code in [
        "Order::with($names)",
        "Order::with('items')",
        "$order->fresh()",
        "view('orders.index')->with('customer', $customer)",
        "$order->where('customer', 1)",
    ] {
        assert_eq!(
            list_code_checks(other_code),
            ["loopQuery:8 PHP Order->customer"],
            "{other_code}"
        );
    }
}

#[test]
fn gives_the_row_of_a_route_no_relations() {
    let controller_text = r"<?php
namespace App\Http\Controllers;

use App\Models\{Item, Order};

class OrderController {
    public function show(Order $order) { return $order->items->map(fn ($item) => $item->product->name); }
    public function print(Order $order) { return $this->listNames($order->load('items.product')); }
    private function listNames(Order $order) { return $order->items->map(fn (Item $item) => $item->product->name); }
    PUBLIC FUNCTION edit(Order $order) { return $order->items->map(fn ($item) => $item->product->name); }
}
";
    let route_text = r"<?php
use App\Models\Order;
use Illuminate\Support\Facades\Route;

Route::get('/orders/{order}', function (Order $order) {
    return $order->items->map(fn ($item) => $item->product->name);
});
Route::get('/orders/{order}/loaded', function (Order $order) {
    $order->load('items.product');
    return $order->items->map(fn ($item) => $item->product->name);
});
";
    let controller_path = "app/Http/Controllers/OrderController.php";
    let read_result = read_beside_models(&[(controller_path, controller_text), ("routes/web.php", route_text)]);
    assert_eq!(
        list_checks(&read_result, controller_path),
        ["loopQuery:7 PHP Item->product", "loopQuery:10 PHP Item->product"]
    );
    assert_eq!(
        list_checks(&read_result, "routes/web.php"),
        ["loopQuery:6 PHP Item->product"]
    );
}

#[test]
fn passes_the_row_of_a_route_to_a_template_and_to_a_resource() {
    let controller_text = r"<?php
namespace App\Http\Controllers;

use App\Http\Resources\OrderResource;
use App\Models\Order;

class OrderController {
    public function show(Order $order) { return view('orders.show', ['order' => $order]); }
    public function read(Order $order) { return new OrderResource($order); }
}
";
    let template_text = "@foreach ($order->items as $item)\n<p>{{ $item->product->name }}</p>\n@endforeach\n";
    let resource_text = r"<?php
namespace App\Http\Resources;

use Illuminate\Http\Resources\Json\JsonResource;

class OrderResource extends JsonResource {
    public function toArray($request): array {
        return $this->items->map(fn ($item) => $item->product->name)->all();
    }
}
";
    let template_path = "resources/views/orders/show.blade.php";
    let resource_path = "app/Http/Resources/OrderResource.php";
    let read_result = read_beside_models(&[
        ("app/Http/Controllers/OrderController.php", controller_text),
        (template_path, template_text),
        (resource_path, resource_text),
    ]);
    assert_eq!(
        list_checks(&read_result, template_path),
        ["loopQuery:2 PHP Item->product"]
    );
    assert_eq!(
        list_checks(&read_result, resource_path),
        ["loopQuery:8 PHP Item->product"]
    );
}

#[test]
fn follows_the_way_back_to_a_parent() {
    let page_text = r"<?php
use App\Models\Shelf;

foreach (Shelf::with('books', 'boardBooks', 'copies', 'signedCopies')->limit(20)->get() as $shelf) {
    foreach ($shelf->books as $book) { echo $book->shelf->name, $book->author->name; }
    foreach ($shelf->boardBooks as $book) { echo $book->readingBoard->name; }
    foreach ($shelf->copies as $copy) { echo $copy->shelf->name; }
    foreach ($shelf->signedCopies as $copy) { echo $copy->author->name; }
}
";
    assert_eq!(
        list_shelf_checks(page_text),
        ["loopQuery:5 PHP Book->author", "loopQuery:7 PHP Book->shelf"]
    );
}

#[test]
fn leaves_out_a_relation_that_the_code_sets_itself() {
    let page_text = r"<?php
use App\Models\{Book, Shelf};

function link_copies(Shelf $shelf) {
    $shelf->copies->each(fn (Book $copy) => $copy->setRelation('shelf', $shelf));
    foreach (Shelf::with('copies')->limit(20)->get() as $other_shelf) {
        foreach ($other_shelf->copies as $copy) { echo $copy->shelf->books->count(), $copy->author->name; }
    }
}
";
    assert_eq!(list_shelf_checks(page_text), ["loopQuery:7 PHP Book->author"]);

    // expect no candidate in the model itself, because `$this` brings every relation that its file loads
    let read_result = read_beside_models(&[("app/Models/Shelf.php", SHELF_TEXT), ("app/Models/Book.php", BOOK_TEXT)]);
    assert_eq!(list_checks(&read_result, "app/Models/Shelf.php"), Vec::<String>::new());
}

#[test]
fn reads_the_relation_checks_before_a_query() {
    let page_text = r"<?php
use App\Models\Order;

function list_loaded() {
    foreach (Order::limit(50)->get() as $order) {
        if ($order->relationLoaded('customer')) { echo $order->customer->name; }
        echo $order->items_count ?? $order->items()->count();
        echo $order->items_sum_price ?? $order->items()->sum('price');
        echo $order->total ?? $order->items()->sum('price');
        echo $order->items_count + $order->items()->count();
    }
}
function list_open() {
    foreach (Order::limit(50)->get() as $order) { echo $order->customer->name; }
}
";
    assert_eq!(
        list_page_checks(page_text),
        [
            "loopQuery:9 PHP Order->items->sum",
            "loopQuery:10 PHP Order->items->count",
            "loopQuery:14 PHP Order->customer",
        ]
    );
}

#[test]
fn finds_a_missing_relation_that_a_loop_loads() {
    let page_text = r"<?php
use App\Models\Order;

foreach (Order::with('customer')->limit(50)->get() as $order) {
    $order->loadMissing('customer');
    $order->loadMissing(['customer', 'items.product']);
    $order->loadMissing($relations);
    $order->load('customer');
}
";
    assert_eq!(
        list_page_checks(page_text),
        ["loopQuery:6 PHP Order->loadMissing", "loopQuery:8 PHP Order->load",]
    );

    // count another call of the file for the row of a declared type, but not the call itself
    let declared_text = r"<?php
use App\Models\Order;

/** @param Order[] $orders */
function print_orders(array $orders) {
    foreach ($orders as $order) { $order->loadMissing('customer'); }
}
";
    assert_eq!(list_page_checks(declared_text), ["loopQuery:6 PHP Order->loadMissing"]);
    let loading_text = format!("{declared_text}print_orders(Order::with('customer')->limit(50)->get());\n");
    assert_eq!(list_page_checks(&loading_text), Vec::<String>::new());
}
