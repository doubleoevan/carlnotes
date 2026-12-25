//! Checks the C# candidates for a call in a loop whose method runs a query itself.

use crate::marked_checks::assert_marked;
use crate::support::{find_reading, read_files};

/// Names the file with the methods that a loop calls.
const STORE_PATH: &str = "src/Store.cs";

/// Names the file with the loops.
const SERVICE_PATH: &str = "src/VisitService.cs";

/// Holds the context, the methods that run a query and those that run none.
const STORE_TEXT: &str = r#"using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;

namespace Acme.Clinic;

public class Visit { public int Id { get; set; } public bool IsOpen { get; set; } }

public class ClinicContext : DbContext { public DbSet<Visit> Visits { get; set; } }

public class VisitStore(ClinicContext context, IMemoryCache cache)
{
    public Task<Visit> FindAsync(int id) => context.Visits.FirstOrDefaultAsync(visit => visit.Id == id);

    public async Task SaveAsync(Visit visit)
    {
        context.Visits.Update(visit);
        await context.SaveChangesAsync();
    }

    public int CountOpen()
    {
        var count = 0;
        foreach (var visit in context.Visits.Where(visit => visit.IsOpen))
            count++;
        return count;
    }

    public Task SaveInTransactionAsync(Visit visit) =>
        context.Database.CreateExecutionStrategy().ExecuteAsync(async () => { await context.SaveChangesAsync(); });

    public Task<Visit> FindCachedAsync(int id) =>
        cache.GetOrCreateAsync(id, entry => context.Visits.FirstOrDefaultAsync(visit => visit.Id == id));

    public async Task<Visit> FindHeldAsync(int id)
    {
        if (cache.TryGetValue(id, out Visit held)) return held;
        return await context.Visits.FirstOrDefaultAsync(visit => visit.Id == id);
    }

    public async Task CloseAsync(Visit visit)
    {
        context.Visits.Remove(visit);
        await context.SaveChangesAsync();
        cache.Remove(visit.Id);
    }

    public async Task<Visit> RefreshAsync(int id)
    {
        var visit = await context.Visits.FirstOrDefaultAsync(visit => visit.Id == id);
        return cache.Set(id, visit);
    }

    public Func<Task<Visit>> FindLater(int id) => () => context.Visits.FirstOrDefaultAsync(visit => visit.Id == id);

    public IQueryable<Visit> ListOpen() => context.Visits.Where(visit => visit.IsOpen);

    public string ToLabel(Visit visit) => visit.Id.ToString();

    public Task<Visit> FindFirstAsync(int id) => FindAsync(id);

    public Task<Visit> FindAsync(int id, bool isOpen) => Task.FromResult(new Visit());
}

public static class StoreExtensions
{
    public static Task<int> CloseAsync(this ClinicContext context, int id) =>
        context.Visits.Where(visit => visit.Id == id).ExecuteDeleteAsync();
}
"#;

/// Writes a service with a method around a body.
fn to_service_text(body_text: &str) -> String {
    format!(
        "using Microsoft.EntityFrameworkCore;\n\nnamespace Acme.Clinic;\n\npublic class VisitService(VisitStore store, ClinicContext context)\n{{\n    public async Task Run(List<int> ids, List<Visit> visits, CancellationToken token)\n    {{\n{body_text}\n    }}\n\n    private Task<Visit> LoadAsync(int id) => context.Visits.FirstOrDefaultAsync(visit => visit.Id == id);\n}}\n"
    )
}

/// Checks the marks of a method's body in a service that has the store.
fn assert_body(body_text: &str) {
    let service_text = to_service_text(body_text);
    let source_files = [(STORE_PATH, STORE_TEXT), (SERVICE_PATH, service_text.as_str())];
    assert_marked("performance", SERVICE_PATH, &source_files);
}

