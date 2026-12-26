//! Checks what the files that different threads link find in each other.

use crate::projects::{MODEL_FILES, REPOSITORY_PATH, SERVICE_PATH};
use crate::support::{list_checks, read_on_threads};
use crate::thread_reads::assert_same_on_threads;

/// Names the API resource of an order.
const RESOURCE_PATH: &str = "app/Http/Resources/OrderResource.php";

/// Names the page that lists the orders.
const TEMPLATE_PATH: &str = "resources/views/orders/index.blade.php";

/// Names a command that comes after every other file.
const COMMAND_PATH: &str = "tools/ImportOrders.php";

/// Holds an app whose files pass rows and calls to each other in both directions of the path order. The threads split
/// the files in that order.
const APP_FILES: [(&str, &str); 6] = [
    (
        "app/Http/Controllers/OrderController.php",
        r"<?php
namespace App\Http\Controllers;

use App\Http\Resources\OrderResource;
use App\Models\Order;

class OrderController {
    public function index() {
        return view('orders.index', ['orders' => Order::with('customer')->limit(20)->get()]);
    }
    public function list() {
        return OrderResource::collection(Order::with('items.product')->limit(20)->get());
    }
}
",
    ),
    (
        RESOURCE_PATH,
        r"<?php
namespace App\Http\Resources;

use Illuminate\Http\Resources\Json\JsonResource;

class OrderResource extends JsonResource {
    public function toArray($request): array {
        return [
            'customer' => $this->customer->name,
            'products' => $this->items->map(fn ($item) => $item->product->name),
        ];
    }
}
",
    ),
    (
        REPOSITORY_PATH,
        r"<?php
namespace App\Repositories;

use App\Models\Order;

class OrderRepository {
    public function close(int $id): void {
        Order::find($id)->update(['closed' => true]);
    }
}
",
    ),
    (
        SERVICE_PATH,
        r"<?php
namespace App\Services;

use App\Repositories\OrderRepository;

class OrderService {
    public function __construct(private OrderRepository $orders) {}
    public function closeAll(array $ids): void {
        foreach ($ids as $id) {
            $this->orders->close($id);
        }
    }
}
",
    ),
    (
        TEMPLATE_PATH,
        "@foreach ($orders as $order)
  <h2>{{ $order->customer->name }}</h2>
  @foreach ($order->items as $item)
    <p>{{ $item->product->name }}</p>
  @endforeach
@endforeach
",
    ),
    (
        COMMAND_PATH,
        r"<?php
use App\Models\Order;
use App\Repositories\OrderRepository;

function import_orders(OrderRepository $orders, array $ids) {
    foreach ($ids as $id) {
        $orders->close($id);
    }
    echo view('orders.index', ['orders' => Order::with('items')->limit(20)->get()]);
}
",
    ),
];

#[test]
fn finds_the_same_on_any_number_of_threads() {
    assert_same_on_threads(&[MODEL_FILES.as_slice(), &APP_FILES].concat());
}

#[test]
fn passes_rows_between_the_files_of_two_threads() {
    let app_files = [MODEL_FILES.as_slice(), &APP_FILES].concat();
    let app_paths: Vec<&str> = app_files.iter().map(|(file_path, _)| *file_path).collect();
    let read_result = read_on_threads(2, "performance", &app_files, &app_paths, &[]);

    // find each relation that the controller or the command does not load for the page
    assert_eq!(
        list_checks(&read_result, TEMPLATE_PATH),
        [
            "loopQuery:2 PHP Order->customer",
            "loopQuery:3 PHP Order->items",
            "loopQuery:4 PHP Item->product",
        ]
    );
    assert_eq!(
        list_checks(&read_result, RESOURCE_PATH),
        ["loopQuery:9 PHP Order->customer"]
    );

    // find the calls of a method that runs a query for each number
    for (file_path, call_line) in [(SERVICE_PATH, 10), (COMMAND_PATH, 7)] {
        assert_eq!(
            list_checks(&read_result, file_path),
            [format!("loopQuery:{call_line} PHP OrderRepository->close")],
            "{file_path}"
        );
    }
}
