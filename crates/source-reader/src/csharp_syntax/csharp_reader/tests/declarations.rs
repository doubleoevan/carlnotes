//! Tests the namespaces, the usings, the types and the members that the walk of a C# file finds.

use crate::csharp_syntax::described_facts::describe_source;

#[test]
fn lists_each_declaration_with_its_range() {
    let source_text = r#"namespace Acme.Shop;

/// <summary>Holds orders.</summary>
[ApiController]
[Route("orders")]
public partial class OrdersController : ControllerBase
{
    public OrdersController(Store store) { }
    ~OrdersController() { }

    // lists every order
    [HttpGet]
    public List<Order> List()
    {
        return All();
        List<Order> All() => [];
    }

    public string Name => "orders";
    public int Count { get; set; }
    public int Size { get { return 1; } }
    public Order this[int place] => List()[place];
    public event Action Added { add { } remove { } }
    public event Action Removed;
    public static int operator +(OrdersController left, int right) => right;
    public static implicit operator int(OrdersController value) => 1;
    public enum State { Open, Closed }
    internal readonly struct Point { }
}

public interface IStore { void Save(); private int Own() => 1; }
public record Order(int Id);
public record struct Line(int Id);
public delegate void Changed(string name);
file class Hidden;
"#;
    assert_eq!(
        describe_source(source_text).list_symbols(),
        [
            "Class OrdersController 3<6-29",
            "Method OrdersController.OrdersController 8-8",
            "Method OrdersController.~OrdersController 9-9 private",
            "Method OrdersController.List 11<13-17",
            "Function OrdersController.All 16-16 private",
            "Method OrdersController.Name 19-19",
            "Method OrdersController.Size 21-21",
            "Method OrdersController.this[] 22-22",
            "Method OrdersController.Added 23-23",
            "Method OrdersController.operator + 25-25",
            "Method OrdersController.operator int 26-26",
            "Enum OrdersController.State 27-27",
            "Struct OrdersController.Point 28-28",
            "Method IStore.Save 31-31",
            "Method IStore.Own 31-31 private",
            "Interface IStore 31-31",
            "Class Order 32-32",
            "Struct Line 33-33",
            "Type Changed 34-34",
            "Class Hidden 35-35 private",
        ]
    );
}

#[test]
fn shows_a_nested_type_and_a_member_only_with_a_word_for_it() {
    let source_text = "class Shop\n{\n    void Hide() { }\n    protected internal void Share() { }\n    private protected void Keep() { }\n    class Row { }\n    public class Page { public void Turn() { } }\n}\ninterface IShop { class Row { } void Open(); }\n";
    assert_eq!(
        describe_source(source_text).list_symbols(),
        [
            "Class Shop 1-8",
            "Method Shop.Hide 3-3 private",
            "Method Shop.Share 4-4",
            "Method Shop.Keep 5-5 private",
            "Class Shop.Row 6-6 private",
            "Method Page.Turn 7-7",
            "Class Shop.Page 7-7",
            "Class IShop.Row 9-9",
            "Method IShop.Open 9-9",
            "Interface IShop 9-9",
        ]
    );
}

#[test]
fn names_each_type_with_its_namespace_and_the_types_around_it() {
    let source_text = r"namespace Acme
{
    namespace Shop { class Order { class Line<T> { } } }
    partial class Store<TKey, TValue> : Base<TKey>, IStore where TKey : IEquatable<TKey> { }
}
namespace Acme.Billing { file class Invoice { } }
class Outside { }
";
    assert_eq!(
        describe_source(source_text).list_types(),
        [
            "Acme.Shop|Order [] : ",
            "Acme.Shop|Order.Line`1 [] : ",
            "partial Acme|Store`2 [] : Base`1<IEquatable`1<none>>, IStore",
            "file Acme.Billing|Invoice [] : ",
            "|Outside [] : ",
        ]
    );

    // a namespace line holds the types after it
    let source_text = "namespace Acme.Shop;\n[Serializable] class Order { }\nclass Line(int Id) : Row(Id), IRow { }\n";
    assert_eq!(
        describe_source(source_text).list_types(),
        ["Acme.Shop|Order [Serializable] : ", "Acme.Shop|Line [] : Row, IRow"]
    );
}

#[test]
fn leaves_out_the_very_long_name_of_a_namespace_or_a_container() {
    let long_name = "L".repeat(600);
    let source_text = format!(
        "namespace {long_name} {{ namespace Shop {{ class Order {{\nvoid Save() {{ }} }} }} }}\nclass {long_name} {{\nvoid Load() {{ }}\nclass Row {{\nvoid Add() {{ }} }} }}\n"
    );
    let described_reading = describe_source(&source_text);
    assert_eq!(described_reading.list_types()[0], "Shop|Order [] : ");

    // the type keeps its own name, and its members name no container
    let symbol_texts = described_reading.list_symbols();
    let short_texts: Vec<String> = symbol_texts
        .iter()
        .map(|symbol_text| symbol_text.replace(&long_name, "LONG"))
        .collect();
    assert_eq!(
        short_texts,
        [
            "Class Order 1-2",
            "Method Order.Save 2-2 private",
            "Class LONG 3-6",
            "Method Load 4-4 private",
            "Class Row 5-6 private",
            "Method Row.Add 6-6 private",
        ]
    );
}

