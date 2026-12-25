//! Checks the C# candidates of more database libraries: the packages around Dapper, OrmLite, RepoDb, PetaPoco, NPoco,
//! SqlKata, FreeSql and NHibernate.

use crate::marked_checks::assert_marked;

/// Declares the rows of the tests.
pub const ORDER_TEXT: &str = r#"namespace Shop;

public class Order
{
    public virtual int Id { get; set; }
    public virtual string Name { get; set; } = "";
    public virtual int CustomerId { get; set; }
}
"#;

/// Reads a file beside the rows and compares the checks of each line with its comment.
pub fn assert_orders(inspection_kind: &str, source_text: &str) {
    let source_files = [("src/Order.cs", ORDER_TEXT), ("src/Orders.cs", source_text)];
    assert_marked(inspection_kind, "src/Orders.cs", &source_files);
}

#[test]
fn reads_dommel() {
    let source_text = r"using System.Data;
using Dommel;

namespace Shop;

public class DommelOrders(IDbConnection connection)
{
    public async Task Load(List<int> ids, List<Order> orders)
    {
        foreach (var id in ids)
        {
            var first = await connection.GetAsync<Order>(id); // loopQuery
            var second = connection.FirstOrDefault<Order>(order => order.Id == id); // loopQuery
        }
        foreach (var order in orders) await connection.InsertAsync(order); // loopQuery
    }

    public IEnumerable<Order> All() => connection.GetAll<Order>(); // unboundedRead
}
";
    assert_orders("performance", source_text);
}

#[test]
fn reads_dapper_extensions() {
    let source_text = r"using System.Data;
using DapperExtensions;

namespace Shop;

public class DapperExtensionsOrders(IDbConnection connection)
{
    public void Load(List<int> ids, List<Order> orders)
    {
        foreach (var id in ids)
        {
            var first = connection.Get<Order>(id); // loopQuery
        }
        foreach (var order in orders) connection.Insert(order); // loopQuery
    }

    public IEnumerable<Order> All() => connection.GetList<Order>(); // unboundedRead
}
";
    assert_orders("performance", source_text);
}

#[test]
fn reads_fast_crud() {
    let source_text = r"using System.Data;
using Dapper.FastCrud;

namespace Shop;

public class FastCrudOrders(IDbConnection connection)
{
    public async Task Load(List<int> ids, List<Order> orders)
    {
        foreach (var id in ids)
        {
            var first = await connection.GetAsync(new Order { Id = id }); // loopQuery
        }
        foreach (var order in orders) await connection.UpdateAsync(order); // loopQuery
    }
}
";
    assert_orders("performance", source_text);
}

#[test]
fn reads_simple_crud() {
    let source_text = r#"using System.Data;
using Dapper;

namespace Shop;

public class SimpleCrudOrders(IDbConnection connection)
{
    public async Task Load(List<int> ids, List<Order> orders)
    {
        foreach (var id in ids)
        {
            var first = await connection.GetAsync<Order>(id); // loopQuery
            var count = connection.RecordCount<Order>("where id = @id", new { id }); // loopQuery
        }
        foreach (var order in orders) connection.Update(order); // loopQuery
    }

    public IEnumerable<Order> All() => connection.GetList<Order>(); // unboundedRead

    public IEnumerable<Order> Page(int page) => connection.GetListPaged<Order>(page, 20, "", "name");
}
"#;
    assert_orders("performance", source_text);
}

#[test]
fn reads_orm_lite() {
    let source_text = r#"using ServiceStack.Data;
using ServiceStack.OrmLite;

namespace Shop;

public class OrmLiteOrders(IDbConnectionFactory factory)
{
    public async Task Load(List<int> ids, List<Order> orders)
    {
        using var connection = factory.Open();
        foreach (var id in ids)
        {
            var first = connection.SingleById<Order>(id); // loopQuery
            var second = connection.Select<Order>(order => order.Id == id); // loopQuery unboundedRead
            await connection.UpdateOnlyFieldsAsync(new Order { Name = "" }, order => order.Name, order => order.Id == id); // loopQuery
        }
        foreach (var order in orders) connection.Save(order); // loopQuery
        connection.InsertAll(orders);
    }

    public List<Order> All()
    {
        using var connection = factory.OpenDbConnection();
        return connection.Select<Order>(); // unboundedRead
    }

    public List<Order> Page()
    {
        using var connection = factory.OpenDbConnection();
        return connection.Select(connection.From<Order>().OrderBy(order => order.Name).Limit(20));
    }
}
"#;
    assert_orders("performance", source_text);
}

#[test]
fn reads_repo_db() {
    let source_text = r"using System.Data;
using RepoDb;

namespace Shop;

public class RepoDbOrders(IDbConnection connection)
{
    public async Task Load(List<int> ids, List<Order> orders)
    {
        foreach (var id in ids)
        {
            var first = connection.Query<Order>(order => order.Id == id).FirstOrDefault(); // loopQuery
            var second = await connection.ExistsAsync<Order>(order => order.Id == id); // loopQuery
        }
        foreach (var order in orders) await connection.InsertAsync(order); // loopQuery
        await connection.InsertAllAsync(orders);
    }

    public IEnumerable<Order> All() => connection.QueryAll<Order>(); // unboundedRead
}
";
    assert_orders("performance", source_text);
}

