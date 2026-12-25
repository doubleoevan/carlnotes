//! Checks which type a type parameter of a class, of a method or of an extension method means. Code that knows only the
//! type parameter knows the type that its constraint names.

use crate::support::{list_calls, read_files};

/// Names the file with the generic types.
const MODEL_PATH: &str = "src/Store.cs";

/// Holds an interface and a class with a type parameter, a class that says what it stands for, a class with generic
/// methods and generic extension methods.
const MODEL_TEXT: &str = r"using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;

namespace Acme.Data;

public interface IStore<TRow, TKey>
{
    TRow Find(TKey id);
    Task<TRow> FindAsync(TKey id);
    Task<List<TRow>> ListAsync();
    IQueryable<TRow> Rows { get; }
    TKey ToKey(TRow row);
}

public class Store<T>
{
    public T[] All;
    public T Current { get; }
    public Store<T> Next { get; }
    public T Load(int id) => default;
    public object Raw() => null;
}

public class OrderStore : Store<Order> { }

public class Order { public void Ship() { } }

public class Settings
{
    public T Read<T>() => default;
    public Task<T> ReadAsync<T>(string key) => null;
    public TOut Turn<TIn, TOut>(TIn value) => default;
}

public static class StoreExtensions
{
    public static IQueryable<T> Page<T>(this IQueryable<T> rows, int page, int size = 20) => rows;
    public static T Tracked<T>(this T row) => row;
    public static T Pick<T>(this IEnumerable<T> rows) => default;
    public static TOut Map<TOut>(this object value) => default;
    extension<TItem>(IEnumerable<TItem> source)
    {
        public TItem Middle() => default;
    }
}
";

/// Says whether a method body calls the one method of an order.
fn is_order_shipped(body_text: &str) -> bool {
    has_ship_call(&format!(
        "public class OrderService(IStore<Order, int> orders, OrderStore own, Store<Order> store, Settings settings)\n{{\n    \
         public async Task Run(Order order, object value)\n    {{\n        {body_text}\n    }}\n}}"
    ))
}

/// Says whether the types of a file call the one method of an order.
fn has_ship_call(types_text: &str) -> bool {
    let service_text =
        format!("using System.Linq;\nusing System.Threading.Tasks;\n\nnamespace Acme.Data;\n\n{types_text}\n");
    let read_result = read_files(
        "quality",
        &[(MODEL_PATH, MODEL_TEXT), ("src/OrderService.cs", &service_text)],
    );
    let service_calls = list_calls(&read_result, "src/OrderService.cs");
    service_calls.iter().any(|call_text| call_text.starts_with("Ship "))
}

#[test]
fn takes_the_type_that_a_value_gives_its_type_parameter() {
    for body_text in [
        "orders.Find(1).Ship();",
        "(await orders.FindAsync(1)).Ship();",
        "foreach (var row in await orders.ListAsync()) row.Ship();",
        "orders.Rows.First().Ship();",
        "store.Current.Ship();",
        "store.Next.Next.Current.Ship();",
        "store.All[0].Ship();",
        "own.Load(1).Ship();",
        "own.Current.Ship();",
        "own.All.First().Ship();",
    ] {
        assert!(is_order_shipped(body_text), "{body_text}");
    }
}

#[test]
fn takes_the_type_that_a_call_gives_the_type_parameter_of_a_method() {
    for body_text in [
        "settings.Read<Order>().Ship();",
        "(await settings.ReadAsync<Order>(\"key\")).Ship();",
        "value.Map<Order>().Ship();",
    ] {
        assert!(is_order_shipped(body_text), "{body_text}");
    }
}

#[test]
fn takes_the_type_of_the_extended_value() {
    for body_text in [
        "order.Tracked().Ship();",
        "own.All.Pick().Ship();",
        "own.All.Middle().Ship();",
        "orders.Rows.Where(row => row != null).Page(2).First().Ship();",
    ] {
        assert!(is_order_shipped(body_text), "{body_text}");
    }
}

#[test]
fn takes_the_type_of_a_constraint() {
    for types_text in [
        "public class Runner<TRow> where TRow : Order\n{\n    public void Run(TRow row) => row.Ship();\n}",
        "public class Runner<TRow>(IStore<TRow, int> rows) where TRow : Order, new()\n{\n    public void Run() => rows.Find(1).Ship();\n}",
        "public class Runner<TKey, TRow>\n    where TKey : struct\n    where TRow : Order\n{\n    private TRow _row;\n    public void Run() => _row.Ship();\n}",
        "public class Runner\n{\n    public void Run<TRow>(List<TRow> rows) where TRow : Order\n    {\n        foreach (var row in rows) row.Ship();\n    }\n}",
        "public static class Runners\n{\n    public static void Run<TRow>(this TRow row) where TRow : Order => row.Tracked().Ship();\n}",
        // each type has its own type parameter with the name
        "public class First<TRow>(TRow row) { }\n\npublic class Second<TRow>(TRow row) where TRow : Order\n{\n    public void Run() => row.Ship();\n}",
    ] {
        assert!(has_ship_call(types_text), "{types_text}");
    }

    // the constraint `class` names no type, and the constraint of another class does not count
    for types_text in [
        "public class Runner<TRow> where TRow : class\n{\n    public void Run(TRow row) => row.Ship();\n}",
        "public class First<TRow>(TRow row) where TRow : Order { }\n\npublic class Second<TRow>(TRow row)\n{\n    public void Run() => row.Ship();\n}",
    ] {
        assert!(!has_ship_call(types_text), "{types_text}");
    }
}

#[test]
fn takes_the_type_of_the_constraint_of_a_member() {
    // a value that no type argument fits has the type that the constraint of the member's type names
    let holder_text =
        "public class Holder<TRow> where TRow : Order\n{\n    public TRow Row { get; }\n}\n\npublic class Runner";
    for (value_text, is_known) in [("Holder<Order> holder", true), ("Holder<TOther> holder", true)] {
        let types_text =
            format!("{holder_text}<TOther>({value_text})\n{{\n    public void Run() => holder.Row.Ship();\n}}");
        assert_eq!(has_ship_call(&types_text), is_known, "{value_text}");
    }
}

#[test]
fn leaves_a_type_that_no_type_argument_names() {
    // a value keeps its first type argument alone, and an object can be anything
    for body_text in [
        "own.Raw().Ship();",
        "orders.ToKey(order).Ship();",
        "settings.Read().Ship();",
        "settings.Turn<Settings, Order>(null).Ship();",
    ] {
        assert!(!is_order_shipped(body_text), "{body_text}");
    }
}
