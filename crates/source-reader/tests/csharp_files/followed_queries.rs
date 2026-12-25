//! Checks the C# candidates of a query that the code gives a name, writes as text or gets from another value.

use crate::database_checks::{MODEL_PATH, MODEL_TEXT, SERVICE_PATH, assert_body, assert_repeated};
use crate::marked_checks::assert_marked;
use crate::support::{list_checks, read_files};

#[test]
fn follows_a_query_through_names() {
    assert_body(
        r"        var open = context.Visits.Where(visit => visit.IsOpen);
        await open.OrderBy(visit => visit.Id).ToListAsync(); // unboundedRead
        open = open.Take(20);
        await open.ToListAsync();
        var few = context.Visits.Take(20);
        var fewIds = few.Select(visit => visit.Id);
        await fewIds.ToListAsync();
        IQueryable<Visit> every = context.Visits;
        every = every.Where(visit => visit.IsOpen);
        await every.ToListAsync(); // unboundedRead
        var written = from visit in context.Visits where visit.IsOpen orderby visit.Id select visit;
        await written.ToListAsync(); // unboundedRead
        await written.Take(5).ToListAsync();",
    );
}

#[test]
fn reads_the_text_of_a_dapper_query() {
    assert_repeated(
        &[
            "await connection.ExecuteAsync(\"update visits set is_open = false where id = @id\", new { id = 3 })",
            "await connection.ExecuteScalarAsync<int>(\"select count(*) from visits\")",
            "await connection.QueryFirstAsync<Visit>(\"select * from visits\")",
            "await connection.QueryFirstOrDefaultAsync<Visit>(\"select * from visits where id = 3\")",
            "await connection.QuerySingleAsync<Visit>(\"select * from visits where id = 3\")",
            "await connection.QuerySingleOrDefaultAsync<Visit>(\"select * from visits where id = 3\")",
            "await connection.QueryMultipleAsync(\"select * from visits; select * from doctors\")",
            "connection.Execute(\"delete from visits where id = 3\")",
            "connection.QuerySingle<Visit>(\"select * from visits where id = 3\")",
            "await connection.QueryAsync<Visit>(\"select * from visits limit 50\")",
            "await connection.QueryAsync<Visit>(\"select top 50 * from visits\")",
            "await connection.QueryAsync<Visit>(@\"select * from visits order by id offset 0 rows fetch next 20 rows only\")",
        ],
        "",
    );
    assert_repeated(
        &[
            "await connection.QueryAsync<Visit>(\"select * from visits\")",
            "connection.Query<Visit>(\"select * from visits where is_open\", new { count })",
            "await connection.QueryAsync<Visit>(OpenVisits)",
        ],
        "unboundedRead",
    );

    // a text that the code joins at run time can hold a limit
    assert_body(
        r#"        await connection.QueryAsync<Visit>("select * from visits " + code);
        await connection.QueryAsync<Visit>($"select * from visits {code}");"#,
    );
}

#[test]
fn finds_a_command_for_each_row() {
    assert_repeated(
        &[
            "await command.ExecuteNonQueryAsync()",
            "await command.ExecuteReaderAsync()",
            "await command.ExecuteScalarAsync(token)",
            "command.ExecuteNonQuery()",
            "command.ExecuteReader()",
            "command.ExecuteScalar()",
            "await new Microsoft.Data.SqlClient.SqlCommand(\"select 1\").ExecuteScalarAsync()",
            "await new Npgsql.NpgsqlCommand(\"select 1\").ExecuteNonQueryAsync()",
        ],
        "",
    );
}

