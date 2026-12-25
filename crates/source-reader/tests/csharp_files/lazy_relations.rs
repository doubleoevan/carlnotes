//! Checks the C# candidates for a relation that loads with a query of its own for each row of a loop.

use crate::marked_checks::assert_marked;
use crate::support::{list_checks, read_files};

/// Names the file with the entities.
const MODEL_PATH: &str = "src/Model.cs";

/// Names the file that the tests read.
const SERVICE_PATH: &str = "src/VisitService.cs";

/// Holds entities with virtual relations and the context that has their tables.
const MODEL_TEXT: &str = r"using Microsoft.EntityFrameworkCore;

namespace Acme.Clinic;

public class Visit
{
    public int Id { get; set; }
    public virtual string Notes { get; set; }
    public virtual VisitState State { get; set; }
    public virtual Doctor Doctor { get; set; }
    public virtual ICollection<Fee> Fees { get; set; }
    public Room Room { get; set; }
}

public class Doctor { public string Name { get; set; } public virtual Ward Ward { get; set; } }

public class Fee { public decimal Amount { get; set; } }

public class Room { public string Name { get; set; } }

public class Ward { public string Name { get; set; } }

public enum VisitState { Open, Closed }

public class ClinicContext : DbContext
{
    public DbSet<Visit> Visits { get; set; }
}
";

/// Turns lazy loading on for the context.
const LAZY_START: (&str, &str) = (
    "src/Program.cs",
    "using Acme.Clinic;\nusing Microsoft.EntityFrameworkCore;\n\nvar builder = WebApplication.CreateBuilder(args);\nbuilder.Services.AddDbContext<ClinicContext>(options => options.UseLazyLoadingProxies());\n",
);

/// Reads each relation of a visit in a loop over visits that the caller passes.
const LOOP_BODY: &str = r"        foreach (var visit in visits)
        {
            Show(visit.Doctor.Name); // loopQuery
            Show(visit.Doctor.Name);
            Show(visit.Doctor.Ward.Name); // loopQuery
            Show(visit.Fees.Sum(fee => fee.Amount)); // loopQuery
            Show(visit.Room.Name);
            Show(visit.Notes);
            Show(visit.State);
        }
        visits.Select(visit => visit.Doctor.Name).ToList(); // loopQuery
        Show(visits[0].Doctor.Name);";

/// Writes a service with a method around a body.
fn to_service_text(usings_text: &str, body_text: &str) -> String {
    format!(
        "{usings_text}\n\nnamespace Acme.Clinic;\n\npublic class VisitService(ClinicContext context)\n{{\n    public async Task Run(List<Visit> visits)\n    {{\n{body_text}\n    }}\n}}\n"
    )
}

/// Checks the marks of a method's body in a program that turns lazy loading on.
fn assert_lazy_body(body_text: &str) {
    let service_text = to_service_text("using Microsoft.EntityFrameworkCore;", body_text);
    let source_files = [
        (MODEL_PATH, MODEL_TEXT),
        LAZY_START,
        (SERVICE_PATH, service_text.as_str()),
    ];
    assert_marked("performance", SERVICE_PATH, &source_files);
}

/// Removes the marks of a text, for a program in which the same code loads nothing.
fn without_marks(marked_text: &str) -> String {
    marked_text.replace(" // loopQuery", "")
}

#[test]
fn finds_a_virtual_relation_of_each_row() {
    assert_lazy_body(LOOP_BODY);
}

#[test]
fn needs_a_program_that_turns_lazy_loading_on() {
    let service_text = without_marks(&to_service_text("using Microsoft.EntityFrameworkCore;", LOOP_BODY));
    let source_files = [(MODEL_PATH, MODEL_TEXT), (SERVICE_PATH, service_text.as_str())];
    assert_marked("performance", SERVICE_PATH, &source_files);
}

