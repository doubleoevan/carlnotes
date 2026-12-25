//! Checks the C# loops that work on a part of a list or on a limited number of rows at a time, and the migrations of
//! FluentMigrator and DbUp.

use crate::marked_checks::assert_marked;
use crate::support::{list_checks, read_files, read_part};

/// Declares the context and its rows.
const CONTEXT_TEXT: &str = r"using Microsoft.EntityFrameworkCore;

namespace Shop.Data;

public class Order
{
    public int Id { get; set; }
    public bool IsOld { get; set; }
}

public class ShopContext(DbContextOptions<ShopContext> options) : DbContext(options)
{
    public DbSet<Order> Orders => Set<Order>();
}
";

/// Declares helpers for lists.
const EXTENSIONS_TEXT: &str = r"namespace Shop.Data;

public static class ListExtensions
{
    public static IEnumerable<IEnumerable<T>> InGroupsOf<T>(this IEnumerable<T> source, int groupSize)
    {
        var group = new List<T>();
        foreach (var item in source)
        {
            group.Add(item);
            if (group.Count < groupSize) continue;
            yield return group;
            group = [];
        }
        if (group.Count > 0) yield return group;
    }

    public static void Each<T>(this IEnumerable<T> source, Action<T> action)
    {
        foreach (var item in source) action(item);
    }
}
";

#[test]
fn trusts_a_loop_over_batches() {
    let source_text = r"using Microsoft.EntityFrameworkCore;
using Shop.Data;
using Z.EntityFramework.Plus;

namespace Shop;

public class OrderBatches(ShopContext context)
{
    public async Task LoadParts(List<int> ids)
    {
        foreach (var group in ids.InGroupsOf(100))
        {
            var count = await context.Orders.CountAsync(order => group.Contains(order.Id));
        }
        foreach (var part in Split(ids))
        {
            var count = await context.Orders.CountAsync(order => part.Contains(order.Id));
        }
        foreach (var id in ToShortList(ids))
        {
            var order = await context.Orders.FirstOrDefaultAsync(order => order.Id == id); // loopQuery
        }
    }

    public void DeleteOld()
    {
        while (true)
        {
            var count = context.Orders.Where(order => order.IsOld).Take(1000).Delete();
            if (count == 0) break;
        }
        var old = context.Orders.Where(order => order.IsOld).Take(1000);
        while (old.Any())
        {
            old.Delete();
        }
    }

    public void LoadEach(List<int> ids)
    {
        ids.Each(id =>
        {
            var order = context.Orders.First(order => order.Id == id); // loopQuery
        });
    }

    private static List<List<int>> Split(List<int> ids) => [ids];

    private static List<int> ToShortList(List<int> ids) => ids.Distinct().ToList();
}
";
    assert_marked(
        "performance",
        "src/OrderBatches.cs",
        &[
            ("src/Data/ShopContext.cs", CONTEXT_TEXT),
            ("src/Data/ListExtensions.cs", EXTENSIONS_TEXT),
            ("src/OrderBatches.cs", source_text),
        ],
    );
}

#[test]
fn trusts_a_loop_over_the_batches_of_another_part() {
    let source_file = (
        "src/OrderCleanup.cs",
        r#"using System.Data;
using Dapper;
using Shop.Data;

namespace Shop;

public class OrderCleanup(IDbConnection connection)
{
    public void Delete(List<int> ids)
    {
        foreach (var group in ids.InGroupsOf(100))
        {
            connection.Execute("delete from orders where id in @group", new { group });
        }
        foreach (var id in ids.Distinct())
        {
            connection.Execute("delete from orders where id = @id", new { id });
        }
    }
}
"#,
    );
    let source_files = [source_file, ("src/Data/ListExtensions.cs", EXTENSIONS_TEXT)];
    let whole_result = read_files("performance", &source_files);
    assert_eq!(
        list_checks(&whole_result, source_file.0),
        ["loopQuery:17 C# IDbConnection.Execute"]
    );

    // the part can't see what the helper returns, so it says no more than the whole read
    let selected_paths = [source_file.0, source_files[1].0];
    let part_result = read_part("performance", &source_files, &selected_paths, &selected_paths[1..]);
    assert_eq!(
        list_checks(&part_result, source_file.0),
        list_checks(&whole_result, source_file.0)
    );
}

#[test]
fn clears_the_migrations_of_fluent_migrator_and_db_up() {
    let source_text = r#"using System.Data;
using Dapper;
using DbUp.Engine;
using FluentMigrator;

namespace Shop.Updates;

[Migration(20250102)]
public class AddNames : ForwardOnlyMigration
{
    public override void Up()
    {
        Execute.WithConnection((connection, transaction) =>
        {
            foreach (var id in connection.Query<int>("select id from orders", transaction: transaction))
                connection.Execute("update orders set name = '' where id = @id", new { id }, transaction);
        });
    }
}

public class AddCodes : IScript
{
    public string ProvideScript(Func<IDbCommand> dbCommandFactory)
    {
        foreach (var code in new[] { "a", "b", Environment.MachineName }.ToList())
        {
            using var command = dbCommandFactory();
            command.CommandText = "insert into codes (code) values (@code)";
            command.ExecuteNonQuery();
        }
        return "";
    }
}
"#;
    assert_marked(
        "performance",
        "src/Updates/AddNames.cs",
        &[("src/Updates/AddNames.cs", source_text)],
    );
}
