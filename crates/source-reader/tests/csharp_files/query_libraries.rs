//! Checks which texts a Security read of C# finds in the queries of more database libraries.

use crate::database_libraries::{ORDER_TEXT, assert_orders};
use crate::marked_checks::assert_marked;

#[test]
fn finds_the_unsafe_texts_of_peta_poco_and_n_poco() {
    let source_text = r#"namespace Shop;

public class PetaPocoSearch(PetaPoco.IDatabase database)
{
    public void Find(string name, string sort, int id)
    {
        var first = database.Fetch<Order>("select * from orders where name = '" + name + "' limit 5"); // rawQuery
        var second = database.SingleOrDefault<Order>($"where name = '{name}'"); // rawQuery
        var third = database.Fetch<Order>("where name = @0 limit 5", name);
        var fourth = database.SingleOrDefault<Order>("where id = " + id);
        database.Delete<Order>("where name = '" + name + "'"); // rawQuery
        var query = PetaPoco.Sql.Builder.Select("*").From("orders").Where("name = '" + name + "'"); // rawQuery
        query.OrderBy(sort); // rawQuery
        query.Append("limit @0", id);
        query.Append("and name <> '" + name + "'"); // rawQuery
    }
}

public class NPocoSearch(NPoco.IDatabase database)
{
    public async Task Find(string name)
    {
        var first = await database.FetchAsync<Order>("where name = '" + name + "' limit 5"); // rawQuery
        var second = await database.FirstOrDefaultAsync<Order>("where name = @0", new object[] { name });
        var query = new NPoco.Sql("select * from orders where name = '" + name + "'"); // rawQuery
        var third = new NPoco.Sql().Where("name = '" + name + "'"); // rawQuery
        database.Execute("delete from orders where name = '" + name + "'"); // rawQuery
    }
}
"#;
    assert_orders("security", source_text);
}

#[test]
fn finds_the_unsafe_texts_of_sql_kata() {
    let source_text = r#"using SqlKata.Execution;

namespace Shop;

public class SqlKataSearch(QueryFactory database)
{
    public void Find(string name, string sort)
    {
        var first = database.Query("orders").Where("name", name).OrderBy(sort).Limit(5).Get<Order>();
        var second = database.Query("orders").WhereRaw("name = '" + name + "'").Limit(5).Get<Order>(); // rawQuery
        var third = database.Query("orders").WhereRaw("name = ?", name).Limit(5).Get<Order>();
        var fourth = database.Query("orders").OrderByRaw(sort).Limit(5).Get<Order>(); // rawQuery
        var fifth = database.Query("orders").SelectRaw($"count(*) as {name}").First(); // rawQuery
        database.Statement("delete from orders where name = '" + name + "'"); // rawQuery
        var sixth = database.Select<Order>("select * from orders where name = '" + name + "'"); // rawQuery
    }
}
"#;
    assert_orders("security", source_text);
}

#[test]
fn finds_the_unsafe_texts_of_orm_lite() {
    let source_text = r#"using System.Data;
using ServiceStack.OrmLite;

namespace Shop;

public class OrmLiteSearch(IDbConnection connection)
{
    public void Find(string name, string sort)
    {
        var first = connection.SqlList<Order>("select * from orders where name = '" + name + "' limit 5"); // rawQuery
        var second = connection.SqlList<Order>("select * from orders where name = @name limit 5", new { name });
        connection.ExecuteSql("update orders set name = '' where name = '" + name + "'"); // rawQuery
        connection.ExecuteSql("update orders set name = '' where name = @name", new { name });
        var query = connection.From<Order>().Where(order => order.Name == name).Limit(5);
        query.UnsafeWhere("name = '" + name + "'"); // rawQuery
        query.UnsafeOrderBy(sort); // rawQuery
        var third = connection.Select<Order>(query);
        var fourth = connection.Scalar<int>("select count(*) from orders where name = '" + name + "'"); // rawQuery
    }
}
"#;
    assert_orders("security", source_text);
}

