//! Checks that a PHP receiver takes its type from a declaration. A recorded call shows the type.

use crate::projects::{CUSTOMER_PATH, ITEM_PATH, MODEL_FILES, PAGE_PATH, read_beside_models};
use crate::support::{list_calls, read_files};

/// Reads one file beside the models and lists the names and the lines of its calls of the models' own methods.
fn list_model_calls(source_text: &str) -> Vec<String> {
    let read_result = read_beside_models(&[(PAGE_PATH, source_text)]);

    // keep the name and the line of each call
    let call_lines = list_calls(&read_result, PAGE_PATH).into_iter().map(|call_text| {
        let (call_name, call_location) = call_text.split_once(' ').unwrap();
        let (_, call_line) = call_location.rsplit_once(':').unwrap();
        format!("{call_name}:{call_line}")
    });
    call_lines.collect()
}

#[test]
fn types_the_rows_of_a_query() {
    let page_text = r"<?php
use App\Models\{Customer, Order};

$orders = Order::where('status', 'open')->latest()->get();
foreach ($orders as $order) {
    $order->markPaid();
    $order->customer->greet();
    foreach ($order->items as $item) {
        $item->weigh();
    }
}
Order::find(1)->markPaid();
Order::query()->firstOrFail()->markPaid();
$order = Order::first() ?? new Order();
$order->markPaid();
foreach (Order::cursor() as $row) {
    $row->markPaid();
}
Order::chunk(100, function ($rows) {
    foreach ($rows as $row) {
        $row->markPaid();
    }
});
Order::all()->each(fn ($row) => $row->markPaid());
Order::all()->map(function ($row) {
    return $row->customer->greet();
});
$orders->first()->markPaid();
$orders[0]->markPaid();
$orders->where('paid', false)->sortBy('id')->first()->markPaid();
$orders->loadAvg('items', 'price')->fresh()->first()->markPaid();
";
    assert_eq!(
        list_model_calls(page_text),
        [
            "markPaid:6",
            "greet:7",
            "weigh:9",
            "markPaid:12",
            "markPaid:13",
            "Order:14",
            "markPaid:15",
            "markPaid:17",
            "markPaid:21",
            "markPaid:24",
            "greet:26",
            "markPaid:28",
            "markPaid:29",
            "markPaid:30",
            "markPaid:31",
        ]
    );
}

#[test]
fn types_the_rows_that_a_repository_returns() {
    let page_text = r"<?php
use App\Models\Order;

class OrderRepository {
    public function open() { return $this->base()->get(); }
    public function newest(): ?Order { return $this->base()->latest()->first(); }
    private function base() { return Order::with('customer'); }
}
class Page {
    public function __construct(private OrderRepository $orders) {}
    public function show() {
        foreach ($this->orders->open() as $order) {
            $order->markPaid();
        }
        $this->orders->newest()?->markPaid();
    }
}
";
    assert_eq!(list_model_calls(page_text), ["markPaid:13", "markPaid:15"]);
}

#[test]
fn takes_a_type_from_a_comment() {
    let page_text = r"<?php
use App\Models\{Customer, Order};
use Illuminate\Support\Collection;

/**
 * @param Order[] $orders
 * @param Collection<int, Customer> $customers
 * @return Order
 */
function page(array $orders, $customers) {
    foreach ($orders as $order) { $order->markPaid(); }
    foreach ($customers as $customer) { $customer->greet(); }
    /** @var Order $first */
    $first = load_first();
    $first->markPaid();
    return $first;
}
page([], [])->markPaid();
";
    assert_eq!(
        list_model_calls(page_text),
        ["markPaid:11", "greet:12", "markPaid:15", "markPaid:18"]
    );
}

#[test]
fn takes_a_type_from_the_container() {
    let page_text = r"<?php
use App\Models\{Customer, Order};
use Psr\Container\ContainerInterface;

function page(ContainerInterface $container) {
    app(Order::class)->markPaid();
    resolve(Order::class)->markPaid();
    app()->make(Customer::class)->greet();
    $container->get(Customer::class)->greet();
}
";
    assert_eq!(
        list_model_calls(page_text),
        ["markPaid:6", "markPaid:7", "greet:8", "greet:9"]
    );
}

#[test]
fn takes_the_better_type_of_each_branch() {
    let page_text = r"<?php
use App\Models\Order;

function page(bool $isNew, $other) {
    $order = null;
    if ($isNew) {
        $order = Order::first();
    } else {
        $order = $other;
    }
    $order->markPaid();
    $row = $isNew ? Order::first() : null;
    $row?->markPaid();
    $match = match (true) { $isNew => Order::first(), default => null };
    $match->markPaid();
    [$first, $second] = [Order::first(), Order::first()];
    $first->markPaid();
}
";
    assert_eq!(
        list_model_calls(page_text),
        ["markPaid:11", "markPaid:13", "markPaid:15", "markPaid:17"]
    );
}

