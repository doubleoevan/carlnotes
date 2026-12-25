//! Checks the C# candidates for a query that runs once for each row, and for a read with no limit on its rows.

use crate::marked_checks::assert_marked;
use crate::support::{list_checks, read_files};

/// Names the file with the entities.
pub const MODEL_PATH: &str = "src/Model.cs";

/// Holds two tables, their rows and the context of Entity Framework Core that has them.
pub const MODEL_TEXT: &str = r"using Microsoft.EntityFrameworkCore;

namespace Acme.Clinic;

public class Visit
{
    public int Id { get; set; }
    public int DoctorId { get; set; }
    public bool IsOpen { get; set; }
    public Doctor Doctor { get; set; }
}

public class Doctor
{
    public int Id { get; set; }
    public string Name { get; set; }
    public List<Visit> Visits { get; set; }
}

public class ClinicContext(DbContextOptions<ClinicContext> options) : DbContext(options)
{
    public DbSet<Visit> Visits { get; set; }
    public DbSet<Doctor> Doctors => Set<Doctor>();
    public IQueryable<Visit> OpenVisits => Visits.Where(visit => visit.IsOpen);
}
";

/// Names the file that the tests read.
pub const SERVICE_PATH: &str = "src/VisitService.cs";

/// Starts a service with a method whose body the tests write.
const SERVICE_START: &str = r#"using System.Data;
using System.Data.Common;
using Dapper;
using Microsoft.EntityFrameworkCore;

namespace Acme.Clinic;

public class VisitService(ClinicContext context, IDbConnection connection, IServiceScopeFactory scopes, int BatchSize)
{
    private const string OpenVisits = "select * from visits where is_open";

    private readonly IEnumerable<IVisitSource> _sources = [];

    private static IQueryable<Visit> FilterOpen(IQueryable<Visit> query) => query.Where(visit => visit.IsOpen);
    private static IQueryable<Visit> ApplyPaging(IQueryable<Visit> query, int page) => query.Skip(page * 20);