#[test]
fn reads_peta_poco_and_n_poco() {
    let source_text = r#"namespace Shop;

public class PetaPocoOrders(PetaPoco.IDatabase database)
{
    public void Load(List<int> ids)
    {
        foreach (var id in ids)
        {
            var first = database.SingleOrDefault<Order>(id); // loopQuery
            database.Execute("update orders set name = '' where id = @0", id); // loopQuery
        }
    }

    public List<Order> All() => database.Fetch<Order>("select * from orders"); // unboundedRead

    public List<Order> Newest() => database.Fetch<Order>("select top 20 * from orders order by id desc");

    public PetaPoco.Page<Order> Page(int page) => database.Page<Order>(page, 20, "select * from orders");
}

public class NPocoOrders(NPoco.IDatabase database)
{
    public async Task Load(List<int> ids, List<Order> orders)
    {
        foreach (var id in ids)
        {
            var first = await database.SingleByIdAsync<Order>(id); // loopQuery
        }
        foreach (var order in orders) await database.InsertAsync(order); // loopQuery
        await database.InsertBatchAsync(orders);
    }

    public Task<List<Order>> All() => database.FetchAsync<Order>("select * from orders"); // unboundedRead
}
"#;
    assert_orders("performance", source_text);
}

#[test]
fn reads_sql_kata() {
    let source_text = r#"using SqlKata.Execution;

namespace Shop;

public class SqlKataOrders(QueryFactory database)
{
    public async Task Load(List<int> ids)
    {
        foreach (var id in ids)
        {
            var first = await database.Query("orders").Where("id", id).FirstOrDefaultAsync<Order>(); // loopQuery
            database.Query("orders").Where("id", id).Update(new { name = "" }); // loopQuery
        }
    }

    public IEnumerable<Order> All() => database.Query("orders").Get<Order>(); // unboundedRead

    public IEnumerable<Order> Page() => database.Query("orders").OrderBy("name").Limit(20).Get<Order>();
}
"#;
    assert_orders("performance", source_text);
}

#[test]
fn reads_free_sql() {
    let source_text = r"using FreeSql;

namespace Shop;

public class FreeSqlOrders(IFreeSql database, IBaseRepository<Order> orders)
{
    public async Task Load(List<int> ids, List<Order> changed)
    {
        foreach (var id in ids)
        {
            var first = await database.Select<Order>().Where(order => order.Id == id).ToOneAsync(); // loopQuery
            var second = await orders.Where(order => order.Id == id).FirstAsync(); // loopQuery
            await database.Delete<Order>().Where(order => order.Id == id).ExecuteAffrowsAsync(); // loopQuery
        }
        foreach (var order in changed) await orders.UpdateAsync(order); // loopQuery
        await database.Insert(changed).ExecuteAffrowsAsync();
    }

    public List<Order> All() => database.Select<Order>().ToList(); // unboundedRead

    public List<Order> Page() => database.Select<Order>().OrderBy(order => order.Name).Limit(20).ToList();
}
";
    assert_orders("performance", source_text);
}

#[test]
fn reads_n_hibernate() {
    let source_text = r#"using NHibernate;
using NHibernate.Criterion;
using NHibernate.Linq;

namespace Shop;

public class HibernateOrders(ISession session, ISessionFactory factory)
{
    public void Load(List<int> ids)
    {
        foreach (var id in ids)
        {
            var first = session.Get<Order>(id); // loopQuery
            var second = session.Query<Order>().FirstOrDefault(order => order.Id == id); // loopQuery
            var third = session.QueryOver<Order>().Where(order => order.Id == id).SingleOrDefault(); // loopQuery
            var fourth = session.CreateQuery("from Order o where o.Id = :id").SetParameter("id", id).UniqueResult<Order>(); // loopQuery
            var fifth = session.CreateCriteria<Order>().Add(Restrictions.Eq("Id", id)).List<Order>(); // loopQuery unboundedRead
            session.Flush(); // loopQuery
        }
        var many = session.Query<Order>().Where(order => ids.Contains(order.Id)).Take(100).ToList();
    }

    public IList<Order> All() => session.QueryOver<Order>().List(); // unboundedRead

    public IList<Order> Page() => session.CreateCriteria<Order>().AddOrder(NHibernate.Criterion.Order.Asc("Name")).SetMaxResults(20).List<Order>();

    public async Task<List<Order>> Named(string name)
    {
        using var own = factory.OpenSession();
        return await own.Query<Order>().Where(order => order.Name == name).ToListAsync(); // unboundedRead
    }

    public void Store(List<Order> orders)
    {
        using var stateless = factory.OpenStatelessSession();
        foreach (var order in orders) stateless.Insert(order); // loopQuery
    }
}
"#;
    assert_orders("performance", source_text);
}