#[test]
fn reads_each_form_of_a_using() {
    let source_text = r"extern alias Old;
global using Acme.Shared;
using static System.Math;
using Books = System.Collections.Generic.List<Acme.Book>;
global using Shop = Acme.Shop;
namespace Acme.Web;
using Acme.Inner;
";
    assert_eq!(
        describe_source(source_text).list_imports(),
        [
            "2 global Acme.Shared",
            "3 static System.Math",
            "7 Acme.Inner inside",
            "Books = System.Collections.Generic.List`1<Acme.Book>",
            "global Shop = Acme.Shop",
        ]
    );
}

#[test]
fn lists_the_statements_of_a_program_as_one_function() {
    let source_text = r#"// starts the app
var builder = WebApplication.CreateBuilder(args);
builder.Services.AddScoped<Store>();

Greet("a");
static void Greet(string name) => Console.WriteLine(name);

public partial class Program;
"#;
    let described_reading = describe_source(source_text);
    assert_eq!(
        described_reading.list_symbols(),
        [
            "Function Program 2-6 private",
            "Function Greet 6-6 private",
            "Class Program 8-8",
        ]
    );

    // the variables go on from one statement to the next
    assert_eq!(
        described_reading.list_operations(),
        [
            "2 this.WebApplication.CreateBuilder(this.args)",
            "3 this.WebApplication.CreateBuilder().Services.AddScoped<Store>()",
            "5 Greet(constant)",
            "6 this.Console.WriteLine((string)) @Greet",
        ]
    );
}

#[test]
fn reads_the_first_branch_of_a_condition() {
    let source_text = r"class Shop
{
#if NET10_0_OR_GREATER
    // runs on new versions
    void New() { }
#else
    void Old() { }
#endif
#region the end
    /// <summary>Ends.</summary>
    void Last() { }
#endregion
}
";
    assert_eq!(
        describe_source(source_text).list_symbols(),
        [
            "Class Shop 1-13",
            "Method Shop.New 4<5-5 private",
            "Method Shop.Last 10<11-11 private",
        ]
    );
}

#[test]
fn gives_the_members_of_an_extension_block_the_type_that_they_extend() {
    let source_text = r"static class OrderQueries
{
    extension(IQueryable<Order> orders)
    {
        public IQueryable<Order> Open() => orders.Where(order => order.IsOpen);
        public int Size => orders.Count();
    }
    extension<T>(IEnumerable<T> rows) { public T One() => rows.First(); }
    public static int Old(this Order order, int count) => count;
    public static int Plain(Order order) => 1;
}
";
    let described_reading = describe_source(source_text);
    assert_eq!(
        described_reading.list_functions(),
        [
            "5 OrderQueries.Open(): IQueryable`1<Order> on IQueryable`1<Order> []",
            "8 OrderQueries.One(): <method> on IEnumerable`1<<method>> []",
            "9 OrderQueries.Old(int): int on Order []",
            "10 OrderQueries.Plain(Order): int []",
        ]
    );
    assert_eq!(
        described_reading.list_operations(),
        [
            "5 (IQueryable`1<Order>)[].IsOpen @Open in callless lambda of (IQueryable`1<Order>).Where",
            "5 (IQueryable`1<Order>).Where(?) @Open",
            "6 (IQueryable`1<Order>).Count()",
            "8 (IEnumerable`1<none>).First() @One",
        ]
    );
}

#[test]
fn reads_the_fields_and_the_properties_of_each_type() {
    let source_text = r#"class Store(StoreContext context, ILogger logger)
{
    private const string AllOrders = "select id from orders";
    private const string TopOrders = "select top 5 id from orders";
    static readonly string[] Regions = ["north", "south"];
    static readonly List<string> Names = new() { "a", "b" };
    static readonly List<string> Filled = new();
    readonly string[] changing = ["north"];
    public virtual List<Order>? Orders { get; set; }
    public static string Table => "orders";
    public static string Folder { get; } = "reports";
    public static string Path { get; set; } = "reports";
    int? count, size = 1;
    string ILogger.Name => "own";
}
record Line(int Id, string Name);
enum State { Open, Closed = 2 }
"#;
    assert_eq!(
        describe_source(source_text).list_fields(),
        [
            "Store.context: StoreContext private",
            "Store.logger: ILogger private",
            "Store.AllOrders: string constant every row",
            "Store.TopOrders: string constant",
            "Store.Regions: []<string> fixed size list",
            "Store.Names: List`1<string> fixed size list",
            "Store.Filled: List`1<string>",
            "Store.changing: []<string>",
            "Store.Orders: List`1<Order> virtual",
            "Store.Table: string constant",
            "Store.Folder: string constant",
            "Store.Path: string",
            "Store.count: int",
            "Store.size: int",
            "Store.Name: string private",
            "Line.Id: int",
            "Line.Name: string",
            "State.Open: none constant",
            "State.Closed: none constant",
        ]
    );
}

