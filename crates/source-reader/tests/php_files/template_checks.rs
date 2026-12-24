//! Checks the loops of Blade and Twig templates with the rows that the code around them passes, and the references to
//! the templates.

use crate::projects::{COMPOSER_PATH, COMPOSER_TEXT, MODEL_FILES, PAGE_PATH, read_beside_models};
use crate::support::{list_checks, list_references, read_files};

/// Names a Blade template.
const TEMPLATE_PATH: &str = "resources/views/orders/index.blade.php";

/// Holds a template that reads a customer on line 3, a list of items on line 4 and a product on line 5.
const TEMPLATE_TEXT: &str = "<h1>{{ $title }}</h1>
@foreach ($orders as $order)
  <h2>{{ $order->customer->name }} {{ $order->status }}</h2>
  @foreach ($order->items as $item)
    <p>{{ $item->product->name }}</p>
  @endforeach
@endforeach
";

/// Lists what the template's loops do if each of its orders comes with no relation.
const LAZY_RELATION_CHECKS: [&str; 3] = [
    "loopQuery:3 PHP Order->customer",
    "loopQuery:4 PHP Order->items",
    "loopQuery:5 PHP Item->product",
];

/// Lists the checks of the template beside a page that renders it.
fn list_template_checks(page_text: &str) -> Vec<String> {
    let read_result = read_beside_models(&[(PAGE_PATH, page_text), (TEMPLATE_PATH, TEMPLATE_TEXT)]);
    assert_eq!(
        list_references(&read_result, PAGE_PATH).last(),
        Some(&TEMPLATE_PATH),
        "{page_text}"
    );
    list_checks(&read_result, TEMPLATE_PATH)
}

#[test]
fn finds_a_lazy_relation_in_a_blade_loop() {
    for rendering_code in [
        "view('orders.index', ['title' => 'Orders', 'orders' => $orders]);",
        "view('orders/index', compact('title', 'orders'));",
        "view(data: ['orders' => $orders], view: 'orders.index');",
        "view('orders.index', array_merge(['title' => 'Orders'], compact('orders')));",
        "view('orders.index', [...$defaults, 'orders' => $orders]);",
        "view('orders.index')->with('title', 'Orders')->with('orders', $orders);",
        "view('orders.index', ['title' => 'Orders'])->with(['orders' => $orders]);",
        "view('orders.index')->withOrders($orders);",
        "$page = view('orders.index'); $page->with('orders', $orders); return $page;",
        "\\Illuminate\\Support\\Facades\\View::make('orders.index', ['orders' => $orders]);",
        "response()->view('orders.index', ['orders' => $orders]);",
    ] {
        let page_text = format!(
            "<?php\nuse App\\Models\\Order;\n$title = 'Orders';\n$orders = Order::latest()->limit(50)->get();\n{rendering_code}\n"
        );
        assert_eq!(
            list_template_checks(&page_text),
            LAZY_RELATION_CHECKS,
            "{rendering_code}"
        );
    }
}

#[test]
fn leaves_out_a_relation_that_the_rendering_code_loads() {
    let page_text = r"<?php
use App\Models\Order;

$orders = Order::with('customer')->limit(50)->get();
echo view('orders.index', ['orders' => $orders]);
";
    assert_eq!(list_template_checks(page_text), LAZY_RELATION_CHECKS[1..]);

    // load every relation with the rows
    let page_text = page_text.replace("'customer'", "['customer', 'items.product']");
    assert_eq!(list_template_checks(&page_text), Vec::<String>::new());
}

#[test]
fn finds_a_relation_that_one_of_two_pages_does_not_load() {
    let loading_text = r"<?php
use App\Models\Order;

echo view('orders.index', ['orders' => Order::with(['customer', 'items.product'])->limit(50)->get()]);
";
    let lazy_text = loading_text.replace("['customer', 'items.product']", "'items.product'");
    let read_result = read_beside_models(&[
        ("app/first.php", loading_text),
        ("app/second.php", &lazy_text),
        (TEMPLATE_PATH, TEMPLATE_TEXT),
    ]);
    assert_eq!(list_checks(&read_result, TEMPLATE_PATH), LAZY_RELATION_CHECKS[..1]);
}

