//! Reads PHP sources and compares their symbols and facts. Other tests read a source's facts with it.

mod request_values;

use super::*;
use crate::language::SyntaxLanguage;
use crate::syntax_tree::{PARSE_TIME_LIMIT, parse_source, to_tree};
use crate::untyped_languages::described_facts::DescribedFacts;
use crate::untyped_languages::facts::Expression;

/// Reads a source's facts.
pub fn read_facts(source_text: &str) -> DescribedFacts {
    let php_reading = read_php_source(source_text);
    DescribedFacts::new(php_reading.file_facts, php_reading.name_texts)
}

/// Reads a source.
fn read_php_source(source_text: &str) -> PhpReading<'_> {
    let syntax_root = parse_source(source_text, SyntaxLanguage::Php, PARSE_TIME_LIMIT)
        .ok()
        .unwrap();
    read_php(to_tree(&syntax_root).root_node(), source_text, true)
}

/// Lists a source's symbols as one line each, with the kind, the container, the name, the range and whether it is
/// private.
fn list_symbol_lines(source_text: &str) -> Vec<String> {
    let source_symbols = read_php_source(source_text).symbols;
    source_symbols.iter().map(SourceSymbol::describe_symbol).collect()
}

#[test]
fn lists_each_declaration_with_its_range() {
    let source_text = "<?php\n\nnamespace App\\Models;\n\nuse App\\Support\\HasTotals;\n\n/**\n * Holds an order.\n */\n#[ObservedBy(OrderObserver::class)]\n#[Searchable]\nfinal class Order extends Model implements Priced\n{\n    use HasTotals;\n\n    public function __construct(private int $id) {}\n\n    // lists the items\n    #[Relation]\n    public function items(): HasMany\n    {\n        return $this->hasMany(Item::class);\n    }\n\n    private function hide(): void {}\n\n    abstract protected function price(): int;\n}\n\ninterface Priced { function price(): int; }\n\ntrait HasTotals\n{\n    public static function total(): int { return 1; }\n}\n\nenum Status: string\n{\n    case Open = 'open';\n\n    public function label(): string { return 'Open'; }\n}\n\nfunction money(int $cents): string\n{\n    return (string) $cents;\n}\n";
    assert_eq!(
        list_symbol_lines(source_text),
        [
            "Class Order 7-12-28",
            "Method Order.__construct 16-16-16",
            "Method Order.items 18-20-23",
            "Method Order.hide 25-25-25 private",
            "Method Order.price 27-27-27",
            "Interface Priced 30-30-30",
            "Method Priced.price 30-30-30",
            "Trait HasTotals 32-32-35",
            "Method HasTotals.total 34-34-34",
            "Enum Status 37-37-42",
            "Method Status.label 41-41-41",
            "Function money 44-44-47",
        ]
    );
}

#[test]
fn lists_the_methods_of_an_anonymous_class_with_no_container() {
    let source_text = "<?php\nreturn new class extends Migration\n{\n    /** Runs the migration. */\n    public function up(): void\n    {\n        $listener = new class { public function handle(): void {} };\n    }\n};\nclass Shop {\n    public function open(): object\n    {\n        return new class { public function run(): void {} };\n    }\n\n    public function close(): void {}\n}\n";
    assert_eq!(
        list_symbol_lines(source_text),
        [
            "Method up 4-5-8",
            "Method handle 7-7-7",
            "Class Shop 10-10-17",
            "Method Shop.open 11-11-14",
            "Method run 13-13-13",
            "Method Shop.close 16-16-16",
        ]
    );
}

#[test]
fn leaves_out_a_container_with_a_long_name() {
    let long_name = "a".repeat(129);
    let source_text = format!("<?php\nclass {long_name} {{ function open() {{}} }}\n");
    assert_eq!(
        list_symbol_lines(&source_text),
        [format!("Class {long_name} 2-2-2"), "Method open 2-2-2".to_owned()]
    );
}