/// Checks the marks of a loop that calls a method of an interface. `store_types` declares the types of the interface.
fn assert_loop(store_types: &str, loop_text: &str) {
    let store_text = format!("{STORE_TEXT}\n{store_types}\n");
    let service_text = format!(
        "namespace Acme.Clinic;\n\npublic class Reader(IVisitReader reader)\n{{\n    public async Task Run(List<int> ids)\n    {{\n        foreach (var id in ids)\n            {loop_text}\n    }}\n}}\n"
    );
    let source_files = [(STORE_PATH, store_text.as_str()), (SERVICE_PATH, service_text.as_str())];
    assert_marked("performance", SERVICE_PATH, &source_files);
}

#[test]
fn finds_a_method_with_a_query_in_each_form_of_a_loop() {
    assert_body(
        r"        foreach (var id in ids)
        {
            await store.FindAsync(id); // loopQuery
            await LoadAsync(id); // loopQuery
            await context.CloseAsync(id); // loopQuery
            store.CountOpen(); // loopQuery
        }
        for (var place = 0; place < visits.Count; place++)
            await store.SaveAsync(visits[place]); // loopQuery
        await Task.WhenAll(ids.Take(20).Select(id => store.FindAsync(id))); // loopQuery
        await Parallel.ForEachAsync(ids, async (id, stop) => await store.FindAsync(id)); // loopQuery
        visits.ForEach(visit => store.SaveInTransactionAsync(visit)); // loopQuery
        foreach (var visit in visits)
        {
            // the query runs every time if the method only changes the cache
            await store.CloseAsync(visit); // loopQuery
            await store.RefreshAsync(visit.Id); // loopQuery
        }
        await store.FindAsync(3);",
    );

    // a function inside a method
    assert_body(
        r"        foreach (var id in ids)
            await ReadAsync(id); // loopQuery

        async Task ReadAsync(int id) { await context.Visits.FirstOrDefaultAsync(visit => visit.Id == id); }",
    );
}

#[test]
fn passes_over_a_loop_with_few_rounds_or_no_rows() {
    assert_body(
        r"        foreach (var id in new[] { 1, 2 })
            await store.FindAsync(id);
        foreach (var some in ids.Chunk(20))
            await store.FindAsync(some.Length);
        while (!token.IsCancellationRequested)
            await store.FindAsync(3);
        do { await store.FindAsync(3); } while (ids.Count > 5);
        await foreach (var id in Read().ReadAllAsync(token))
            await store.FindAsync(id);",
    );
}

#[test]
fn passes_over_a_method_with_a_cache_or_no_query_of_its_own() {
    assert_body(
        r"        foreach (var id in ids)
        {
            await store.FindCachedAsync(id);
            await store.FindHeldAsync(id);
            store.FindLater(id);
            store.ListOpen();
            store.ToLabel(visits[id]);

            // the query of this one is two methods down
            await store.FindFirstAsync(id);

            // the method with two parameters is another one
            await store.FindAsync(id, true);
        }",
    );
}

#[test]
fn asks_the_types_that_implement_an_interface() {
    let query_text = "Task<Visit> ReadAsync(int id) => context.Visits.FirstOrDefaultAsync(visit => visit.Id == id);";
    let plain_text = "Task<Visit> ReadAsync(int id) => Task.FromResult(new Visit());";
    let interface_text = "public interface IVisitReader { Task<Visit> ReadAsync(int id); }";

    // one of three types runs a query
    let one_type = format!(
        "{interface_text}\npublic class One(ClinicContext context) : IVisitReader {{ public {query_text} }}\npublic class Two : IVisitReader {{ public {plain_text} }}\npublic class Three : IVisitReader {{ public {plain_text} }}"
    );
    assert_loop(&one_type, "await reader.ReadAsync(id);");

    // two of three types run one. an explicit member of the interface counts too
    let two_types = format!(
        "{interface_text}\npublic class One(ClinicContext context) : IVisitReader {{ public {query_text} }}\npublic class Two(ClinicContext context) : IVisitReader {{ {} }}\npublic class Three : IVisitReader {{ public {plain_text} }}",
        query_text.replace("ReadAsync", "IVisitReader.ReadAsync")
    );
    assert_loop(&two_types, "await reader.ReadAsync(id); // loopQuery");

    // an interface that no class implements runs nothing
    assert_loop(interface_text, "await reader.ReadAsync(id);");
}