#[test]
fn leaves_out_a_template_with_no_known_rows() {
    for page_text in [
        "<?php\necho view('orders.index', ['orders' => $orders]);\n",
        "<?php\necho view('orders.index', ['rows' => App\\Models\\Order::limit(50)->get()]);\n",
        "<?php\necho view('orders.index', $data);\n",
        "<?php\necho view('orders.index', ['orders' => $client->listOrders()]);\n",
    ] {
        assert_eq!(list_template_checks(page_text), Vec::<String>::new(), "{page_text}");
    }

    // expect nothing for a template that no code renders
    let read_result = read_beside_models(&[(TEMPLATE_PATH, TEMPLATE_TEXT)]);
    assert_eq!(list_checks(&read_result, TEMPLATE_PATH), Vec::<String>::new());
}

#[test]
fn reads_the_templates_of_code_that_is_no_controller() {
    for page_text in [
        // render from a route with a template and from one with a closure
        r"<?php
use App\Models\Order;
use Illuminate\Support\Facades\Route;
Route::view('/orders', 'orders.index', ['orders' => Order::limit(50)->get()]);
",
        r"<?php
use App\Models\Order;
use Illuminate\Support\Facades\Route;
Route::get('/orders', fn () => view('orders.index', ['orders' => Order::limit(50)->get()]));
",
        // render from a Livewire component
        r"<?php
namespace App\Livewire;
use App\Models\Order;
use Livewire\Component;
class OrderList extends Component {
    public function render() { return view('orders.index', ['orders' => Order::limit(50)->get()]); }
}
",
        // render from both forms of a mailable
        r"<?php
namespace App\Mail;
use App\Models\Order;
use Illuminate\Mail\Mailable;
use Illuminate\Mail\Mailables\Content;
class OrderList extends Mailable {
    public function content(): Content {
        return new Content(markdown: 'orders.index', with: ['orders' => Order::limit(50)->get()]);
    }
}
",
        r"<?php
namespace App\Mail;
use App\Models\Order;
use Illuminate\Mail\Mailable;
class OrderList extends Mailable {
    public function build() {
        return $this->subject('Orders')->view('orders.index')->with(['orders' => Order::limit(50)->get()]);
    }
}
",
    ] {
        assert_eq!(list_template_checks(page_text), LAZY_RELATION_CHECKS, "{page_text}");
    }
}

#[test]
fn finds_a_lazy_relation_in_a_twig_loop() {
    let entity_text = r"<?php
namespace App\Entity;
use Doctrine\ORM\Mapping as ORM;
#[ORM\Entity]
class Order {
    #[ORM\ManyToOne(targetEntity: Customer::class)]
    private ?Customer $customer = null;
    #[ORM\ManyToOne(targetEntity: Customer::class, fetch: 'EAGER')]
    private ?Customer $payer = null;
    public function getCustomer(): ?Customer { return $this->customer; }
    public function getPayer(): ?Customer { return $this->payer; }
}
";
    let customer_text = "<?php\nnamespace App\\Entity;\nuse Doctrine\\ORM\\Mapping as ORM;\n#[ORM\\Entity]\nclass Customer {\n    private string $name;\n    public function getName(): string { return $this->name; }\n}\n";
    let template_text =
        "{% for order in orders %}\n  {{ order.customer.name }}\n  {{ order.payer.name }}\n{% endfor %}\n";

    // render the template in each way that a controller of Symfony knows
    for rendering_code in [
        "return $this->render('order/index.html.twig', ['orders' => $orders]);",
        "return new Response($this->renderView('order/index.html.twig', ['orders' => $orders]));",
        "return new Response($this->twig->render('order/index.html.twig', ['orders' => $orders]));",
        "return ['orders' => $orders];",
    ] {
        let attribute_text = if rendering_code.starts_with("return [") {
            "#[Template('order/index.html.twig')]"
        } else {
            ""
        };
        let controller_text = format!(
            r"<?php
namespace App\Controller;
use App\Entity\Order;
use Doctrine\ORM\EntityManagerInterface;
use Symfony\Bridge\Twig\Attribute\Template;
use Symfony\Bundle\FrameworkBundle\Controller\AbstractController;
use Symfony\Component\HttpFoundation\Response;
use Twig\Environment;
class OrderController extends AbstractController {{
    public function __construct(private EntityManagerInterface $entityManager, private Environment $twig) {{}}
    {attribute_text}
    public function index() {{
        $orders = $this->entityManager->getRepository(Order::class)->findBy([], null, 50);
        {rendering_code}
    }}
}}
"
        );
        let read_result = read_files(
            "performance",
            &[
                (COMPOSER_PATH, COMPOSER_TEXT),
                ("app/Entity/Order.php", entity_text),
                ("app/Entity/Customer.php", customer_text),
                ("app/Controller/OrderController.php", &controller_text),
                ("templates/order/index.html.twig", template_text),
            ],
        );
        assert_eq!(
            list_checks(&read_result, "templates/order/index.html.twig"),
            ["loopQuery:2 PHP Order->customer->name"],
            "{rendering_code}"
        );
    }
}