#[test]
fn reads_keywords_in_any_letter_case() {
    let source_text = "<?PHP\nABSTRACT CLASS Order EXTENDS Model {\n  PRIVATE FUNCTION hide() {}\n  VAR $total;\n}\nFUNCTION total() {}\n";
    assert_eq!(
        list_symbol_lines(source_text),
        [
            "Class Order 2-2-5",
            "Method Order.hide 3-3-3 private",
            "Function total 6-6-6"
        ]
    );
}

#[test]
fn starts_a_range_at_the_comment_that_leads_it() {
    let source_text = "<?php\n// opens the file\n\nfunction first() {} // ends on the first line\nfunction second() {}\n\n// one\n// two\nfunction third()\n{ // opens the body\n    function inner() {}\n}\n/* a */ function fourth() {}\nif (!function_exists('money')) {\n    /** Formats money. */\n    function money() {}\n}\n";
    assert_eq!(
        list_symbol_lines(source_text),
        [
            "Function first 4-4-4",
            "Function second 5-5-5",
            "Function third 7-9-12",
            "Function inner 11-11-11",
            "Function fourth 13-13-13",
            "Function money 15-16-16",
        ]
    );
}

#[test]
fn reads_the_code_between_blocks_of_html() {
    let source_text = "<html>\n<?php foreach ($orders as $order): ?>\n  <li><?= $order->total ?></li>\n<?php endforeach; ?>\n<?php function footer() { ?>\n  <p>Footer</p>\n<?php } ?>\n</html>\n";
    assert_eq!(list_symbol_lines(source_text), ["Function footer 5-5-7"]);
}

#[test]
fn survives_broken_and_deep_code() {
    assert_eq!(
        list_symbol_lines("<?php class Order { function total( { } }\nfunction later() {}\n").len(),
        3
    );
    let deep_text = format!(
        "<?php\n$value = {}1{};\nfunction later() {{}}\n",
        "[".repeat(20_000),
        "]".repeat(20_000)
    );
    assert_eq!(list_symbol_lines(&deep_text), ["Function later 3-3-3"]);
}

/// Lists a source's operations, each with its line, its value, the contexts around it and its function.
fn list_operations(source_text: &str) -> Vec<String> {
    read_facts(source_text).list_operations()
}

#[test]
fn writes_down_what_a_type_declares() {
    let read_facts = read_facts(
        "<?php\nnamespace App;\n\nuse Vendor\\Model as Base;\n\nfinal class Order extends Base implements Priced, \\Countable\n{\n    use HasTotals;\n\n    protected $with = ['customer'];\n    /** @var Collection<int, Item> */\n    public $items;\n    private ?Base $parent = null;\n    const TABLE = 'orders';\n\n    public function __construct(private readonly Mailer $mailer, protected int $limit = 5)\n    {\n        $this->client = new Client();\n        $this->client = null;\n        $this->parent = $mailer->owner();\n    }\n}\nenum Status: string { case Open = 'open'; const FIRST = self::Open; }\ninterface Priced extends A, B {}\n",
    );
    assert_eq!(
        read_facts.list_types(),
        [
            "6 Class App\\Order App\\HasTotals Vendor\\Model App\\Priced Countable",
            "23 Enum App\\Status ",
            "24 Interface App\\Priced App\\A App\\B",
        ]
    );

    // expect the declared type, the first value and the assigned value of each property
    assert_eq!(
        read_facts.list_properties(),
        [
            "App\\Order->with:  = [?, 'customer'] then ?",
            "App\\Order->items: App\\Collection<App\\Item> = ? then ?",
            "App\\Order->parent: Vendor\\Model = constant then (App\\Mailer)->owner()",
            "App\\Order->mailer: App\\Mailer = ? then ?",
            "App\\Order->limit: number = ? then ?",
            "App\\Order->client:  = ? then new App\\Client() again",
        ]
    );
    assert_eq!(
        read_facts.list_constants(),
        [
            "App\\Order::TABLE = 'orders'",
            "App\\Status::Open = constant",
            "App\\Status::FIRST = self(App\\Status)::Open",
        ]
    );
}