#[test]
fn finds_the_unsafe_texts_of_n_hibernate() {
    let source_text = r#"using NHibernate;
using NHibernate.Criterion;

namespace Shop;

public class HibernateSearch(ISession session)
{
    public void Find(string name, int id)
    {
        var first = session.CreateQuery("from Order o where o.Name = '" + name + "'").SetMaxResults(5).List<Order>(); // rawQuery
        var second = session.CreateSQLQuery($"select * from orders where name = '{name}'").SetMaxResults(5).List(); // rawQuery
        var third = session.CreateCriteria<Order>().Add(Expression.Sql("name = '" + name + "'")).SetMaxResults(5).List<Order>(); // rawQuery
        var fourth = session.CreateQuery("from Order o where o.Name = :name").SetParameter("name", name).SetMaxResults(5).List<Order>();
        var fifth = session.CreateQuery("from Order o where o.Id = " + id).UniqueResult<Order>();
        session.Delete("from Order o where o.Name = '" + name + "'"); // rawQuery
    }
}
"#;
    assert_orders("security", source_text);
}

#[test]
fn finds_the_unsafe_texts_of_other_stores() {
    let source_text = r#"using System.Data;
using Azure.Data.Tables;
using Cassandra;
using Couchbase;
using LiteDB;
using LinqToDB.Data;
using Neo4j.Driver;
using RepoDb;
using SQLite;

namespace Shop;

public class OtherSearch(IFreeSql free, SQLiteAsyncConnection lite, ILiteDatabase documents, IDbConnection connection)
{
    public async Task Find(string name)
    {
        var first = free.Ado.Query<Order>("select * from orders where name = '" + name + "' limit 5"); // rawQuery
        var second = free.Select<Order>().Where("name = '" + name + "'").Limit(5).ToList(); // rawQuery
        var third = free.Select<Order>().Where(order => order.Name == name).Limit(5).ToList();
        var fourth = await lite.QueryAsync<Order>("select * from orders where name = '" + name + "' limit 5"); // rawQuery
        var fifth = await lite.QueryAsync<Order>("select * from orders where name = ? limit 5", name);
        var sixth = documents.Execute("select $ from orders where name = '" + name + "'"); // rawQuery
        var seventh = connection.ExecuteQuery<Order>("select * from orders where name = '" + name + "' limit 5"); // rawQuery
    }

    public async Task Find(Cassandra.ISession cassandra, Couchbase.ICluster cluster, IDriver driver, DataConnection data, TableClient table, string name)
    {
        var first = cassandra.Execute("select * from orders where name = '" + name + "'"); // rawQuery
        var second = new SimpleStatement("select * from orders where name = '" + name + "'"); // rawQuery
        var third = new SimpleStatement("select * from orders where name = ?", name);
        var fourth = await cluster.QueryAsync<Order>("select * from orders where name = '" + name + "'"); // rawQuery
        await using var session = driver.AsyncSession();
        var fifth = await session.RunAsync("match (o:Order {name: '" + name + "'}) return o"); // rawQuery
        var sixth = await session.RunAsync("match (o:Order {name: $name}) return o", new { name });
        data.Execute("delete from orders where name = '" + name + "'"); // rawQuery
        var seventh = table.Query<TableEntity>("PartitionKey eq '" + name + "'"); // rawQuery
        var eighth = table.Query<TableEntity>(TableClient.CreateQueryFilter($"PartitionKey eq {name}"));
        var ninth = table.Query<TableEntity>(entity => entity.PartitionKey == name);
    }
}
"#;
    assert_orders("security", source_text);
}

