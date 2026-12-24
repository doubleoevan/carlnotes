//! Checks the relations that an API resource reads with the rows that the code around it passes.

use crate::projects::{MODEL_FILES, PAGE_PATH, read_beside_models};
use crate::support::{list_checks, read_selected};

/// Names an API resource.
const RESOURCE_PATH: &str = "app/Http/Resources/OrderResource.php";

/// Holds a resource that reads a customer on line 8 and items on line 9. The other lines run no query.
const RESOURCE_TEXT: &str = r"<?php
namespace App\Http\Resources;
use Illuminate\Http\Resources\Json\JsonResource;
class OrderResource extends JsonResource {
    private string $currency = 'EUR';
    public function toArray($request): array {
        return [
            'customer' => $this->customer->name,
            'items' => $this->when($request->has('items'), fn () => $this->resource->items),
            'count' => $this->whenLoaded('items', fn () => $this->items->count()),
            'first' => $this->whenLoaded('items')->first(),
            'total' => $this->total . $this->currency . $this->label(),
        ];
    }
    private function label(): string { return $this->status; }
}
";

/// Lists what the resource does for each order if no relation comes with it.
const LAZY_RELATION_CHECKS: [&str; 2] = ["loopQuery:8 PHP Order->customer", "loopQuery:9 PHP Order->items"];

/// Lists the checks of the resource beside a page that passes rows to it.
fn list_resource_checks(page_code: &str) -> Vec<String> {
    let page_text =
        format!("<?php\nuse App\\Models\\Order;\nuse App\\Http\\Resources\\OrderResource;\nreturn {page_code};\n");
    let read_result = read_beside_models(&[(PAGE_PATH, &page_text), (RESOURCE_PATH, RESOURCE_TEXT)]);
    list_checks(&read_result, RESOURCE_PATH)
}

#[test]
fn finds_a_lazy_relation_for_each_row_of_a_list() {
    for page_code in [
        "OrderResource::collection(Order::latest()->paginate(50))",
        "OrderResource::collection(resource: Order::limit(50)->get())",
        "Order::limit(50)->get()->toResourceCollection()",
        "Order::limit(50)->get()->toResourceCollection(OrderResource::class)",
        "Order::limit(50)->get()->toResourceCollection(resourceClass: OrderResource::class)",
        "Order::limit(50)->get()->map(fn ($order) => new OrderResource($order))",
        "Order::limit(50)->get()->map(fn ($order) => OrderResource::make($order))",
        "Order::limit(50)->get()->map(fn ($order) => $order->toResource())",
        "Order::limit(50)->get()->mapInto(OrderResource::class)",
    ] {
        // expect nothing for the last form, which names no row
        let expected_checks = if page_code.contains("mapInto") {
            &[]
        } else {
            &LAZY_RELATION_CHECKS[..]
        };
        assert_eq!(list_resource_checks(page_code), expected_checks, "{page_code}");
    }
}

#[test]
fn leaves_out_a_relation_that_comes_with_the_rows() {
    assert_eq!(
        list_resource_checks("OrderResource::collection(Order::with('customer')->paginate(50))"),
        LAZY_RELATION_CHECKS[1..]
    );
    assert_eq!(
        list_resource_checks("OrderResource::collection(Order::with(['customer', 'items'])->paginate(50))"),
        Vec::<String>::new()
    );
}

#[test]
fn leaves_out_a_single_row_and_a_resource_with_no_known_rows() {
    for page_code in [
        "new OrderResource(Order::find($id))",
        "OrderResource::make(Order::first())",
        "Order::findOrFail($id)->toResource()",
        "Order::findOrFail($id)->toResource(OrderResource::class)",
        "OrderResource::collection($orders)",
        "OrderResource::collection($client->listOrders())",
        "null",
    ] {
        assert_eq!(list_resource_checks(page_code), Vec::<String>::new(), "{page_code}");
    }
}