#[test]
fn takes_types_from_code_and_comments() {
    let read_facts = read_facts(
        "<?php\n/**\n * @param Order[] $orders\n * @return array<int, Order>\n */\nfunction pick(array $orders, ?Mailer $mailer, int $limit): array\n{\n    /** @var Report $report */\n    $report = make();\n    $report->send($limit);\n    $mailer->send($orders);\n    return $orders;\n}\nfunction own(): static { return new static; }\nfunction total(): int|float { return 1; }\nfn (Order $order) => $order->save();\n",
    );
    assert_eq!(
        read_facts.list_functions(),
        [
            "pick: <Order> = (<Order>)",
            "own: own = new self(anonymous)()",
            "total: number = '1'",
        ]
    );
    assert_eq!(
        read_facts.list_operations(),
        [
            "9 |make() @pick",
            "10 choice((Report), |make())->send(constant) @pick",
            "11 (Mailer)->send((<Order>)) @pick",
            "14 new self(anonymous)() @own",
            "16 choice((Order), parameter 0 of nothing)->save() in closure",
        ]
    );
}

#[test]
fn follows_the_values_of_variables() {
    let source_text = "<?php\nfunction show(Repo $repo, $flag) {\n    $rows = $repo->all();\n    if ($flag) {\n        $rows = $repo->open();\n    } else {\n        $rows = null;\n    }\n    $rows->go();\n    [$first, 'b' => [$second]] = $repo->pair();\n    $second->go();\n    $total ??= $repo->sum();\n    $total->go();\n    $data = ['a' => $rows];\n    $data['b'] = $first;\n    view($data, compact('first', 'missing'));\n    for ($i = 0; $i < 3; $i++) { $list[] = $repo->find($i); }\n    all($list);\n}\n";
    assert_eq!(
        list_operations(source_text),
        [
            "3 (Repo)->all() @show",
            "5 (Repo)->open() @show",
            "9 choice((Repo)->all(), (Repo)->open(), constant)->go() @show",
            "10 (Repo)->pair() @show",
            "11 (Repo)->pair()[]->go() @show",
            "12 (Repo)->sum() @show",
            "13 choice(?, (Repo)->sum())->go() @show",
            "16 |view(['a', choice((Repo)->all(), (Repo)->open(), constant), 'b', (Repo)->pair()[]], ['first', (Repo)->pair()[], 'missing', ?]) @show",
            "17 (Repo)->find('0') in loop @show",
            "18 |all([]+(Repo)->find('0')) @show",
        ]
    );
}

#[test]
fn keeps_the_loop_and_the_closure_around_an_operation() {
    let source_text = "<?php\nforeach (Order::all() as $id => $order) {\n    $order->customer->name;\n    if (++$count % 100 === 0) { $order->flush(); }\n    $order->items->each(function ($item, $key) use ($order, &$seen) { $item->pack($order); });\n}\n$order->after();\nwhile ($row = $order->next()) { $row->save(); }\nDB::transaction(fn () => $order->save());\nforeach ($unknown->rows() as $row) { $row->customer; }\n$unknown->each(fn (Order $row) => $row->customer);\n";
    assert_eq!(
        list_operations(source_text),
        [
            "2 Order->all()",
            "3 item(Order->all())->customer in foreach",
            "3 item(Order->all())->customer->name in foreach",
            "4 item(Order->all())->flush() in batch in foreach",
            "5 item(Order->all())->items in foreach",
            "5 parameter 0 of each->pack(item(Order->all())) in closure in foreach",
            "5 item(Order->all())->items->each(closure(?)) in foreach",
            "7 item(Order->all())->after()",
            "8 item(Order->all())->next()",
            "8 item(Order->all())->next()->save() in loop",
            "9 item(Order->all())->save() in closure",
            "9 DB->transaction(closure(item(Order->all())->save()))",
            "11 choice((Order), parameter 0 of each)->customer in closure",
            "11 ?->each(closure(choice((Order), parameter 0 of each)->customer))",
        ]
    );
}