#[test]
fn asks_the_type_of_the_value_and_not_every_type_of_a_shared_interface() {
    // `IVisitReader` and `INoteReader` both inherit `ReadAsync` from `IReader`
    let store_types = r"public interface IReader<T> { Task<T> ReadAsync(int id); }
public interface IVisitReader : IReader<Visit> { }
public interface INoteReader : IReader<string> { }
public abstract class Reader<T>(ClinicContext context) : IReader<T> where T : class
{
    public virtual async Task<T> ReadAsync(int id) => await context.Set<T>().FindAsync(id);
}
public class VisitReader(ClinicContext context) : Reader<Visit>(context), IVisitReader { }
public class NoteReader : INoteReader { public Task<string> ReadAsync(int id) => Task.FromResult(string.Empty); }";
    assert_loop(store_types, "await reader.ReadAsync(id); // loopQuery");
    assert_loop(
        &store_types.replace("Reader<Visit>(context), IVisitReader", "Reader<Visit>(context)"),
        "await reader.ReadAsync(id);",
    );
}

#[test]
fn finds_the_part_of_a_type_that_holds_the_code() {
    let loop_text = "namespace Acme.Clinic;\n\npublic partial class Importer\n{\n    private partial Task KeepAsync(int id);\n\n    public async Task Run(List<int> ids)\n    {\n        foreach (var id in ids)\n            await KeepAsync(id); // loopQuery\n    }\n}\n";
    let code_text = "namespace Acme.Clinic;\n\npublic partial class Importer(ClinicContext context)\n{\n    private partial Task KeepAsync(int id) => context.SaveChangesAsync();\n}\n";
    let source_files = [
        (STORE_PATH, STORE_TEXT),
        (SERVICE_PATH, loop_text),
        ("src/Importer.Data.cs", code_text),
    ];
    assert_marked("performance", SERVICE_PATH, &source_files);
}

#[test]
fn names_the_location_of_the_query() {
    let body_text = "        foreach (var id in ids)\n            await store.FindAsync(id);";
    let service_text = to_service_text(body_text);
    let read_result = read_files(
        "performance",
        &[(STORE_PATH, STORE_TEXT), (SERVICE_PATH, service_text.as_str())],
    );

    // list each candidate with its query
    let service_reading = find_reading(&read_result, SERVICE_PATH);
    let query_places: Vec<String> = service_reading
        .candidates
        .iter()
        .map(|query_candidate| {
            let check_observation = query_candidate.check_observation.as_deref().unwrap_or_default();
            let query_location = query_candidate.query_location.as_ref().unwrap();
            format!(
                "{} {check_observation} {}:{}",
                query_candidate.line, query_location.query_path, query_location.query_line
            )
        })
        .collect();
    assert_eq!(query_places, ["10 C# VisitStore.FindAsync src/Store.cs:12"]);

    // the map lists the line of the call with the lines of the file's own queries
    assert_eq!(service_reading.source_file.queries, [10, 13]);
}

#[test]
fn leaves_the_loops_of_a_migration_alone() {
    let migration_text = "using Microsoft.EntityFrameworkCore.Migrations;\n\nnamespace Acme.Clinic;\n\npublic class AddVisits(VisitStore store) : Migration\n{\n    public async Task Run(List<int> ids)\n    {\n        foreach (var id in ids)\n            await store.FindAsync(id);\n    }\n}\n";
    let source_files = [(STORE_PATH, STORE_TEXT), (SERVICE_PATH, migration_text)];
    assert_marked("performance", SERVICE_PATH, &source_files);
}
