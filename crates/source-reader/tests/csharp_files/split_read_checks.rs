//! Checks the candidates of a read that holds one part of the C# files. A value that another part declares gives none.

use crate::split_reads::{read_split, read_whole};
use crate::support::{list_checks, list_references};

#[test]
fn yields_no_candidate_that_needs_a_context_of_another_part() {
    let service_file = (
        "src/VisitService.cs",
        r"using Microsoft.EntityFrameworkCore;

namespace Acme.Clinic;

public class VisitService(ClinicContext context)
{
    public async Task Load(List<int> ids)
    {
        foreach (var id in ids)
        {
            var visit = await context.Visits.FirstAsync(row => row.Id == id);
        }
        Thread.Sleep(5);
    }
}
",
    );
    let context_file = (
        "src/ClinicContext.cs",
        "using Microsoft.EntityFrameworkCore;\n\nnamespace Acme.Clinic;\n\npublic class ClinicContext : DbContext\n{\n    public DbSet<Visit> Visits { get; set; }\n}\n\npublic class Visit\n{\n    public int Id { get; set; }\n}\n",
    );

    // the loop's query needs the context. the other candidate does not
    let whole_result = read_whole("performance", &[service_file], &[context_file]);
    let part_result = read_split("performance", &[service_file], &[context_file]);
    assert_eq!(
        list_checks(&whole_result, service_file.0),
        ["loopQuery:11 C# DbSet.FirstAsync", "blockingRequest:13 C# Thread.Sleep"]
    );
    assert_eq!(
        list_checks(&part_result, service_file.0),
        ["blockingRequest:13 C# Thread.Sleep"]
    );
    assert_eq!(list_references(&part_result, service_file.0), [context_file.0]);
}

#[test]
fn gives_a_list_of_another_part_no_candidate() {
    let service_file = (
        "src/VisitService.cs",
        r"using Microsoft.EntityFrameworkCore;

namespace Acme.Clinic;

public class ClinicContext : DbContext
{
    public DbSet<Visit> Visits { get; set; }
}

public class VisitService(ClinicContext context, IEnumerable<IVisitCheck> checks)
{
    public async Task Load()
    {
        foreach (var state in VisitStates.All)
        {
            await context.Visits.FirstAsync(visit => visit.State == state);
        }
        await Task.WhenAll(checks.Select(check => check.RunAsync()));
    }
}
",
    );
    let other_files = [
        (
            "src/VisitStates.cs",
            "namespace Acme.Clinic;\n\npublic static class VisitStates\n{\n    public static readonly string[] All = [\"open\", \"closed\"];\n}\n",
        ),
        (
            "src/IVisitCheck.cs",
            "namespace Acme.Clinic;\n\npublic interface IVisitCheck\n{\n    Task RunAsync();\n}\n\npublic class Visit\n{\n    public string State { get; set; }\n}\n",
        ),
    ];

    // the whole read sees the two short lists, so a part of the read may not call them long
    let whole_result = read_whole("performance", &[service_file], &other_files);
    let part_result = read_split("performance", &[service_file], &other_files);
    assert!(list_checks(&whole_result, service_file.0).is_empty());
    assert!(list_checks(&part_result, service_file.0).is_empty());
}

#[test]
fn gives_a_part_of_a_query_of_another_part_no_candidate() {
    let service_file = (
        "src/NoteService.cs",
        r"using Microsoft.EntityFrameworkCore;

namespace Acme.Clinic;

public class ClinicContext : DbContext
{
    public DbSet<Visit> Visits { get; set; }
}

public class Visit
{
    public int Id { get; set; }
}

public class NoteService(ClinicContext context, NoteStore store)
{
    public object List() => store.Notes().Where(note => context.Visits.Any(visit => visit.Id == note.VisitId));
}
",
    );
    let store_file = (
        "src/NoteStore.cs",
        "namespace Acme.Clinic;\n\npublic class Note\n{\n    public int VisitId { get; set; }\n}\n\npublic class NoteStore\n{\n    public IQueryable<Note> Notes() => null;\n}\n",
    );

    // the database runs the inner query as a part of the outer one, which only the whole read knows
    let whole_result = read_whole("performance", &[service_file], &[store_file]);
    let part_result = read_split("performance", &[service_file], &[store_file]);
    assert!(list_checks(&whole_result, service_file.0).is_empty());
    assert!(list_checks(&part_result, service_file.0).is_empty());
}