    public async Task Run(
        List<int> ids, List<Visit> visits, IQueryable<Visit> query, DbSet<Visit> table, DbCommand command, int count,
        string code, CancellationToken token)
    {
"#;

/// Checks the marks of a method's body beside the entities.
pub fn assert_body(body_text: &str) {
    let service_text = format!("{SERVICE_START}{body_text}\n    }}\n}}\n");
    let source_files = [(MODEL_PATH, MODEL_TEXT), (SERVICE_PATH, service_text.as_str())];
    assert_marked("performance", SERVICE_PATH, &source_files);
}

/// Checks each call inside a loop over ids and once more outside of it.
pub fn assert_repeated(called_texts: &[&str], single_mark: &str) {
    // write each call with the mark that its line has
    let repeated_mark = format!("loopQuery {single_mark}");
    let to_lines = |mark_text: &str| -> String {
        let called_lines = called_texts.iter();
        called_lines
            .map(|called_text| format!("            {called_text}; // {}\n", mark_text.trim_end()))
            .collect()
    };
    let (repeated_lines, single_lines) = (to_lines(&repeated_mark), to_lines(single_mark));

    // put the calls into a loop and after it
    assert_body(&format!(
        "        foreach (var id in ids)\n        {{\n{repeated_lines}        }}\n{}",
        single_lines.replace(" // \n", "\n")
    ));
}

#[test]
fn finds_each_call_that_runs_a_query_of_entity_framework() {
    assert_repeated(
        &[
            "await context.Visits.AllAsync(visit => visit.IsOpen)",
            "await context.Visits.AnyAsync()",
            "await context.Visits.AverageAsync(visit => visit.Id)",
            "await context.Visits.Select(visit => visit.Id).ContainsAsync(count)",
            "await context.Visits.CountAsync()",
            "await context.Visits.ElementAtAsync(2)",
            "await context.Visits.ElementAtOrDefaultAsync(2)",
            "await context.Visits.Where(visit => visit.IsOpen).ExecuteDeleteAsync()",
            "await context.Visits.ExecuteUpdateAsync(setters => setters.SetProperty(visit => visit.IsOpen, false))",
            "await context.Visits.FirstAsync(visit => visit.IsOpen)",
            "await context.Visits.FirstOrDefaultAsync(token)",
            "await context.Visits.ForEachAsync(visit => visit.IsOpen = false)",
            "await context.Visits.OrderBy(visit => visit.Id).LastAsync()",
            "await context.Visits.OrderBy(visit => visit.Id).LastOrDefaultAsync()",
            "await context.Visits.LoadAsync()",
            "await context.Visits.LongCountAsync()",
            "await context.Visits.MaxAsync(visit => visit.Id)",
            "await context.Visits.MinAsync(visit => visit.Id)",
            "await context.Visits.SingleAsync(visit => visit.Id == 3)",
            "await context.Visits.SingleOrDefaultAsync(visit => visit.Id == 3)",
            "await context.Visits.SumAsync(visit => visit.Id)",
            "context.Visits.Any()",
            "context.Visits.Count(visit => visit.IsOpen)",
            "context.Visits.First()",
            "context.Visits.SingleOrDefault(visit => visit.Id == 3)",
            "context.Visits.Max(visit => visit.Id)",
        ],
        "",
    );
}

#[test]
fn finds_each_call_of_a_context_that_runs_a_query() {
    assert_repeated(
        &[
            "await context.SaveChangesAsync(token)",
            "context.SaveChanges()",
            "await context.FindAsync<Visit>(3)",
            "await context.Visits.FindAsync(3)",
            "context.Visits.Find(3)",
            "await context.Set<Visit>().FindAsync(3)",
            "await context.Entry(visits[0]).ReloadAsync()",
            "await context.Entry(visits[0]).Reference(visit => visit.Doctor).LoadAsync()",
            "await context.Entry(visits[0].Doctor).Collection(doctor => doctor.Visits).LoadAsync()",
            "await context.Database.ExecuteSqlAsync($\"delete from visits where id = {count}\")",
            "await context.Database.ExecuteSqlRawAsync(\"delete from visits\")",
            "context.Database.ExecuteSqlInterpolated($\"delete from visits where id = {count}\")",
            "await scopes.CreateScope().ServiceProvider.GetRequiredService<ClinicContext>().Visits.CountAsync()",
        ],
        "",
    );
}

#[test]
fn finds_each_load_of_every_row() {
    assert_repeated(
        &[
            "await context.Visits.ToListAsync()",
            "await context.Visits.ToArrayAsync(token)",
            "await context.Visits.ToDictionaryAsync(visit => visit.Id)",
            "await context.Visits.ToHashSetAsync()",
            "context.Visits.ToList()",
            "context.Visits.ToArray()",
            "context.Visits.ToDictionary(visit => visit.Id)",
            "context.Visits.ToHashSet()",
            "context.Visits.ToLookup(visit => visit.DoctorId)",
            "await context.Doctors.AsNoTracking().ToListAsync()",
            "await context.OpenVisits.ToListAsync()",
            "await context.Set<Visit>().Where(visit => visit.IsOpen).ToListAsync()",
            "await table.OrderBy(visit => visit.Id).ToListAsync()",
            "await context.Visits.FromSqlRaw(\"select * from visits\").ToListAsync()",
            "await context.Database.SqlQuery<int>($\"select id from visits\").ToListAsync()",
            "context.Visits.AsEnumerable().ToList()",
            "context.Visits.AsEnumerable().Where(visit => visit.IsOpen).ToList()",
        ],
        "unboundedRead",
    );
}

#[test]
fn says_what_a_query_was_called_on() {
    let service_text = format!(
        "{SERVICE_START}        await context.Visits.Where(visit => visit.IsOpen).ToListAsync();\n        foreach (var id in ids)\n            await context.SaveChangesAsync();\n    }}\n}}\n"
    );
    let read_result = read_files(
        "performance",
        &[(MODEL_PATH, MODEL_TEXT), (SERVICE_PATH, &service_text)],
    );
    assert_eq!(
        list_checks(&read_result, SERVICE_PATH),
        [
            "unboundedRead:21 C# DbSet.ToListAsync",
            "loopQuery:23 C# ClinicContext.SaveChangesAsync",
        ]
    );
}

#[test]
fn finds_a_query_in_each_form_of_a_loop() {
    assert_body(
        r"        for (var place = 0; place < ids.Count; place++)
            await context.Visits.FindAsync(ids[place]); // loopQuery
        for (var place = ids.Count - 1; place >= 0; place--)
            await context.Visits.FindAsync(ids[place]); // loopQuery
        await foreach (var visit in context.Visits.AsAsyncEnumerable())
            await context.Doctors.FindAsync(visit.DoctorId); // loopQuery
        foreach (var visit in await context.Visits.Take(50).ToListAsync())
            await context.Doctors.FindAsync(visit.DoctorId); // loopQuery
        while (ids.Count > 0)
            await context.SaveChangesAsync(); // loopQuery
        do await context.SaveChangesAsync(); while (ids.Remove(3)); // loopQuery
        foreach (var id in ids)
            foreach (var visit in context.Visits.Where(visit => visit.DoctorId == id)) // loopQuery
                visit.IsOpen = false;",
    );

    // a lambda runs once for each element of a list in memory
    assert_body(
        r"        ids.ForEach(id => context.Visits.Find(id)); // loopQuery
        var doctors = ids.Select(id => context.Doctors.First(doctor => doctor.Id == id)).ToList(); // loopQuery
        var tasks = ids.Select(async id => await context.Doctors.FindAsync(id)); // loopQuery
        var found = from id in ids select context.Doctors.Find(id); // loopQuery
        Parallel.ForEach(ids, id => context.Doctors.Find(id)); // loopQuery unboundedRead
        await Parallel.ForEachAsync(ids, async (id, stop) => await context.Doctors.FindAsync(id, stop)); // loopQuery
        visits.RemoveAll(visit => context.Doctors.Any(doctor => doctor.Id == visit.DoctorId)); // loopQuery",
    );
}

#[test]
fn counts_a_lambda_that_a_loop_names_with_the_loop() {
    assert_body(
        r"        foreach (var id in ids)
        {
            Func<Visit> find = () => context.Visits.Find(id); // loopQuery
            var load = async () => { return await context.Visits.FindAsync(id); }; // loopQuery
            Console.WriteLine(find().Id + (await load.Invoke()).Id);
        }",
    );

    // the handler of an event and a lambda that an object keeps run at another time
    assert_body(
        r"        foreach (var id in ids)
        {
            button.Click += (sender, args) => context.Visits.Find(id);
            pages.Add(new Page { Load = () => context.Visits.Find(id) });
            page.Load = () => context.Visits.Find(id);
        }",
    );
}

#[test]
fn clears_a_query_that_runs_once() {
    assert_body(
        r#"        var found = await context.Visits.Where(visit => ids.Contains(visit.Id)).Take(50).ToListAsync();
        foreach (var visit in context.Visits.Where(visit => visit.IsOpen))
            visit.IsOpen = false;
        await context.SaveChangesAsync();
        Func<int, Visit> find = id => context.Visits.Find(id);

        // a query inside a query is a part of it
        await context.Doctors.Select(doctor => context.Visits.Count(visit => visit.DoctorId == doctor.Id)).Take(9).ToListAsync();
        await context.Doctors.Where(doctor => context.Visits.Any(visit => visit.DoctorId == doctor.Id)).CountAsync();
        await (from doctor in context.Doctors select context.Visits.Count(visit => visit.DoctorId == doctor.Id)).FirstAsync();

        // a loop over a list that the code writes
        foreach (var name in new[] { "Ann", "Bob" })
            await context.Doctors.FirstAsync(doctor => doctor.Name == name);
        foreach (var day in Enum.GetValues<DayOfWeek>())
            await context.Visits.CountAsync(visit => visit.Id == (int)day);
        foreach (var number in Enumerable.Range(1, 3))
            await context.Visits.FindAsync(number);
        for (var number = 0; number < 3; number++)
            await context.Visits.FindAsync(number);
        foreach (var source in _sources)
            await context.Visits.FindAsync(source.VisitId);

        // a loop over parts of a list works on many rows at once
        foreach (var some in ids.Chunk(100))
            await context.Visits.Where(visit => some.Contains(visit.Id)).ExecuteDeleteAsync();
        for (var start = 0; start < ids.Count; start += BatchSize)
            await context.SaveChangesAsync();"#,
    );
}

#[test]
fn clears_a_loop_that_walks_no_rows() {
    assert_body(
        r"        while (await context.Visits.AnyAsync(visit => visit.Doctor.Name == code))
            code = code + await context.Visits.CountAsync();
        while (!token.IsCancellationRequested)
            await context.SaveChangesAsync();
        while (true)
            await context.SaveChangesAsync();
        for (var attempt = 0; attempt < count; attempt++)
            await context.SaveChangesAsync();
        while (true)
        {
            var some = await context.Visits.Where(visit => visit.IsOpen).Take(100).ToListAsync();
            if (some.Count == 0) break;
            await context.SaveChangesAsync();
        }

        // a loop inside such a loop walks rows
        while (!token.IsCancellationRequested)
            foreach (var id in ids)
                await context.Visits.FindAsync(id); // loopQuery",
    );
}

#[test]
fn clears_a_read_with_a_limit() {
    assert_body(
        r#"        await context.Visits.Take(20).ToListAsync();
        await context.Visits.OrderBy(visit => visit.Id).Skip(20).Take(20).Select(visit => visit.Id).ToListAsync();
        await context.Visits.FromSqlRaw("select * from visits limit 50").ToListAsync();
        await context.Visits.FromSqlRaw("select top 50 * from visits").ToListAsync();
        await ApplyPaging(context.Visits, 2).ToListAsync();
        await context.Visits.ToPagedList(20).ToListAsync();
        visits.Where(visit => visit.IsOpen).ToList();
        (await context.Visits.Take(20).ToListAsync()).Where(visit => visit.IsOpen).ToList();
        context.Visits.Local.ToList();
        await foreach (var visit in context.Visits.AsAsyncEnumerable()) visit.IsOpen = false;

        // the caller can have limited a query that it passes
        await query.ToListAsync();
        await query.Where(visit => visit.IsOpen).ToListAsync();
        await FilterOpen(query).ToListAsync();"#,
    );

    // a limit counts only on the rows that the query returns
    assert_body(
        r"        (await context.Visits.ToListAsync()).Take(20).ToList(); // unboundedRead
        context.Visits.ToList().Take(20); // unboundedRead
        context.Visits.AsEnumerable().Where(visit => visit.IsOpen).ToList(); // unboundedRead
        await context.Doctors.Include(doctor => doctor.Visits.Take(5)).ToListAsync(); // unboundedRead
        await context.Doctors.Select(doctor => doctor.Visits.Take(5)).ToListAsync(); // unboundedRead
        await context.Visits.Take(20).Union(context.Visits).ToListAsync();
        await FilterOpen(context.Visits).ToListAsync(); // unboundedRead
        await FilterOpen(context.Visits.Take(20)).ToListAsync();
        await context.Visits.SelectTopics().ToListAsync(); // unboundedRead",
    );
}
