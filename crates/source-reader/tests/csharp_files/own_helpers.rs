//! Checks the C# queries that run through the helpers of a repository or through a class that no rule lists, and the
//! lines of the queries in the repository map.

use crate::marked_checks::assert_marked;
use crate::support::{find_reading, read_files};

/// Holds the helpers of an older app around its database. The last one runs no query.
const HELPERS_TEXT: &str = r#"using System.Data;
using System.Data.SqlClient;

namespace Shop.Data
{
    public static class ShopData
    {
        public static int ExecuteNonQuery(string text, params object[] values)
        {
            using (var connection = new SqlConnection("shop"))
            using (var command = new SqlCommand(text, connection))
                return command.ExecuteNonQuery();
        }

        public static DataTable ExecuteDataTable(string text) => ReadTables(text, 1).Tables[0];

        private static DataSet ReadTables(string text, int count)
        {
            var tables = new DataSet();
            using (var adapter = new SqlDataAdapter(text, "shop")) adapter.Fill(tables);
            return tables;
        }

        public static void Print(string text) => Console.WriteLine(text);
    }

    public class Script
    {
        public int ExecuteNonQuery() => 0;
    }
}
"#;

#[test]
fn follows_the_helpers_of_the_repository() {
    let source_text = r#"using Shop.Data;

namespace Shop
{
    public class Orders
    {
        private readonly Script _script = new Script();

        public void Close(List<int> ids)
        {
            foreach (var id in ids)
            {
                ShopData.ExecuteNonQuery("update orders set is_open = 0 where id = @id", id); // loopQuery
                var rows = ShopData.ExecuteDataTable("select * from orders where id = " + id); // loopQuery
                ShopData.Print("select nothing");
                _script.ExecuteNonQuery();
                CloseOne(id); // loopQuery
            }
        }

        private void CloseOne(int id)
        {
            ShopData.ExecuteNonQuery("update orders set is_open = 0 where id = @id", id);
        }
    }
}
"#;
    let source_files = [("src/Data/ShopData.cs", HELPERS_TEXT), ("src/Orders.cs", source_text)];
    assert_marked("performance", "src/Orders.cs", &source_files);

    // the map lists each call of a helper with a query, the query of the helper and a call with the name of a command
    let read_result = read_files("performance", &source_files);
    let list_queries = |file_path| find_reading(&read_result, file_path).source_file.queries.clone();
    assert_eq!(list_queries("src/Orders.cs"), [13, 14, 16, 17, 23]);
    assert_eq!(list_queries("src/Data/ShopData.cs"), [12, 15, 20]);
}

#[test]
fn finds_the_queries_of_a_class_that_no_rule_lists() {
    // the name of a database command is enough. any other name needs a verb such as `Get` at its start and the text of
    // a query
    let source_text = r#"using Acme.Common.Data;

namespace Shop;

public class Orders(IShopDatabase database, IPrinter printer)
{
    public void Print(List<int> ids, string note)
    {
        foreach (var id in ids)
        {
            var count = database.ExecuteScalar(note); // loopQuery
            var order = database.LoadFirst("select * from orders where id = @0", id); // loopQuery
            var orders = Database.GetList($"select * from orders where id = {id}"); // loopQuery
            var text = printer.GetText("select", id);
            printer.Print("select * from orders");
        }
    }
}
"#;
    assert_marked("performance", "src/Orders.cs", &[("src/Orders.cs", source_text)]);
}

#[test]
fn lists_the_line_of_every_query() {
    let source_text = r#"using Dapper;
using Microsoft.EntityFrameworkCore;

namespace Shop;

public class Order { public int Id { get; set; } }

public class ShopContext : DbContext { public DbSet<Order> Orders { get; set; } }

public class Orders(ShopContext context, System.Data.IDbConnection connection)
{
    public async Task Run(int id)
    {
        var order = await context.Orders
            .Where(order => order.Id == id)
            .FirstOrDefaultAsync();
        connection.Execute("delete from orders where id = @id", new { id });
        foreach (var row in context.Orders.Where(row => row.Id > id)) Console.WriteLine(row.Id);
        await context.SaveChangesAsync();
        Console.WriteLine(new List<Order>().FirstOrDefault());
    }
}
"#;
    let read_result = read_files("performance", &[("src/Orders.cs", source_text)]);
    let query_lines = &find_reading(&read_result, "src/Orders.cs").source_file.queries;
    assert_eq!(*query_lines, [16, 17, 18, 19]);
}