#[test]
fn marks_a_property_that_loads_its_relation() {
    let source_text = r#"class Post(ILazyLoader loader)
{
    private Author? _author;
    private Action<object, string> LazyLoader { get; set; }
    public Author? Author { get => loader.Load(this, ref _author); set => _author = value; }
    public List<Tag> Tags { get { return LazyLoader.Load(this, ref _tags); } } public Settings Settings => Settings.Load("post");
    public string Title { get; set; }
}
"#;
    assert_eq!(
        describe_source(source_text).list_fields(),
        [
            "Post.loader: ILazyLoader private",
            "Post._author: Author",
            "Post.LazyLoader: Action`2<object, string>",
            "Post.Author: Author loaded on read",
            "Post.Tags: List`1<Tag> loaded on read",
            "Post.Settings: Settings",
            "Post.Title: string",
        ]
    );
}

#[test]
fn reads_the_types_and_the_marks_of_each_function() {
    let source_text = r#"class Shop<TKey> : IShop
{
    public async Task<List<Order>> ListAsync(TKey key, string? name = null, params string[] tags) { return []; }
    void IShop.Close() { }
    public T Read<T>(ref T value, out int count) { count = 1; return value; }
    [Fact, Trait("kind", "slow")] public void Runs([FromBodyAttribute] Order order) { }
    int Outer() { return Inner(2); static int Inner(int value) => value; }
    static Shop() { }
    partial void Keep();
}
interface IShop { void Close(); int Count() => 1; }
"#;
    assert_eq!(
        describe_source(source_text).list_functions(),
        [
            "3 Shop`1.ListAsync(none, string, []<string>): Task`1<List`1<Order>> [] async needs 1 variable arguments",
            "4 Shop`1.Close(): none [] private",
            "5 Shop`1.Read(none, int): <method> []",
            "6 Shop`1.Runs(Order): none [Fact, Trait, FromBody]",
            "7 Shop`1.Outer(): int []",
            "7 Shop`1.Inner(int): int [] local",
            "8 Shop`1.(): none [] private",
            "9 Shop`1.Keep(): none [] no code",
            "11 IShop.Close(): none [] no code",
            "11 IShop.Count(): int []",
        ]
    );
}

#[test]
fn lists_the_names_that_can_come_from_other_files() {
    let source_text = r"using System;
[Audited]
class Shop<TKey> : Base<Order>, IShop where TKey : IKey
{
    Dictionary<string, Line[]>? lines = Lines.All;
    void Run(object value)
    {
        if (value is Closed) throw new ShopException(typeof(Hours).Name);
        if (value is Status.Open) return;
        var row = (Row)value;
        catalog.Find<Book>(nameof(Page));
        State = Other.State;
        Skip: Go();
    }
}
";
    let described_reading = describe_source(source_text);
    let (type_names, value_names) = described_reading.list_used_names();
    assert_eq!(
        type_names,
        [
            "AuditedAttribute",
            "IKey",
            "Order",
            "Base`1",
            "IShop",
            "string",
            "Line",
            "Dictionary`2",
            "object",
            "Closed",
            "Hours",
            "ShopException",
            "Status.Open",
            "Row",
            "Book",
        ]
    );
    assert_eq!(value_names, ["Lines", "Page", "State", "Other"]);
}

#[test]
fn marks_the_lines_of_routes_jobs_and_queries() {
    let source_text = r#"[Route("orders")]
class OrdersController
{
    [HttpGet("all"), Authorize]
    public Task<List<Order>> List() => context.Orders
        .Where(order => order.IsOpen)
        .ToListAsync();
    [Function("sweep")]
    public void Sweep([TimerTrigger("0 0 * * *")] TimerInfo timer) => cache.Get("all");
    void Start()
    {
        app.MapGet("/orders", List); app.MapPost("/orders", Add);
        services.AddHostedService<Reminders>();
        services.AddScoped<Store>();
        connection.QueryAsync<Order>(sql);
        client.GetAsync("/orders");
    }
}
"#;
    let map_lines = describe_source(source_text).reading.map_lines;
    assert_eq!(map_lines.routes, [1, 4, 12]);
    assert_eq!(map_lines.jobs, [9, 13]);
    assert_eq!(map_lines.queries, [7, 15]);
}

#[test]
fn reads_the_code_around_broken_code() {
    let source_text = "class Shop\n{\n    void First() { store.Save(); }\n    void Broken( { ]] \n    void Last() { store.Load(); }\n}\nclass After { void Run() { store.Close(); } }\n";
    let described_reading = describe_source(source_text);
    let symbol_lines = described_reading.list_symbols();
    for expected_line in ["Method Shop.First 3-3 private", "Method After.Run 7-7 private"] {
        assert!(
            symbol_lines.iter().any(|symbol_line| symbol_line == expected_line),
            "{symbol_lines:?}"
        );
    }

    // expect the call in the type after the broken code
    assert!(
        described_reading
            .list_operations()
            .contains(&"7 this.store.Close() @Run".to_owned())
    );
}
