//! Checks the C# candidates of libraries that a repository holds as source, and of private packages that no rule lists.

use crate::marked_checks::assert_marked;

/// Holds a copy of Dapper.
const DAPPER_TEXT: &str = r"using System.Data;

namespace Dapper
{
    public static class SqlMapper
    {
        public static int Execute(this IDbConnection connection, string sql, object param = null)
        {
            using (var command = connection.CreateCommand())
            {
                command.CommandText = sql;
                return command.ExecuteNonQuery();
            }
        }

        public static IEnumerable<T> Query<T>(this IDbConnection connection, string sql, object param = null)
        {
            using (var command = connection.CreateCommand())
            {
                command.CommandText = sql;
                var rows = new List<T>();
                using (var reader = command.ExecuteReader())
                {
                    while (reader.Read()) rows.Add((T)reader.GetValue(0));
                }
                return rows;
            }
        }
    }
}
";

/// Holds a copy of PetaPoco.
const PETA_POCO_TEXT: &str = r#"using System.Data;

namespace PetaPoco
{
    public class Sql
    {
        public Sql Append(string text, params object[] values) => this;
    }

    public class Page<T>
    {
        public List<T> Items { get; set; }
    }

    public class Database : IDisposable
    {
        private readonly IDbConnection _connection;

        public Database(IDbConnection connection)
        {
            _connection = connection;
        }

        public void Dispose() => _connection.Dispose();

        public int Execute(string sql, params object[] args)
        {
            using (var command = CreateCommand(sql, args)) return command.ExecuteNonQuery();
        }

        public T SingleOrDefault<T>(object primaryKey) => Query<T>("where id = @0", primaryKey).SingleOrDefault();

        public object Insert(object poco) => Execute("insert into " + poco.GetType().Name);

        public List<T> Fetch<T>(string sql, params object[] args) => Query<T>(sql, args).ToList();

        public Page<T> Page<T>(long page, long itemsPerPage, string sql, params object[] args)
        {
            return new Page<T> { Items = Fetch<T>(sql + " offset " + page * itemsPerPage, args) };
        }

        public IEnumerable<T> Query<T>(string sql, params object[] args)
        {
            using (var command = CreateCommand(sql, args))
            using (var reader = command.ExecuteReader())
            {
                while (reader.Read()) yield return (T)reader.GetValue(0);
            }
        }

        private IDbCommand CreateCommand(string sql, object[] args)
        {
            var command = _connection.CreateCommand();
            command.CommandText = sql;
            foreach (var arg in args) command.Parameters.Add(arg);
            return command;
        }
    }
}
"#;

/// Holds a copy of sqlite-net.
const SQLITE_TEXT: &str = r"using System.Linq.Expressions;

namespace SQLite
{
    public class TableQuery<T>
    {
        public TableQuery<T> Where(Expression<Func<T, bool>> condition) => this;
        public TableQuery<T> Take(int count) => this;
        public T FirstOrDefault() => default;
        public List<T> ToList() => new List<T>();
    }

    public class SQLiteConnection
    {
        public T Find<T>(object key) => default;
        public int Insert(object row) => 1;
        public int InsertAll(System.Collections.IEnumerable rows) => 1;
        public TableQuery<T> Table<T>() => new TableQuery<T>();
    }
}
";

#[test]
fn reads_the_queries_of_libraries_kept_as_source() {
    let source_text = r#"using System.Data;
using Dapper;
using SQLite;

namespace Shop.Data
{
    public class Order
    {
        public int Id { get; set; }
    }

    public class PetaOrders
    {
        private readonly PetaPoco.Database _database;

        public PetaOrders(PetaPoco.Database database)
        {
            _database = database;
        }

        public void Load(List<int> ids)
        {
            foreach (var id in ids)
            {
                var order = _database.SingleOrDefault<Order>(id); // loopQuery
                _database.Insert(order); // loopQuery
                _database.Execute("update orders set seen = 1 where id = @0", id); // loopQuery
            }
        }

        public List<Order> All() => _database.Fetch<Order>("select * from orders"); // unboundedRead

        public List<Order> Newest() => _database.Fetch<Order>("select top 5 * from orders");

        public PetaPoco.Page<Order> Page(int page) => _database.Page<Order>(page, 20, "select * from orders");
    }

    public class DapperOrders
    {
        private readonly IDbConnection _connection;

        public DapperOrders(IDbConnection connection)
        {
            _connection = connection;
        }

        public void Load(List<int> ids)
        {
            foreach (var id in ids)
            {
                var order = _connection.Query<Order>("select top 1 * from orders where id = @id", new { id }).FirstOrDefault(); // loopQuery
                _connection.Execute("delete from orders where id = @id", new { id }); // loopQuery
            }
        }

        public IEnumerable<Order> All() => _connection.Query<Order>("select * from orders"); // unboundedRead
    }

    public class LiteOrders
    {
        private readonly SQLiteConnection _database;

        public LiteOrders(SQLiteConnection database)
        {
            _database = database;
        }

        public void Load(List<int> ids, List<Order> orders)
        {
            foreach (var id in ids)
            {
                var order = _database.Find<Order>(id); // loopQuery
                var second = _database.Table<Order>().Where(found => found.Id == id).FirstOrDefault(); // loopQuery
            }
            _database.InsertAll(orders);
        }

        public List<Order> All() => _database.Table<Order>().ToList(); // unboundedRead

        public List<Order> Newest() => _database.Table<Order>().Take(5).ToList();
    }
}
"#;
    assert_marked(
        "performance",
        "src/Data/Orders.cs",
        &[
            ("src/Libraries/Dapper.cs", DAPPER_TEXT),
            ("src/Libraries/PetaPoco.cs", PETA_POCO_TEXT),
            ("src/Libraries/SQLite.cs", SQLITE_TEXT),
            ("src/Data/Orders.cs", source_text),
        ],
    );
}