#[test]
fn finds_the_code_in_a_query_of_dynamic_linq() {
    // a text that only orders the rows runs nothing
    let source_text = r#"using System.Linq.Dynamic.Core;

namespace Shop;

public class DynamicSearch(IQueryable<Order> orders)
{
    public void Find(string name, string sort, string descending)
    {
        var first = orders.Where("Name == \"" + name + "\"").Take(5).ToList(); // dynamicCode
        var second = orders.Where("Name == @0", name).Take(5).ToList();
        var third = orders.OrderBy(sort).Take(5).ToList();
        var fourth = orders.OrderBy(order => order.Name).Take(5).ToList();
        var fifth = orders.OrderBy($"{sort} {descending}").Take(5).ToList();
    }
}
"#;
    assert_orders("security", source_text);
}

#[test]
fn finds_a_joined_text_in_entity_framework_core_2() {
    // a text with values inside gets parameters, and a joined one does not
    let source_text = r#"using Microsoft.EntityFrameworkCore;

namespace Shop
{
    public class User
    {
        public int Id { get; set; }
        public string Name { get; set; }
    }

    public class ShopContext : DbContext
    {
        public DbSet<User> Users { get; set; }
    }

    public class Users
    {
        private readonly ShopContext _context;

        public Users(ShopContext context)
        {
            _context = context;
        }

        public void Find(string name)
        {
            var first = _context.Users.FromSql("select * from users where name = '" + name + "'").First(); // rawQuery
            var second = _context.Users.FromSql($"select * from users where name = {name}").First();
            var text = $"select * from users where name = '{name}'";
            var third = _context.Users.FromSql(text).First(); // rawQuery
            var fourth = _context.Users.FromSql(string.Format("select * from users where name = '{0}'", name)).First(); // rawQuery
            FormattableString safeText = $"select * from users where name = {name}";
            var fifth = _context.Users.FromSql(safeText).First();
            var sixth = _context.Users.FromSql("select * from users where name = {0}", name).First();
            _context.Database.ExecuteSqlCommand("delete from users where name = '" + name + "'"); // rawQuery
        }
    }
}
"#;
    assert_marked("security", "src/Users.cs", &[("src/Users.cs", source_text)]);
}

#[test]
fn leaves_out_the_calls_of_a_library_on_itself() {
    // only the code that calls the library has the candidate
    let library_text = r#"namespace PetaPoco
{
    public class Database
    {
        public List<T> Fetch<T>(string sql) => Query<T>(sql).ToList();

        public Page<T> Page<T>(long page, string sql) => new Page<T> { Items = Fetch<T>(sql + " offset " + page) };

        public IEnumerable<T> Query<T>(string sql) => null;
    }

    public class Page<T> { public List<T> Items { get; set; } }
}
"#;
    let source_text = r#"namespace Shop;

public class Orders(PetaPoco.Database database)
{
    public List<Order> Find(string name) => database.Fetch<Order>("where name = '" + name + "'"); // rawQuery
}
"#;
    let source_files = [
        ("src/Order.cs", ORDER_TEXT),
        ("src/Libraries/PetaPoco.cs", library_text),
        ("src/Orders.cs", source_text),
    ];
    assert_marked("security", "src/Libraries/PetaPoco.cs", &source_files);
    assert_marked("security", "src/Orders.cs", &source_files);
}

#[test]
fn takes_no_lambda_for_a_text() {
    // each of these methods takes a text too
    let source_text = r#"using System.Linq.Dynamic.Core;
using SqlKata.Execution;

namespace Shop;

public class Orders(IQueryable<Order> orders, PetaPoco.IDatabase database, QueryFactory queries)
{
    public void Find(string name)
    {
        orders.Where(order => order.Name == name).Select(order => order.Name).First();
        orders.GroupBy(order => order.Name).Max(group => group.Key);
        queries.Query("orders").Where(query => query.Where("name", name)).First();
        database.Fetch<Order>(PetaPoco.Sql.Builder.Where("name = @0", name));
        orders.Select($"new ({name} as Text)").First(); // dynamicCode
    }
}
"#;
    assert_orders("security", source_text);
}