#[test]
fn keeps_what_a_statement_changes() {
    let source_text = "<?php\n$query = Order::query();\n$query->with('customer')->limit(5);\n$query->count();\n$rows = $query->get();\n$rows->load('items');\n$rows->first();\n";
    assert_eq!(
        list_operations(source_text),
        [
            "2 Order->query()",
            "3 Order->query()->with('customer')",
            "3 Order->query()->with('customer')->limit('5')",
            "4 changed(Order->query() by Order->query()->with('customer')->limit('5'))->count()",
            "5 changed(Order->query() by Order->query()->with('customer')->limit('5'))->get()",
            "6 changed(Order->query() by Order->query()->with('customer')->limit('5'))->get()->load('items')",
            "7 changed(changed(Order->query() by Order->query()->with('customer')->limit('5'))->get() by changed(Order->query() by Order->query()->with('customer')->limit('5'))->get()->load('items'))->first()",
        ]
    );
}

#[test]
fn reads_queries_addresses_and_joined_texts() {
    let source_text = "<?php\nrun('select * from orders');\nrun(\"select * from orders where city = '{$city}'\");\nrun('select * from orders ' . $limitClause);\nrun('Selected files');\nrun('https://api.example.com/v1');\nrun(\"https://{$host}/v1\");\nrun('https://api.example.com' . '/' . $path);\nrun(self::HOST . '/v1');\nrun('orders.' . $name);\nrun(\"total: {$_GET['q']}\");\nrun((int) $_GET['id'], (string) $_GET['q'], $a ?: $_GET['q']);\nrun(<<<SQL\nselect *\nfrom orders\nSQL);\nrun('App\\\\Models\\\\Order', \"it's\");\n";
    assert_eq!(
        list_operations(source_text),
        [
            "2 |run(unlimited query(constant))",
            "3 |run(unlimited query(join(?)))",
            "4 |run(query(join(?)))",
            "5 |run(constant)",
            "6 |run(fixed address('https://api.example.com/v1'))",
            "7 |run(address(join('https://', ?, '/v1')))",
            "8 |run(fixed address(join(join('https://api.example.com', '/'), ?)))",
            "9 |run(join(self(anonymous)::HOST, '/v1'))",
            "10 |run(join('orders.', ?))",
            "11 |run(request)",
            "12 |run(constant, request, choice(?, request))",
            "13 |run(unlimited query(constant))",
            "17 |run('App\\Models\\Order', constant)",
        ]
    );
}

#[test]
fn keeps_a_limited_number_of_bytes_as_names_and_as_queries() {
    // give thousands of names the same long start with one import
    let imported_names: Vec<String> = (0..10_000).map(|name_index| format!("Name{name_index}")).collect();
    let import_text = format!(
        "<?php\nuse App\\{}\\{{{}}};\n",
        "a".repeat(400),
        imported_names.join(", ")
    );
    let name_texts = read_facts(&import_text).name_texts;
    let name_bytes: usize = name_texts.iter().map(String::len).sum();
    assert!(name_bytes < import_text.len() * 11, "{name_bytes}");

    // join the long query again in each line, so that 4 MB hold about 500 of them
    let query_text = format!("select * from orders where note = '{}'", "a".repeat(8000));
    let source_text = format!(
        "<?php\n$query = \"{query_text}\";\n{}",
        "run($query . $order);\n".repeat(1000)
    );
    let file_expressions = read_facts(&source_text).file_facts.expressions;
    let is_query = |file_expression: &&Expression| matches!(file_expression, Expression::Query { .. });
    assert_eq!(file_expressions.iter().filter(is_query).count(), 521);
}