#[test]
fn clears_the_queries_of_a_migration() {
    let up_text = r"    protected override void Up(MigrationBuilder migrationBuilder)
    {
        using var context = new ClinicContext(null);
        foreach (var visit in context.Visits.ToList())
            context.Doctors.Find(visit.DoctorId);
    }
}
";
    let usings_text = "using Microsoft.EntityFrameworkCore;\nusing Microsoft.EntityFrameworkCore.Migrations;\n\nnamespace Acme.Clinic;\n\n";
    let migration_text = format!("{usings_text}public class AddRooms : Migration\n{{\n{up_text}");
    let plain_text = format!(
        "{usings_text}public class AddRooms\n{{\n{}",
        up_text.replace("override ", "")
    );
    for (file_path, source_text) in [
        ("src/AddRooms.cs", &migration_text),
        ("src/Migrations/AddRooms.cs", &plain_text),
        ("src/Data/migrations/2025/AddRooms.cs", &plain_text),
        ("src/ManualMigrations/AddRooms.cs", &plain_text),
        ("src/Rooms/Migrations.cs", &plain_text),
    ] {
        assert_marked(
            "performance",
            file_path,
            &[(MODEL_PATH, MODEL_TEXT), (file_path, source_text)],
        );
    }

    // a class of another folder that extends nothing is no migration
    for file_path in [
        "src/Rooms.cs",
        "src/Immigrations/Rooms.cs",
        "src/MigrationsController.cs",
    ] {
        let source_text = format!("using System.Linq;\n{plain_text}");
        let read_result = read_files("performance", &[(MODEL_PATH, MODEL_TEXT), (file_path, &source_text)]);
        assert_eq!(
            list_checks(&read_result, file_path),
            ["unboundedRead:12 C# DbSet.ToList", "loopQuery:13 C# DbSet.Find"],
            "{file_path}"
        );
    }
}

#[test]
fn tells_a_list_of_services_from_a_list_of_rows() {
    // the interface of a service has a method. one with properties alone describes rows
    let service_text = r"using Microsoft.EntityFrameworkCore;

namespace Acme.Clinic;

public interface IKeyed { int Id { get; } }

public interface IVisitKey : IKeyed { DateTime Day { get; } }

public interface IVisitCheck : IKeyed { bool Accepts(Visit visit); }

public class VisitService(
    ClinicContext context, IEnumerable<IVisitKey> keys, IEnumerable<IVisitCheck> checks, IEnumerable<IPlugin> plugins)
{
    public async Task Run()
    {
        foreach (var key in keys)
            await context.Visits.FindAsync(key.Id); // loopQuery
        foreach (var check in checks)
            await context.Visits.FindAsync(check.Id);
        foreach (var plugin in plugins)
            await context.Visits.FindAsync(plugin.Id);
    }
}
";
    let source_files = [(MODEL_PATH, MODEL_TEXT), (SERVICE_PATH, service_text)];
    assert_marked("performance", SERVICE_PATH, &source_files);
}

#[test]
fn follows_a_list_and_a_number_that_a_branch_or_a_loop_changes() {
    assert_body(
        r"        List<Visit> chosen;
        if (code == null) { chosen = visits; } else { chosen = [visits[0]]; }
        foreach (var visit in chosen)
            await context.Doctors.FindAsync(visit.DoctorId); // loopQuery
        List<Visit> one;
        if (code == null) { one = [visits[0]]; } else { one = [visits[1]]; }
        foreach (var visit in one)
            await context.Doctors.FindAsync(visit.DoctorId);

        // a number that the code counted can be as high as the list is long
        var open = 0;
        foreach (var visit in visits)
            if (visit.IsOpen) open++;
        for (var place = 0; place < open; place++)
            await context.Doctors.FindAsync(ids[place]); // loopQuery",
    );
}

#[test]
fn follows_each_list_that_a_new_list_copies() {
    assert_body(
        r"        int[] few = [1, 2];
        int[] copied = [.. few];
        foreach (var id in copied)
            await context.Visits.FindAsync(id);
        int[] joined = [.. ids, .. few];
        foreach (var id in joined)
            await context.Visits.FindAsync(id); // loopQuery",
    );
}

#[test]
fn follows_a_context_through_a_pattern() {
    assert_body(
        r"        var services = scopes.CreateScope().ServiceProvider;
        if (services.GetService<ClinicContext>() is { } first)
            foreach (var id in ids)
                await first.Visits.FindAsync(id); // loopQuery
        if (services.GetService<ClinicContext>() is not { } second) return;
        foreach (var id in ids)
            await second.Visits.FindAsync(id); // loopQuery",
    );
}

#[test]
fn reads_a_class_with_a_value_named_async() {
    // the grammar takes the name for a modifier and loses the class around it
    assert_body(
        r"        var async = count > 3;
        foreach (var id in ids)
            if (async) { await context.SaveChangesAsync(); } // loopQuery
        await context.Visits.ToListAsync(async ? token : default); // unboundedRead",
    );
}