#[test]
fn passes_the_rows_on_to_a_resource_inside_a_resource() {
    let order_text = r"<?php
namespace App\Http\Resources;
use Illuminate\Http\Resources\Json\JsonResource;
class OrderResource extends JsonResource {
    public function toArray($request): array {
        return [
            'items' => ItemResource::collection($this->items),
            'loaded' => ItemResource::collection($this->whenLoaded('items')),
        ];
    }
}
";
    let item_text = r"<?php
namespace App\Http\Resources;
use Illuminate\Http\Resources\Json\JsonResource;
class ItemResource extends JsonResource {
    public function toArray($request): array {
        return ['product' => $this->product->name];
    }
}
";
    let page_text = "<?php\nuse App\\Models\\Order;\nuse App\\Http\\Resources\\OrderResource;\nreturn OrderResource::collection(Order::limit(50)->get());\n";
    let item_path = "app/Http/Resources/ItemResource.php";
    let read_result = read_beside_models(&[
        (PAGE_PATH, page_text),
        (RESOURCE_PATH, order_text),
        (item_path, item_text),
    ]);
    assert_eq!(
        list_checks(&read_result, RESOURCE_PATH),
        ["loopQuery:7 PHP Order->items"]
    );
    assert_eq!(list_checks(&read_result, item_path), ["loopQuery:6 PHP Item->product"]);

    // load the items without their product
    let loading_text = page_text.replace("Order::limit", "Order::with('items')->limit");
    let read_result = read_beside_models(&[
        (PAGE_PATH, &loading_text),
        (RESOURCE_PATH, order_text),
        (item_path, item_text),
    ]);
    assert_eq!(list_checks(&read_result, RESOURCE_PATH), Vec::<String>::new());
    assert_eq!(list_checks(&read_result, item_path), ["loopQuery:6 PHP Item->product"]);
}

#[test]
fn ends_at_a_resource_that_creates_itself() {
    // create the resource again inside itself for the same order
    let resource_text = r"<?php
namespace App\Http\Resources;
use Illuminate\Http\Resources\Json\JsonResource;
class OrderResource extends JsonResource {
    public function toArray($request): array {
        return ['same' => new OrderResource($this->resource), 'customer' => $this->customer->name];
    }
}
";
    let page_text = "<?php\nuse App\\Models\\Order;\nreturn Order::limit(50)->get()->toResourceCollection();\n";
    let read_result = read_beside_models(&[(PAGE_PATH, page_text), (RESOURCE_PATH, resource_text)]);
    assert_eq!(
        list_checks(&read_result, RESOURCE_PATH),
        ["loopQuery:6 PHP Order->customer"]
    );
}

#[test]
fn checks_a_resource_with_the_rows_that_it_gets() {
    // declare the row in the closure. the declaration alone says nothing about the product
    let resource_text = r"<?php
namespace App\Http\Resources;
use App\Models\Item;
use Illuminate\Http\Resources\Json\JsonResource;
class OrderResource extends JsonResource {
    public function toArray($request): array {
        return ['items' => $this->items->map(fn (Item $item) => $item->product->name)];
    }
}
";
    let read_with_page = |page_code: &str| {
        let page_text =
            format!("<?php\nuse App\\Models\\Order;\nuse App\\Http\\Resources\\OrderResource;\nreturn {page_code};\n");
        read_beside_models(&[(PAGE_PATH, &page_text), (RESOURCE_PATH, resource_text)])
    };
    for (page_code, expected_checks) in [
        ("new OrderResource(Order::with('items.product')->find($id))", &[][..]),
        (
            "new OrderResource(Order::with('items')->find($id))",
            &["loopQuery:7 PHP Item->product"],
        ),
        (
            "OrderResource::collection(Order::limit(50)->get())",
            &["loopQuery:7 PHP Item->product", "loopQuery:7 PHP Order->items"],
        ),
        ("null", &["loopQuery:7 PHP Item->product"]),
    ] {
        let mut resource_checks = list_checks(&read_with_page(page_code), RESOURCE_PATH);
        resource_checks.sort();
        assert_eq!(resource_checks, expected_checks, "{page_code}");
    }

    // read a part of the selection, which does not show what other code loads for the rows. a query of the resource
    // still counts
    let querying_text = resource_text.replace("return [", "$known_items = Item::all();\n        return [");
    let batch_files = [MODEL_FILES.as_slice(), &[(RESOURCE_PATH, querying_text.as_str())]].concat();
    let mut selected_paths: Vec<&str> = batch_files.iter().map(|(file_path, _)| *file_path).collect();
    let resource_checks = list_checks(
        &read_selected("performance", &batch_files, &selected_paths),
        RESOURCE_PATH,
    );
    assert_eq!(
        resource_checks,
        ["unboundedRead:7 PHP Item::all", "loopQuery:8 PHP Item->product"]
    );
    selected_paths.push(PAGE_PATH);
    let split_checks = list_checks(
        &read_selected("performance", &batch_files, &selected_paths),
        RESOURCE_PATH,
    );
    assert_eq!(split_checks, ["unboundedRead:7 PHP Item::all"]);
}