#[test]
fn finds_a_relation_that_a_lazy_loader_loads() {
    let model_text = r"using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;

namespace Acme.Clinic;

public class Visit(ILazyLoader lazyLoader)
{
    private Doctor _doctor;
    private Doctor _nurse;
    public Doctor Doctor { get => lazyLoader.Load(this, ref _doctor); set => _doctor = value; }
    public Doctor Nurse { get => _nurse; set => _nurse = value; }
}

public class Doctor { public string Name { get; set; } }

public class ClinicContext : DbContext { public DbSet<Visit> Visits { get; set; } }
";
    let body_text = "        foreach (var visit in visits)\n        {\n            Show(visit.Doctor.Name); // loopQuery\n            Show(visit.Nurse.Name);\n        }";
    let service_text = to_service_text("using Microsoft.EntityFrameworkCore;", body_text);
    assert_marked(
        "performance",
        SERVICE_PATH,
        &[(MODEL_PATH, model_text), (SERVICE_PATH, &service_text)],
    );
}

#[test]
fn finds_a_virtual_relation_of_the_older_entity_framework() {
    let old_model = MODEL_TEXT.replace("using Microsoft.EntityFrameworkCore;", "using System.Data.Entity;");
    let service_text = to_service_text("using System.Data.Entity;", LOOP_BODY);
    assert_marked(
        "performance",
        SERVICE_PATH,
        &[(MODEL_PATH, &old_model), (SERVICE_PATH, &service_text)],
    );

    // a context that sets one of the two settings turns it off
    for setting_name in ["LazyLoadingEnabled", "ProxyCreationEnabled"] {
        let set_model = old_model.replace(
            "public class ClinicContext : DbContext\n{\n",
            &format!("public class ClinicContext : DbContext\n{{\n    public ClinicContext() {{ Configuration.{setting_name} = false; }}\n"),
        );
        assert_ne!(set_model, old_model);
        let clear_text = without_marks(&service_text);
        assert_marked(
            "performance",
            SERVICE_PATH,
            &[(MODEL_PATH, &set_model), (SERVICE_PATH, &clear_text)],
        );
    }
}

#[test]
fn clears_a_relation_that_the_query_loads() {
    assert_lazy_body(
        r#"        foreach (var visit in await context.Visits.Include(visit => visit.Doctor).Take(50).ToListAsync())
        {
            Show(visit.Doctor.Name);
            Show(visit.Fees.Count); // loopQuery
        }
        var loaded = await context.Visits.Include("Doctor.Ward").Take(50).ToListAsync();
        foreach (var visit in loaded)
            Show(visit.Doctor.Ward.Name);
        foreach (var visit in context.Visits.Include(visit => visit.Doctor).ThenInclude(doctor => doctor.Ward))
            Show(visit.Doctor.Ward.Name);"#,
    );

    // a projection is a part of the query
    assert_lazy_body(
        r"        await context.Visits.Take(50).Select(visit => visit.Doctor.Name).ToListAsync();
        await context.Visits.Take(50).Where(visit => visit.Fees.Any()).ToListAsync();",
    );
}

#[test]
fn trusts_a_row_from_elsewhere_with_what_the_file_loads() {
    assert_lazy_body(
        r"        var others = context.Visits.Include(visit => visit.Doctor);
        foreach (var visit in visits)
        {
            Show(visit.Doctor.Name);
            Show(visit.Fees.Count); // loopQuery
        }
        foreach (var visit in context.Visits.Where(visit => visit.Id > 5))
            Show(visit.Doctor.Name); // loopQuery",
    );
}

/// Checks the marks of a loop over the visits that a method of another file returns. The file of the method comes after
/// the loop in the order of the paths.
fn assert_returned_rows(queries_text: &str, body_text: &str) {
    let service_text = to_service_text("using Microsoft.EntityFrameworkCore;", body_text);
    let queries_text = format!("using Microsoft.EntityFrameworkCore;\n\nnamespace Acme.Clinic;\n\n{queries_text}\n");
    let source_files = [
        (MODEL_PATH, MODEL_TEXT),
        LAZY_START,
        (SERVICE_PATH, service_text.as_str()),
        ("src/Zone/VisitQueries.cs", queries_text.as_str()),
    ];
    assert_marked("performance", SERVICE_PATH, &source_files);
}