#[test]
fn leaves_out_the_calls_of_a_library_on_itself() {
    // one overload calls the next. only the code that calls the library has the candidate
    let library_text = r#"namespace Hangfire
{
    public static class RecurringJob
    {
        public static void AddOrUpdate(string name, Action job) => AddOrUpdate(name, job, "0 * * * *");

        public static void AddOrUpdate(string name, Action job, string schedule)
        {
        }
    }
}
"#;
    let source_text = r#"using Hangfire;

namespace Shop
{
    public class Schedule
    {
        public void Start() => RecurringJob.AddOrUpdate("close", () => Close()); // workerQueue

        private static void Close()
        {
        }
    }
}
"#;
    let source_files = [
        ("src/Libraries/RecurringJob.cs", library_text),
        ("src/Schedule.cs", source_text),
    ];
    assert_marked("performance", "src/Libraries/RecurringJob.cs", &source_files);
    assert_marked("performance", "src/Schedule.cs", &source_files);
}

#[test]
fn reads_the_repositories_of_a_private_package() {
    let source_text = r#"using Acme.Common.Data;

namespace Shop;

public class Order
{
    public int Id { get; set; }
    public string Name { get; set; } = "";
}

public class OrderService(IRepository<Order> orders, IGenericRepository<Order, int> others, IUnitOfWork unitOfWork, IPriceCalculator prices)
{
    public async Task Load(List<int> ids)
    {
        foreach (var id in ids)
        {
            var order = await orders.GetByIdAsync(id); // loopQuery
            var other = others.Find(id); // loopQuery
            var similar = await orders.SearchAsync(order.Name); // loopQuery
            order.Name = prices.GetName(other);
            await orders.UpdateAsync(order); // loopQuery
            orders.Update(order);
            await unitOfWork.SaveChangesAsync(); // loopQuery
        }
    }

    public async Task LoadAtOnce(List<int> ids)
    {
        var found = await orders.GetByIdsAsync(ids);
        foreach (var order in found) order.Name = prices.GetName(order);
        await unitOfWork.SaveChangesAsync();
    }
}
"#;
    assert_marked(
        "performance",
        "src/OrderService.cs",
        &[("src/OrderService.cs", source_text)],
    );
}

#[test]
fn reads_the_queries_of_a_private_package_on_a_connection() {
    let source_text = r#"using System.Data;
using Acme.Common.Data;
using Microsoft.Data.SqlClient;

namespace Shop;

public class OrderStore(string text)
{
    public void Load(List<int> ids)
    {
        using var connection = new SqlConnection(text);
        connection.Open();
        var schema = connection.GetSchema("Tables");
        foreach (var id in ids)
        {
            var order = connection.FindOrder(id); // loopQuery
            connection.UpdateOrder(order); // loopQuery
            Console.WriteLine(connection.Database + connection.GetType().Name + schema.Rows.Count);
        }
    }

    public void LoadByText(List<string> names)
    {
        foreach (var name in names)
        {
            var rows = SqlHelper.ExecuteDataset(text, CommandType.Text, "select * from orders where name = '" + name + "'"); // loopQuery
            var count = Database.GetValue("select count(*) from orders where name = @0", name); // loopQuery
            Console.WriteLine(rows.Tables.Count + count);
        }
    }
}
"#;
    assert_marked(
        "performance",
        "src/OrderStore.cs",
        &[("src/OrderStore.cs", source_text)],
    );
}
