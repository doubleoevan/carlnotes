//! Checks the C# candidates of the databases on a device, of bulk copies, data adapters and the older object context,
//! and of the clients of other stores.

use crate::database_libraries::assert_orders;

#[test]
fn reads_the_databases_of_a_device() {
    let source_text = r#"using LiteDB;
using SQLite;

namespace Shop;

public class SQLiteOrders(SQLiteAsyncConnection database)
{
    public async Task Load(List<int> ids, List<Order> orders)
    {
        foreach (var id in ids)
        {
            var first = await database.Table<Order>().Where(order => order.Id == id).FirstOrDefaultAsync(); // loopQuery
            var second = await database.FindAsync<Order>(id); // loopQuery
        }
        foreach (var order in orders) await database.InsertAsync(order); // loopQuery
        await database.InsertAllAsync(orders);
    }

    public Task<List<Order>> All() => database.Table<Order>().ToListAsync(); // unboundedRead

    public Task<List<Order>> Newest() => database.Table<Order>().OrderByDescending(order => order.Id).Take(20).ToListAsync();
}

public class LiteDBOrders(ILiteDatabase database)
{
    public void Load(List<int> ids)
    {
        var orders = database.GetCollection<Order>("orders");
        foreach (var id in ids)
        {
            var first = orders.FindById(id); // loopQuery
            var second = orders.Query().Where(order => order.Id == id).FirstOrDefault(); // loopQuery
        }
    }

    public List<Order> All() => database.GetCollection<Order>("orders").FindAll().ToList(); // unboundedRead
}
"#;
    assert_orders("performance", source_text);
}

#[test]
fn reads_bulk_copies() {
    let source_text = r"using EFCore.BulkExtensions;
using Microsoft.EntityFrameworkCore;

namespace Shop;

public class ShopContext(DbContextOptions<ShopContext> options) : DbContext(options)
{
    public DbSet<Order> Orders => Set<Order>();
}

public class BulkOrders(ShopContext context)
{
    public async Task Store(List<List<Order>> stores)
    {
        foreach (var orders in stores) await context.BulkInsertAsync(orders); // loopQuery
    }

    public async Task StoreAll(List<Order> orders)
    {
        foreach (var part in orders.Chunk(500)) await context.BulkInsertOrUpdateAsync(part);
    }
}
";
    assert_orders("performance", source_text);
}

#[test]
fn reads_a_data_adapter() {
    let source_text = r#"using System.Data;
using System.Data.Common;

namespace Shop;

public class AdapterOrders(DbConnection connection, DbDataAdapter adapter)
{
    public DataSet Load(List<int> ids)
    {
        var found = new DataSet();
        foreach (var id in ids)
        {
            using var command = connection.CreateCommand();
            command.CommandText = "select * from orders where id = @id";
            adapter.SelectCommand = command;
            adapter.Fill(found); // loopQuery
        }
        return found;
    }
}
"#;
    assert_orders("performance", source_text);
}

#[test]
fn reads_the_older_object_context() {
    let source_text = r#"using System.Data.Entity;
using System.Data.Entity.Core.Objects;
using System.Data.Entity.Infrastructure;

namespace Shop;

public class OlderContext : DbContext
{
    public DbSet<Order> Orders { get; set; } = null!;

    public ObjectResult<Order> OrdersOf(int customerId) =>
        ((IObjectContextAdapter)this).ObjectContext.ExecuteFunction<Order>("OrdersOf", new ObjectParameter("customerId", customerId));
}

public class OlderOrders(OlderContext context)
{
    public void Load(List<int> customerIds)
    {
        foreach (var customerId in customerIds)
        {
            var orders = context.OrdersOf(customerId).ToList(); // loopQuery
        }
    }

    public List<Order> All(ObjectContext older) => older.CreateObjectSet<Order>().ToList(); // unboundedRead
}
"#;
    assert_orders("performance", source_text);
}