#[test]
fn references_a_template_for_every_inspection_kind() {
    let page_text = "<?php\necho view('orders.index');\necho view('mail::message');\necho view('orders.missing');\n";
    let source_files = [
        (COMPOSER_PATH, COMPOSER_TEXT),
        (PAGE_PATH, page_text),
        (TEMPLATE_PATH, TEMPLATE_TEXT),
    ];
    for inspection_kind in ["performance", "security", "quality", "upgrades"] {
        let read_result = read_files(inspection_kind, &source_files);
        assert_eq!(list_references(&read_result, PAGE_PATH), [TEMPLATE_PATH]);
    }
}

#[test]
fn finds_a_template_in_the_project_of_the_rendering_code() {
    // give each project a template of the same name. a function of the project can be called `view`
    let page_text = "<?php\necho view('orders.index');\n";
    let read_result = read_files(
        "performance",
        &[
            ("shop/composer.json", COMPOSER_TEXT),
            ("shop/app/page.php", page_text),
            ("shop/resources/views/orders/index.blade.php", TEMPLATE_TEXT),
            (COMPOSER_PATH, COMPOSER_TEXT),
            (TEMPLATE_PATH, TEMPLATE_TEXT),
        ],
    );
    assert_eq!(
        list_references(&read_result, "shop/app/page.php"),
        ["shop/resources/views/orders/index.blade.php"]
    );

    // expect a reference to the function's own file and none to the template
    let own_text = "<?php\nfunction view($name) { return $name; }\n";
    let read_result = read_files(
        "performance",
        &[
            (COMPOSER_PATH, COMPOSER_TEXT),
            (PAGE_PATH, page_text),
            ("app/view.php", own_text),
            (TEMPLATE_PATH, TEMPLATE_TEXT),
        ],
    );
    assert_eq!(list_references(&read_result, PAGE_PATH), ["app/view.php"]);
}

#[test]
fn checks_a_template_with_a_limited_number_of_row_types() {
    // pass orders with another set of relations from each page
    let relation_names = ["customer", "items", "items.product"];
    let page_texts: Vec<(String, String)> = (0..40_u32)
        .map(|page_number| {
            let loaded_relation_names = (0_u32..).zip(relation_names).filter(|(name_index, _)| page_number >> name_index & 1 == 1);

            // name the relations in the page's query
            let name_list: Vec<String> = loaded_relation_names.map(|(_, relation_name)| format!("'{relation_name}'")).collect();
            let list_text = name_list.join(", ");
            let page_text = format!(
                "<?php\necho view('orders.index', ['orders' => App\\Models\\Order::with([{list_text}])->limit(5)->get()]);\n"
            );

            // name each page by its number
            (format!("app/page{page_number}.php"), page_text)
        })
        .collect();
    let page_files = page_texts
        .iter()
        .map(|(page_path, page_text)| (page_path.as_str(), page_text.as_str()));

    // read all pages beside the models and the template
    let source_files: Vec<(&str, &str)> = MODEL_FILES
        .into_iter()
        .chain(page_files)
        .chain([(TEMPLATE_PATH, TEMPLATE_TEXT)])
        .collect();

    // expect each candidate once, although many pages pass rows
    let read_result = read_files("performance", &source_files);
    assert_eq!(list_checks(&read_result, TEMPLATE_PATH), LAZY_RELATION_CHECKS);
}