#[test]
fn reads_a_query_for_one_row_by_its_key_as_limited() {
    let source_text = "<?php\nrun('select * from users where id = ?');\nrun('select * from users u where u.city = 1 and u.id = :id');\nrun(\"select * from users where id = {$id}\");\nrun('select * from users where \"id\" = $1');\nrun('select * from users where user_id = ?');\nrun('select * from users u, orders o where u.id = o.user_id');\nrun('select * from users where id = ? or city = ?');\nrun('select * from users where team_id in (select id from teams where id = ?)');\n";
    assert_eq!(
        list_operations(source_text),
        [
            "2 |run(query(constant))",
            "3 |run(query(constant))",
            "4 |run(query(join(?)))",
            "5 |run(query(constant))",
            "6 |run(unlimited query(constant))",
            "7 |run(unlimited query(constant))",
            "8 |run(unlimited query(constant))",
            "9 |run(unlimited query(constant))",
        ]
    );
}

#[test]
fn reads_attributes_and_annotations() {
    let read_facts = read_facts(
        "<?php\nnamespace App\\Entity;\n\nuse Doctrine\\ORM\\Mapping as ORM;\nuse Symfony\\Component\\Routing\\Attribute\\Route;\n\n/**\n * @ORM\\Entity(repositoryClass=\"App\\Repository\\OrderRepository\")\n */\n#[ObservedBy(OrderObserver::class)]\nclass Order\n{\n    #[ORM\\OneToMany(targetEntity: Item::class, fetch: 'EAGER')]\n    private $items;\n\n    /**\n     * @ORM\\ManyToOne(\n     *     targetEntity=\"Customer\",\n     *     fetch=\"LAZY\"\n     * )\n     */\n    protected $customer;\n\n    #[Route('/orders', name: 'orders')]\n    /** Lists the orders. */\n    public function index() {}\n}\n",
    );
    assert_eq!(
        read_facts.list_attributes(),
        [
            "8 Doctrine\\ORM\\Mapping\\Entity Type(0) (repositoryClass: App\\Repository\\OrderRepository)",
            "13 Doctrine\\ORM\\Mapping\\OneToMany Property(0) (targetEntity: App\\Entity\\Item, fetch: 'EAGER')",
            "17 Doctrine\\ORM\\Mapping\\ManyToOne Property(1) (targetEntity: App\\Entity\\Customer, fetch: 'LAZY')",
            "24 Symfony\\Component\\Routing\\Attribute\\Route Function(0) ('/orders', name: 'orders')",
        ]
    );

    // expect a link for every class that an attribute names, the read ones and the others
    let class_names = read_facts.file_facts.class_names.iter();
    let class_names: Vec<&str> = class_names
        .map(|class_name| read_facts.name_text(*class_name))
        .collect();
    assert!(class_names.contains(&"App\\Entity\\ObservedBy") && class_names.contains(&"App\\Entity\\OrderObserver"));
}

#[test]
fn keeps_what_changes_names_in_every_file() {
    // declare an alias of a class, a binding of the container and the aliases of a settings file
    let read_facts = read_facts(
        "<?php\nclass_alias(App\\Order::class, 'Orders');\n$app->singleton(Totals::class, fn ($app) => new CachedTotals());\nreturn ['name' => 'Shop', 'aliases' => ['Orders' => App\\Facades\\Orders::class]];\n",
    );
    assert_eq!(
        read_facts.list_declaring_calls(),
        [
            "|class_alias(App\\Order, 'Orders')",
            "?->singleton(Totals, closure(new CachedTotals()))",
        ]
    );
    assert_eq!(
        read_facts.describe_value(read_facts.file_facts.configured_aliases),
        "['Orders', App\\Facades\\Orders]"
    );
}