#[test]
fn follows_a_call_only_if_few_classes_of_another_part_can_replace_its_method() {
    let service_file = (
        "src/VisitService.cs",
        r"using Microsoft.EntityFrameworkCore;

namespace Acme.Clinic;

public class ClinicContext : DbContext
{
    public DbSet<Visit> Visits { get; set; }
}

public class Visit
{
    public int Id { get; set; }
}

public interface IVisitStore
{
    Task<Visit> FindAsync(int id);
}

public class VisitStore(ClinicContext context) : IVisitStore
{
    public Task<Visit> FindAsync(int id) => context.Visits.FirstAsync(visit => visit.Id == id);
}

public class VisitService(IVisitStore store)
{
    public async Task Load(List<int> ids)
    {
        foreach (var id in ids)
        {
            await store.FindAsync(id);
        }
    }
}
",
    );
    let memory_stores = (
        "src/MemoryStores.cs",
        "namespace Acme.Clinic;\n\npublic class MemoryStore : IVisitStore\n{\n    public Task<Visit> FindAsync(int id) => Task.FromResult(new Visit());\n}\n\npublic class EmptyStore : IVisitStore\n{\n    public Task<Visit> FindAsync(int id) => Task.FromResult<Visit>(null);\n}\n",
    );

    // one of three stores runs a query, which only a whole read can count
    let own_checks = list_checks(&read_whole("performance", &[service_file], &[]), service_file.0);
    let whole_checks = list_checks(
        &read_whole("performance", &[service_file], &[memory_stores]),
        service_file.0,
    );
    let part_checks = list_checks(
        &read_split("performance", &[service_file], &[memory_stores]),
        service_file.0,
    );
    assert_eq!(own_checks, ["loopQuery:31 C# IVisitStore.FindAsync"]);
    assert!(whole_checks.is_empty());
    assert!(part_checks.is_empty());

    // even if the unknown class is a store, half of the stores run a query
    let clock_file = ("src/Clock.cs", "namespace Acme.Clinic;\n\npublic class Clock\n{\n}\n");
    let clock_checks = list_checks(
        &read_split("performance", &[service_file], &[clock_file]),
        service_file.0,
    );
    assert_eq!(clock_checks, own_checks);
}

#[test]
fn gives_a_text_of_another_part_no_security_candidate() {
    let service_file = (
        "src/ReportService.cs",
        r"namespace Acme.Clinic;

public class ReportService(ReportPlaces places) : ReportBase
{
    public string Read() => File.ReadAllText(places.Folder);

    public string ReadRoot() => File.ReadAllText(Root);

    public string ReadFor(string name) => File.ReadAllText(name);

    public void Show(string name)
    {
        places.Card.InnerHtml = name;
        foreach (var card in places.Cards)
        {
            card.InnerHtml = name;
        }
    }
}
",
    );
    let archive_file = (
        "src/ArchiveService.cs",
        r"using static Acme.Clinic.ReportPaths;

namespace Acme.Clinic;

public class ArchiveService
{
    public string Read() => File.ReadAllText(Archive);

    public string ReadFor(string name) => File.ReadAllText(ToPath(name));
}
",
    );
    let other_files = [
        (
            "src/ReportPlaces.cs",
            "namespace Acme.Clinic;\n\npublic class ReportPlaces\n{\n    public const string Folder = \"reports\";\n    public ReportCard Card { get; }\n    public List<ReportCard> Cards { get; }\n}\n\npublic class ReportCard\n{\n    public string InnerHtml { get; set; }\n}\n",
        ),
        (
            "src/ReportBase.cs",
            "namespace Acme.Clinic;\n\npublic class ReportBase\n{\n    protected const string Root = \"root\";\n}\n",
        ),
        (
            "src/ReportPaths.cs",
            "namespace Acme.Clinic;\n\npublic static class ReportPaths\n{\n    public const string Archive = \"archive\";\n    public static string ToPath(string name) => \"reports\";\n}\n",
        ),
    ];

    // the whole read sees the constants, the fixed path and the app's own members. the parameter counts in both
    let own_files = [service_file, archive_file];
    let whole_result = read_whole("security", &own_files, &other_files);
    let part_result = read_split("security", &own_files, &other_files);
    let whole_checks = list_checks(&whole_result, service_file.0);
    assert_eq!(whole_checks, ["fileSystemPath:9 C# File.ReadAllText"]);
    assert_eq!(list_checks(&part_result, service_file.0), whole_checks);

    // the second file gets its texts through a `using static`
    assert!(list_checks(&whole_result, archive_file.0).is_empty());
    assert!(list_checks(&part_result, archive_file.0).is_empty());
}

#[test]
fn counts_lazy_loading_that_another_part_turns_on() {
    let service_file = (
        "src/VisitService.cs",
        r"using Microsoft.EntityFrameworkCore;

namespace Acme.Clinic;

public class ClinicContext : DbContext
{
    public DbSet<Visit> Visits { get; set; }
}

public class Visit
{
    public virtual ICollection<Note> Notes { get; set; }
}

public class Note
{
}

public class VisitService(ClinicContext context)
{
    public int Count()
    {
        var count = 0;
        foreach (var visit in context.Visits.Take(50))
        {
            count += visit.Notes.Count;
        }
        return count;
    }
}
",
    );
    let startup_file = (
        "src/Startup.cs",
        "namespace Acme.Clinic;\n\npublic class Startup\n{\n    public void Configure(DbContextOptionsBuilder options) => options.UseLazyLoadingProxies();\n}\n",
    );

    // the setting says something about every file of the read
    let whole_checks = list_checks(
        &read_whole("performance", &[service_file], &[startup_file]),
        service_file.0,
    );
    let part_checks = list_checks(
        &read_split("performance", &[service_file], &[startup_file]),
        service_file.0,
    );
    assert_eq!(whole_checks, ["loopQuery:26 C# Visit.Notes"]);
    assert_eq!(part_checks, whole_checks);
    assert!(list_checks(&read_split("performance", &[service_file], &[]), service_file.0).is_empty());
}