#[test]
fn reads_cassandra() {
    let source_text = r#"using Cassandra;
using Cassandra.Mapping;

namespace Shop;

public class CassandraOrders(Cassandra.ISession session, IMapper mapper)
{
    public async Task Load(List<string> ids)
    {
        var statement = await session.PrepareAsync("select * from orders where id = ?");
        foreach (var id in ids)
        {
            var rows = await session.ExecuteAsync(statement.Bind(id)); // loopQuery
            var order = await mapper.FirstOrDefaultAsync<Order>("where id = ?", id); // loopQuery
        }
    }
}
"#;
    assert_orders("performance", source_text);
}

#[test]
fn reads_couchbase() {
    let source_text = r#"using Couchbase;
using Couchbase.KeyValue;

namespace Shop;

public class CouchbaseOrders(ICluster cluster, IBucket bucket)
{
    public async Task Load(List<string> ids)
    {
        var orders = await bucket.DefaultCollectionAsync();
        foreach (var id in ids)
        {
            using var found = await orders.GetAsync(id); // loopQuery
            await bucket.Scope("shop").Collection("seen").UpsertAsync(id, true); // loopQuery
            var rows = await cluster.QueryAsync<Order>("select * from orders where id = $id", options => options.Parameter("id", id)); // loopQuery
        }
    }
}
"#;
    assert_orders("performance", source_text);
}

#[test]
fn reads_firestore() {
    // one document is no read of every row
    let source_text = r#"using Google.Cloud.Firestore;

namespace Shop;

public class FirestoreOrders(FirestoreDb database)
{
    public async Task Load(List<string> ids, List<Order> orders)
    {
        foreach (var id in ids)
        {
            var found = await database.Collection("orders").Document(id).GetSnapshotAsync(); // loopQuery
        }
        foreach (var order in orders) await database.Collection("orders").AddAsync(order); // loopQuery
    }

    public Task<QuerySnapshot> All() => database.Collection("orders").GetSnapshotAsync(); // unboundedRead

    public Task<QuerySnapshot> Newest() => database.Collection("orders").OrderByDescending("name").Limit(20).GetSnapshotAsync();
}
"#;
    assert_orders("performance", source_text);
}

#[test]
fn reads_neo4j() {
    let source_text = r#"using Neo4j.Driver;

namespace Shop;

public class GraphOrders(IDriver driver)
{
    public async Task Load(List<string> ids)
    {
        await using var session = driver.AsyncSession();
        foreach (var id in ids)
        {
            var found = await session.RunAsync("match (o:Order {id: $id}) return o", new { id }); // loopQuery
        }
    }
}
"#;
    assert_orders("performance", source_text);
}

#[test]
fn reads_elasticsearch() {
    let source_text = r"using Elastic.Clients.Elasticsearch;
using Nest;

namespace Shop;

public class NestOrders(IElasticClient client)
{
    public async Task Load(List<string> ids, List<Order> orders)
    {
        foreach (var id in ids)
        {
            var first = await client.GetAsync<Order>(id); // loopQuery
            var second = await client.SearchAsync<Order>(search => search.Query(query => query.Term(term => term.Name, id))); // loopQuery
        }
        foreach (var order in orders) await client.IndexDocumentAsync(order); // loopQuery
        await client.IndexManyAsync(orders);
    }
}

public class ElasticOrders(ElasticsearchClient client)
{
    public async Task Store(List<Order> orders)
    {
        foreach (var order in orders) await client.IndexAsync(order); // loopQuery
        await client.IndexManyAsync(orders);
    }
}
";
    assert_orders("performance", source_text);
}

#[test]
fn reads_the_older_azure_tables() {
    let source_text = r#"using Microsoft.Azure.Cosmos.Table;

namespace Shop;

public class TableOrders(CloudTableClient client)
{
    public async Task Load(List<string> ids)
    {
        var table = client.GetTableReference("orders");
        foreach (var id in ids)
        {
            var found = await table.ExecuteAsync(TableOperation.Retrieve<TableEntity>("orders", id)); // loopQuery
        }
    }
}
"#;
    assert_orders("performance", source_text);
}
