//! Checks the C# candidates of the packages whose own classes run queries: the older Entity Framework, ASP.NET Core
//! Identity, MongoDB, ABP, Ardalis.Specification, LINQ to DB, SqlSugar, Marten, RavenDB, YesSql, Dapper.Contrib,
//! NHibernate, Azure Cosmos DB, DynamoDB and Azure Tables.

use crate::marked_checks::assert_marked;

/// Names the file that the tests read.
const STORE_PATH: &str = "src/VisitStore.cs";

/// Checks the marks of a method's body. `start_text` holds the usings and the types around the method up to its body.
fn assert_body(start_text: &str, body_text: &str) {
    let source_text = format!("{start_text}\n    {{\n{body_text}\n    }}\n}}\n");
    assert_marked("performance", STORE_PATH, &[(STORE_PATH, &source_text)]);
}

#[test]
fn reads_the_older_entity_framework() {
    let start_text = r"using System.Data.Entity;

namespace Acme.Clinic;

public class Visit { public int Id { get; set; } }

public class ClinicContext : DbContext
{
    public DbSet<Visit> Visits { get; set; }
    public IDbSet<Visit> OldVisits { get; set; }
}

public class VisitStore(ClinicContext db)
{
    public async Task Run(List<int> ids)";
    assert_body(
        start_text,
        r#"        foreach (var id in ids)
        {
            await db.Visits.FindAsync(id); // loopQuery
            db.OldVisits.Find(id); // loopQuery
            await db.Visits.FirstOrDefaultAsync(visit => visit.Id == id); // loopQuery
            await db.SaveChangesAsync(); // loopQuery
            db.SaveChanges(); // loopQuery
            db.Database.ExecuteSqlCommand("delete from visits where id = @p0", id); // loopQuery
            db.Database.SqlQuery<int>("select count(*) from visits").First(); // loopQuery
            db.Entry(new Visit()).Reload(); // loopQuery
        }
        await db.Visits.ToListAsync(); // unboundedRead
        db.OldVisits.ToList(); // unboundedRead
        db.Database.SqlQuery<Visit>("select * from visits").ToList(); // unboundedRead
        db.Visits.SqlQuery("select * from visits").ToList(); // unboundedRead
        await db.Visits.OrderBy(visit => visit.Id).Take(20).ToListAsync();
        db.Database.SqlQuery<Visit>("select top 20 * from visits").ToList();
        await db.Visits.FindAsync(3);"#,
    );
}

#[test]
fn reads_the_managers_of_identity() {
    let start_text = r"using Microsoft.AspNetCore.Identity;

namespace Acme.Clinic;

public class Member : IdentityUser { }

public class MemberManager(IUserStore<Member> store) : UserManager<Member>(store) { }

public class VisitStore(UserManager<Member> users, MemberManager members, RoleManager<IdentityRole> roles)
{
    public async Task Run(List<Member> found, List<string> names)";
    assert_body(
        start_text,
        r#"        foreach (var user in found)
        {
            await users.GetRolesAsync(user); // loopQuery
            await users.AddToRoleAsync(user, "admin"); // loopQuery
            await members.UpdateAsync(user); // loopQuery
            users.NormalizeName("ann");
        }
        foreach (var name in names)
        {
            await users.FindByNameAsync(name); // loopQuery
            await roles.RoleExistsAsync(name); // loopQuery
        }
        await users.GetRolesAsync(found[0]);
        await users.GetUsersInRoleAsync("admin"); // unboundedRead
        await users.Users.ToListAsync(); // unboundedRead
        await users.Users.Take(20).ToListAsync();"#,
    );
}

#[test]
fn reads_the_collections_of_mongo() {
    let start_text = r"using MongoDB.Driver;

namespace Acme.Clinic;

public class Visit { public int Id { get; set; } public bool IsOpen { get; set; } }

public class VisitStore(IMongoCollection<Visit> collection, IMongoDatabase database)
{
    public async Task Run(List<int> ids, Visit visit)";
    assert_body(
        start_text,
        r#"        foreach (var id in ids)
        {
            await collection.Find(row => row.Id == id).FirstOrDefaultAsync(); // loopQuery
            await collection.InsertOneAsync(visit); // loopQuery
            await collection.ReplaceOneAsync(row => row.Id == id, visit); // loopQuery
            await collection.CountDocumentsAsync(row => row.Id == id); // loopQuery
            await database.GetCollection<Visit>("visits").DeleteOneAsync(row => row.Id == id); // loopQuery
        }
        await collection.InsertManyAsync(new[] { visit });
        await collection.Find(row => row.IsOpen).ToListAsync(); // unboundedRead
        await collection.Find(row => row.IsOpen).SortBy(row => row.Id).ToListAsync(); // unboundedRead
        await collection.Find(row => row.IsOpen).Limit(20).ToListAsync();
        await collection.AsQueryable().Where(row => row.IsOpen).ToListAsync(); // unboundedRead
        await collection.Aggregate().Limit(20).ToListAsync();"#,
    );
}

#[test]
fn reads_the_repositories_of_abp() {
    let start_text = r"using Volo.Abp.Domain.Repositories;

namespace Acme.Clinic;

public class Visit { public Guid Id { get; set; } public bool IsOpen { get; set; } }

public interface IVisitRepository : IRepository<Visit, Guid> { }

public class VisitStore(IRepository<Visit, Guid> visits, IVisitRepository ownVisits)
{
    public async Task Run(List<Guid> ids, List<Visit> rows)";
    assert_body(
        start_text,
        r"        foreach (var id in ids)
        {
            await visits.GetAsync(id); // loopQuery
            await ownVisits.FindAsync(id); // loopQuery
            await visits.DeleteAsync(id); // loopQuery
        }
        foreach (var row in rows)
        {
            await visits.InsertAsync(row);
            await visits.InsertAsync(row, autoSave: true); // loopQuery
            await ownVisits.UpdateAsync(row, true); // loopQuery
            await visits.DeleteAsync(row);
        }
        await visits.InsertManyAsync(rows, autoSave: true);
        await visits.GetListAsync(); // unboundedRead
        await ownVisits.GetListAsync(visit => visit.IsOpen); // unboundedRead
        await visits.GetPagedListAsync(0, 20, nameof(Visit.Id));",
    );
}

#[test]
fn reads_the_repositories_of_ardalis() {
    let start_text = r"using Ardalis.Specification;

namespace Acme.Clinic;

public class Visit { public int Id { get; set; } }

public class OpenVisits : Specification<Visit> { }

public interface IReadStore<T> : IReadRepositoryBase<T> where T : class { }

public class VisitStore(IRepositoryBase<Visit> visits, IReadStore<Visit> readStore)
{
    public async Task Run(List<int> ids, List<Visit> rows)";
    assert_body(
        start_text,
        r"        foreach (var id in ids)
        {
            await visits.GetByIdAsync(id); // loopQuery
            await readStore.FirstOrDefaultAsync(new OpenVisits()); // loopQuery
        }
        foreach (var row in rows)
            await visits.UpdateAsync(row); // loopQuery
        await visits.UpdateRangeAsync(rows);
        await readStore.ListAsync(); // unboundedRead

        // a specification can hold a limit
        await readStore.ListAsync(new OpenVisits());",
    );
}

#[test]
fn reads_a_context_that_is_a_type_parameter() {
    let start_text = r"using Microsoft.EntityFrameworkCore;

namespace Acme.Clinic;

public class Visit { public int Id { get; set; } }

public class VisitStore<TContext, TRow>(TContext context, IDbContextFactory<TContext> contexts)
    where TContext : DbContext
    where TRow : Visit
{
    private Task<TContext> OpenAsync() => contexts.CreateDbContextAsync();

    public async Task Run(List<int> ids)";
    assert_body(
        start_text,
        r"        await using var own = await OpenAsync();
        foreach (var id in ids)
        {
            await context.FindAsync<Visit>(id); // loopQuery
            await context.Set<TRow>().FirstOrDefaultAsync(row => row.Id == id); // loopQuery
            await own.SaveChangesAsync(); // loopQuery
        }
        await context.Set<TRow>().ToListAsync(); // unboundedRead
        await context.Set<TRow>().Take(20).ToListAsync();
        await context.SaveChangesAsync();",
    );
}

#[test]
fn reads_the_tables_of_linq_to_db() {
    let start_text = r"using LinqToDB;
using LinqToDB.Async;
using LinqToDB.Data;

namespace Acme.Clinic;

public class Visit { public int Id { get; set; } }

public class ClinicData(DataOptions options) : DataConnection(options)
{
    public ITable<Visit> Visits => this.GetTable<Visit>();
}

public class VisitStore(ClinicData data)
{
    public async Task Run(List<int> ids, List<Visit> rows)";
    assert_body(
        start_text,
        r#"        foreach (var id in ids)
        {
            await data.Visits.FirstOrDefaultAsync(visit => visit.Id == id); // loopQuery
            await data.GetTable<Visit>().Where(visit => visit.Id == id).DeleteAsync(); // loopQuery
            await data.ExecuteAsync("update visits set is_open = false"); // loopQuery
        }
        foreach (var row in rows)
        {
            await data.InsertAsync(row); // loopQuery
            data.Update(row); // loopQuery
        }
        await data.BulkCopyAsync(rows);
        await data.Visits.ToListAsync(); // unboundedRead
        await data.Visits.Take(20).ToListAsync();"#,
    );
}

#[test]
fn reads_the_clients_of_sql_sugar() {
    let start_text = r"using SqlSugar;

namespace Acme.Clinic;

public class Visit { public int Id { get; set; } }

public class VisitClient(ISqlSugarClient database) : SimpleClient<Visit>(database);

public class VisitStore(ISqlSugarClient database, VisitClient visits)
{
    public async Task Run(List<int> ids, List<Visit> rows)";
    assert_body(
        start_text,
        r"        foreach (var id in ids)
        {
            await database.Queryable<Visit>().Where(visit => visit.Id == id).FirstAsync(); // loopQuery
            await visits.GetByIdAsync(id); // loopQuery
        }
        foreach (var row in rows)
        {
            await database.Updateable(row).ExecuteCommandAsync(); // loopQuery
            database.Insertable(row).ExecuteCommand(); // loopQuery
        }
        await database.Insertable(rows).ExecuteCommandAsync();
        await database.Queryable<Visit>().ToListAsync(); // unboundedRead
        database.Queryable<Visit>().WhereIF(ids.Count > 0, visit => visit.Id == ids[0]).ToList(); // unboundedRead
        await database.Queryable<Visit>().Take(20).ToListAsync();",
    );
}

#[test]
fn reads_the_sessions_of_document_stores() {
    let marten_text = r"using Marten;

namespace Acme.Clinic;

public class Visit { public int Id { get; set; } }

public class VisitStore(IDocumentSession session, IDocumentStore store)
{
    public async Task Run(List<int> ids, List<Visit> rows)";
    assert_body(
        marten_text,
        r"        await using var query = store.QuerySession();
        foreach (var id in ids)
        {
            await session.LoadAsync<Visit>(id); // loopQuery
            await query.Query<Visit>().Where(visit => visit.Id == id).FirstOrDefaultAsync(); // loopQuery
            await session.SaveChangesAsync(); // loopQuery
        }
        foreach (var row in rows) session.Store(row);
        await session.SaveChangesAsync();
        await query.Query<Visit>().ToListAsync(); // unboundedRead
        await query.Query<Visit>().Take(20).ToListAsync();",
    );
    let raven_text = r"using Raven.Client.Documents;
using Raven.Client.Documents.Session;

namespace Acme.Clinic;

public class Visit { public string Id { get; set; } }

public class VisitStore(IDocumentStore store)
{
    public async Task Run(List<string> ids, List<Visit> rows)";
    assert_body(
        raven_text,
        r"        using var session = store.OpenAsyncSession();
        using var direct = store.OpenSession();
        foreach (var id in ids)
        {
            await session.LoadAsync<Visit>(id); // loopQuery
            direct.Load<Visit>(id); // loopQuery
            await session.SaveChangesAsync(); // loopQuery
        }
        foreach (var row in rows) await session.StoreAsync(row);
        await session.SaveChangesAsync();
        direct.Query<Visit>().ToList(); // unboundedRead
        direct.Query<Visit>().Take(20).ToList();",
    );
    let yes_text = r"using YesSql;

namespace Acme.Clinic;

public class Visit { public int Id { get; set; } }

public class VisitIndex : YesSql.Indexes.MapIndex { public string Name { get; set; } }

public class VisitStore(ISession session)
{
    public async Task Run(List<string> names, List<Visit> rows)";
    assert_body(
        yes_text,
        r"        foreach (var name in names)
        {
            await session.Query<Visit, VisitIndex>(index => index.Name == name).FirstOrDefaultAsync(); // loopQuery
            await session.QueryIndex<VisitIndex>(index => index.Name == name).CountAsync(); // loopQuery
        }
        foreach (var row in rows) await session.SaveAsync(row);
        await session.SaveChangesAsync();
        await session.Query<Visit, VisitIndex>().ListAsync(); // unboundedRead
        await session.Query<Visit, VisitIndex>().Take(20).ListAsync();",
    );
}

#[test]
fn reads_the_clients_of_cloud_tables() {
    let start_text = r"using Amazon.DynamoDBv2;
using Amazon.DynamoDBv2.DataModel;
using Azure.Data.Tables;

namespace Acme.Clinic;

public class Visit { public string Id { get; set; } }

public class VisitStore(IAmazonDynamoDB dynamo, IDynamoDBContext context, TableClient table)
{
    public async Task Run(List<string> ids, List<Visit> rows)";
    assert_body(
        start_text,
        r#"        foreach (var id in ids)
        {
            await dynamo.GetItemAsync("visits", new() { ["id"] = new(id) }); // loopQuery
            await context.LoadAsync<Visit>(id); // loopQuery
            await table.GetEntityAsync<TableEntity>("visits", id); // loopQuery
        }
        foreach (var row in rows)
            await context.SaveAsync(row); // loopQuery
        await context.LoadAsync<Visit>("3");"#,
    );
}

#[test]
fn reads_the_other_packages() {
    let start_text = r"using System.Data;
using Dapper.Contrib.Extensions;
using Microsoft.Azure.Cosmos;
using NHibernate;

namespace Acme.Clinic;

public class Visit { public int Id { get; set; } }

public class VisitStore(IDbConnection connection, ISession session, Container container)
{
    public async Task Run(List<int> ids, List<Visit> rows)";
    assert_body(
        start_text,
        r#"        foreach (var id in ids)
        {
            await connection.GetAsync<Visit>(id); // loopQuery
            session.Get<Visit>(id); // loopQuery
            await container.ReadItemAsync<Visit>("3", new PartitionKey("3")); // loopQuery
        }
        foreach (var row in rows)
        {
            await connection.UpdateAsync(row); // loopQuery
            await session.SaveOrUpdateAsync(row); // loopQuery
            await container.UpsertItemAsync(row); // loopQuery
        }
        await connection.GetAllAsync<Visit>(); // unboundedRead
        await connection.GetAsync<Visit>(3);
        session.Get<Visit>(3);"#,
    );
}

#[test]
fn needs_the_type_of_a_package() {
    // a class of the repository with the name of a package's class runs no query
    let start_text = r"namespace Acme.Clinic;

public class DbContext { public Task SaveChangesAsync() => Task.CompletedTask; }

public class DbSet<T> { public Task<T> FindAsync(int id) => null; public List<T> ToList() => []; }

public class UserManager<T> { public Task<T> FindByIdAsync(int id) => null; }

public class VisitStore(DbContext context, DbSet<Visit> visits, UserManager<Visit> users, IStore store)
{
    public async Task Run(List<int> ids)";
    assert_body(
        start_text,
        r"        foreach (var id in ids)
        {
            await context.SaveChangesAsync();
            await visits.FindAsync(id);
            await users.FindByIdAsync(id);
            await store.QueryAsync(id);
            await store.FirstOrDefaultAsync();
        }
        visits.ToList();",
    );
}