#[test]
fn leaves_out_a_relation_that_a_resource_loads_or_checks() {
    let resource_text = r"<?php
namespace App\Http\Resources;
use Illuminate\Http\Resources\Json\JsonResource;
class OrderResource extends JsonResource {
    public function toArray($request): array {
        $this->resource->loadMissing('customer');
        return [
            'customer' => $this->customer->name,
            'count' => $this->items_count ?? $this->items()->count(),
            'items' => $this->relationLoaded('items') ? $this->items->pluck('id') : [],
        ];
    }
}
";
    for (page_query, expected_checks) in [
        ("Order::limit(50)", &["loopQuery:6 PHP Order->loadMissing"][..]),
        ("Order::with('customer')->limit(50)", &[]),
    ] {
        let page_text = format!(
            "<?php\nuse App\\Models\\Order;\nuse App\\Http\\Resources\\OrderResource;\nreturn OrderResource::collection({page_query}->get());\n"
        );
        let read_result = read_beside_models(&[(PAGE_PATH, &page_text), (RESOURCE_PATH, resource_text)]);
        assert_eq!(
            list_checks(&read_result, RESOURCE_PATH),
            expected_checks,
            "{page_query}"
        );
    }
}

#[test]
fn finds_a_query_that_a_resource_runs_for_each_row() {
    let resource_text = r"<?php
namespace App\Http\Resources;
use App\Models\Item;
use Illuminate\Http\Resources\Json\JsonResource;
class OrderResource extends JsonResource {
    public function toArray($request): array {
        return [
            'items' => Item::where('order_id', $this->id)->count(),
            'heavy' => $this->items()->count(),
        ];
    }
}
";
    let page_text = "<?php\nuse App\\Models\\Order;\nuse App\\Http\\Resources\\OrderResource;\nreturn OrderResource::collection(Order::limit(50)->get());\n";
    let read_result = read_beside_models(&[(PAGE_PATH, page_text), (RESOURCE_PATH, resource_text)]);
    assert_eq!(
        list_checks(&read_result, RESOURCE_PATH),
        [
            "loopQuery:8 PHP Item::where->count",
            "loopQuery:9 PHP Order->items->count",
        ]
    );
}

#[test]
fn reads_what_the_parent_of_a_resource_loads_for_a_page() {
    let resource_text = r"<?php
namespace App\Http\Resources;
class OrderResource extends ApiResource {
    public function toArray($request): array {
        $this->resource->loadMissing('customer');
        return ['items' => $this->items->pluck('id')];
    }
}
";
    let page_text = "<?php\nuse App\\Models\\Order;\nuse App\\Http\\Resources\\OrderResource;\nreturn OrderResource::collection(Order::limit(50)->get());\n";
    for (loading_code, expected_checks) in [
        ("$models->loadMissing($definition['relation']);", &[][..]),
        (
            "$models->loadMissing('address');",
            &["loopQuery:5 PHP Order->loadMissing", "loopQuery:6 PHP Order->items"],
        ),
        (
            "$models->fresh();",
            &["loopQuery:5 PHP Order->loadMissing", "loopQuery:6 PHP Order->items"],
        ),
    ] {
        let parent_text = format!(
            "<?php\nnamespace App\\Http\\Resources;\nuse Illuminate\\Http\\Resources\\Json\\JsonResource;\nabstract class ApiResource extends JsonResource {{\n    public static function prepare($models, array $definition) {{ {loading_code} }}\n}}\n"
        );
        let read_result = read_beside_models(&[
            (PAGE_PATH, page_text),
            (RESOURCE_PATH, resource_text),
            ("app/Http/Resources/ApiResource.php", &parent_text),
        ]);
        assert_eq!(
            list_checks(&read_result, RESOURCE_PATH),
            expected_checks,
            "{loading_code}"
        );
    }
}