#[test]
fn trusts_the_rows_of_a_method_with_what_it_loads() {
    let queries_text = r#"public class VisitQueries(ClinicContext context)
{
    public Task<List<Visit>> ListWithDoctorAsync() =>
        context.Visits.Include(visit => visit.Doctor).Take(50).ToListAsync();
    public List<Visit> ListWithText() => context.Visits.Include("Doctor").Take(50).ToList();
    public Task<List<Visit>> ListAsync() => context.Visits.Take(50).ToListAsync();
    public Task<List<Visit>> ListAsync(int roomId) => context.Visits.Include(visit => visit.Fees).Take(50).ToListAsync();
    public IQueryable<Visit> WithDoctor() => context.Visits.Include(visit => visit.Doctor);
}"#;

    // a relation that the method does not load runs a query for each row
    assert_returned_rows(
        queries_text,
        r"        var queries = new VisitQueries(context);
        foreach (var visit in await queries.ListWithDoctorAsync())
        {
            Show(visit.Doctor.Name);
            Show(visit.Fees.Count); // loopQuery
        }
        var others = queries.ListWithText();
        foreach (var other in others)
            Show(other.Doctor.Name);
        var plain = await queries.ListAsync();
        foreach (var visit in plain)
            Show(visit.Doctor.Name); // loopQuery
        foreach (var visit in await queries.ListAsync(5))
        {
            Show(visit.Fees.Count);
            Show(visit.Doctor.Name); // loopQuery
        }
        foreach (var visit in await queries.WithDoctor().Where(visit => visit.Id > 5).Take(50).ToListAsync())
        {
            Show(visit.Doctor.Name);
            Show(visit.Fees.Count); // loopQuery
        }",
    );
}

#[test]
fn trusts_the_rows_of_an_interface_with_what_one_class_loads() {
    let queries_text = r"public interface IVisits { Task<List<Visit>> ListAsync(); Task<List<Visit>> ListPlainAsync(); }

public class StoredVisits(ClinicContext context) : IVisits
{
    public Task<List<Visit>> ListAsync() => context.Visits.Include(visit => visit.Doctor).Take(50).ToListAsync();
    public Task<List<Visit>> ListPlainAsync() => context.Visits.Take(50).ToListAsync();
}

public class NoVisits : IVisits
{
    public Task<List<Visit>> ListAsync() => Task.FromResult(new List<Visit>());
    public Task<List<Visit>> ListPlainAsync() => Task.FromResult(new List<Visit>());
}";
    assert_returned_rows(
        queries_text,
        r"        IVisits stored = Find();
        foreach (var visit in await stored.ListAsync())
            Show(visit.Doctor.Name);
        foreach (var visit in await stored.ListPlainAsync())
            Show(visit.Doctor.Name); // loopQuery
        foreach (var visit in await ListHere())
            Show(visit.Fees.Count); // loopQuery

        Task<List<Visit>> ListHere() => context.Visits.Take(50).ToListAsync();",
    );
}

#[test]
fn says_which_relation_loads() {
    let service_text = to_service_text(
        "using Microsoft.EntityFrameworkCore;",
        "        foreach (var visit in visits)\n            Show(visit.Doctor.Name);",
    );
    let source_files = [
        (MODEL_PATH, MODEL_TEXT),
        LAZY_START,
        (SERVICE_PATH, service_text.as_str()),
    ];
    let read_result = read_files("performance", &source_files);
    assert_eq!(
        list_checks(&read_result, SERVICE_PATH),
        ["loopQuery:10 C# Visit.Doctor"]
    );
}