#[test]
fn records_no_call_of_a_receiver_with_no_declaration() {
    let page_text = r"<?php
function page($orderRepository, $order, array $rows) {
    $orderRepository->markPaid();
    $order->markPaid();
    foreach ($rows as $row) { $row->greet(); }
}
";
    assert!(list_model_calls(page_text).is_empty());
}

#[test]
fn reads_a_query_scope_of_a_model() {
    let customer_text = r"<?php
namespace App\Models;

use Illuminate\Database\Eloquent\Attributes\Scope;
use Illuminate\Database\Eloquent\{Builder, Model};

class Customer extends Model {
    public function scopeActive(Builder $query): Builder { return $query->where('active', true); }

    #[Scope]
    protected function recent(Builder $query): void { $query->latest(); }

    public function greet(): string { return 'hello'; }
}
";
    let page_text = r"<?php
use App\Models\Customer;

Customer::active()->first()->greet();
Customer::where('id', 1)->active()->recent()->first()->greet();
foreach (Customer::recent()->get() as $customer) { $customer->greet(); }
";
    let read_result = read_files(
        "performance",
        &[MODEL_FILES[0], (CUSTOMER_PATH, customer_text), (PAGE_PATH, page_text)],
    );
    let call_names: Vec<String> = list_calls(&read_result, PAGE_PATH)
        .iter()
        .map(|call_text| call_text.replace(CUSTOMER_PATH, ""))
        .collect();
    assert_eq!(
        call_names,
        [
            "scopeActive :4",
            "greet :4",
            "scopeActive :5",
            "recent :5",
            "greet :5",
            "recent :6",
            "greet :6",
        ]
    );
}

#[test]
fn reads_the_relations_of_doctrine_entities() {
    let entity_text = r"<?php
namespace App\Entity;

use Doctrine\Common\Collections\Collection;
use Doctrine\ORM\Mapping as ORM;

#[ORM\Entity(repositoryClass: OrderRepository::class)]
class Order {
    #[ORM\ManyToOne(targetEntity: Customer::class)]
    private ?Customer $customer = null;

    /** @var Collection<int, Item> */
    #[ORM\OneToMany(targetEntity: Item::class, mappedBy: 'order')]
    private Collection $items;

    public function getCustomer(): ?Customer { return $this->customer; }
    public function getItems(): Collection { return $this->items; }
}
";
    let customer_text = "<?php\nnamespace App\\Entity;\n\nclass Customer {\n    public function getName() {}\n}\n";
    let item_text = "<?php\nnamespace App\\Entity;\n\nclass Item {\n    public function getWeight() {}\n}\n";
    let repository_text = r"<?php
namespace App\Entity;

use Doctrine\Bundle\DoctrineBundle\Repository\ServiceEntityRepository;

class OrderRepository extends ServiceEntityRepository {
    public function __construct($registry) { parent::__construct($registry, Order::class); }
}
";
    let page_text = r"<?php
use App\Entity\{Order, OrderRepository};
use Doctrine\ORM\EntityManagerInterface;

function page(OrderRepository $orders, EntityManagerInterface $manager) {
    foreach ($orders->findAll() as $order) {
        $order->getCustomer()->getName();
        foreach ($order->getItems() as $item) { $item->getWeight(); }
    }
    $manager->find(Order::class, 1)->getCustomer();
    $manager->getRepository(Order::class)->findOneBy([])->getCustomer();
}
";
    let read_result = read_files(
        "performance",
        &[
            MODEL_FILES[0],
            ("app/Entity/Order.php", entity_text),
            ("app/Entity/Customer.php", customer_text),
            ("app/Entity/Item.php", item_text),
            ("app/Entity/OrderRepository.php", repository_text),
            (PAGE_PATH, page_text),
        ],
    );
    assert_eq!(
        list_calls(&read_result, PAGE_PATH),
        [
            "getCustomer app/Entity/Order.php:7",
            "getName app/Entity/Customer.php:7",
            "getItems app/Entity/Order.php:8",
            "getWeight app/Entity/Item.php:8",
            "getCustomer app/Entity/Order.php:10",
            "getCustomer app/Entity/Order.php:11",
        ]
    );
}

#[test]
fn records_a_call_of_a_model_with_the_models_path() {
    // expect the path of the model's own file in each call
    let mut source_files = MODEL_FILES.to_vec();
    source_files.push((
        PAGE_PATH,
        "<?php\n$order = App\\Models\\Order::first();\n$order->customer->greet();\n$order->items->first()->weigh();\n",
    ));
    let read_result = read_files("performance", &source_files);
    assert_eq!(
        list_calls(&read_result, PAGE_PATH),
        [format!("greet {CUSTOMER_PATH}:3"), format!("weigh {ITEM_PATH}:4")]
    );
}
