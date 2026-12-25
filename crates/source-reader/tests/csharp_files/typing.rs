//! Checks where a C# value gets its type from. Each case calls a method that only the expected type declares.

use crate::support::{list_calls, read_files};

/// Names the file with the types of the cases.
const MODEL_PATH: &str = "src/Model.cs";

/// Holds a visit, its room, a store of visits and a context with the store.
const MODEL_TEXT: &str = r"using System.Threading.Tasks;

namespace Acme.Visits;

public class Visit
{
    public Room Room { get; set; }
    public void Close() { }
    public static Visit Parse(string text) => new();
}

public class Room
{
    public void Clean() { }
}

public class VisitStore
{
    public Visit Find(int id) => new();
    public List<Visit> List() => [];
    public Task<Visit> FindAsync(int id) => Task.FromResult(new Visit());
    public Task<List<Visit>> ListAsync() => Task.FromResult(new List<Visit>());
    public VisitStore Open() => this;
}

public class ClinicContext
{
    public VisitStore Visits { get; } = new();
}
";

/// Lists the calls of `Close` and `Clean` in a method body, each with its line in the file.
fn list_body_calls(body_text: &str) -> Vec<String> {
    let service_text = format!(
        "using System.Collections.Generic;\nusing System.Linq;\nusing System.Threading.Tasks;\n\
         using Microsoft.Extensions.DependencyInjection;\nusing Microsoft.Extensions.Options;\n\n\
         namespace Acme.Visits;\n\n\
         public class VisitService(ClinicContext context, IServiceProvider provider, IOptions<Visit> options)\n{{\n    \
         public async Task Run(List<Visit> visits, Visit[] others, object value)\n    {{\n{body_text}\n    }}\n}}\n"
    );
    let read_result = read_files(
        "quality",
        &[(MODEL_PATH, MODEL_TEXT), ("src/VisitService.cs", &service_text)],
    );
    list_calls(&read_result, "src/VisitService.cs")
        .into_iter()
        .map(|call_text| call_text.replace(" src/Model.cs", ""))
        .filter(|call_text| call_text.starts_with("Close") || call_text.starts_with("Clean"))
        .collect()
}

/// Checks that each line of a body calls a method of a typed value.
fn assert_typed(body_text: &str) {
    let first_line = 13;
    let expected_calls: Vec<String> = body_text
        .lines()
        .zip(first_line..)
        .filter_map(|(line_text, line_number)| {
            // pass over a line that calls neither method
            let called_name = ["Close", "Clean"]
                .into_iter()
                .find(|called_name| line_text.contains(&format!("{called_name}()")))?;
            Some(format!("{called_name}:{line_number}"))
        })
        .collect();

    // compare the expected calls with the calls of the body
    assert!(!expected_calls.is_empty(), "{body_text}");
    assert_eq!(list_body_calls(body_text), expected_calls, "{body_text}");
}

#[test]
fn types_a_value_from_its_declaration() {
    for body_text in [
        "context.Visits.Find(1).Close();",
        "var store = context.Visits;\nvar visit = store.Find(1);\nvisit.Close();\nvisit.Room.Clean();",
        "var visit = new Visit();\nvisit.Close();",
        "Visit visit = new() { Room = new() };\nvisit.Close();",
        "((Visit)value).Close();",
        "(value as Visit)?.Close();",
        "if (value is Visit visit)\n    visit.Close();",
        "switch (value)\n{\n    case Visit visit: visit.Close(); break;\n}",
        "visits[0].Close();",
        "others[0].Close();",
        "visits[0]!.Room?.Clean();",
        "Visit.Parse(\"\").Close();",
        "var visit = value is null ? new Visit() : context.Visits.Find(1);\nvisit.Close();",
        "options.Value.Close();",
    ] {
        assert_typed(body_text);
    }
}

#[test]
fn types_the_elements_of_a_list() {
    for body_text in [
        "foreach (var visit in visits)\n    visit.Close();",
        "foreach (var visit in context.Visits.List())\n    visit.Close();",
        "visits.ForEach(visit => visit.Close());",
        "visits.Where(visit => true).ToList().ForEach(visit =>\n{\n    visit.Close();\n});",
        "visits.First(visit => true).Close();",
        "visits.OrderBy(visit => visit.Room).Take(5).ToArray()[0].Close();",
        "var closed = from visit in visits\n    where visit.Room != null\n    let room = visit.Room\n    select visit;\n\
         closed.First().Close();",
    ] {
        assert_typed(body_text);
    }
}

#[test]
fn counts_a_task_as_its_result_only_after_the_code_waits() {
    for body_text in [
        "(await context.Visits.FindAsync(1)).Close();",
        "var visit = await context.Visits.FindAsync(1).ConfigureAwait(false);\nvisit.Close();",
        "var task = context.Visits.FindAsync(1);\nvar visit = await task;\nvisit.Close();",
        "context.Visits.FindAsync(1).Result.Close();",
        "context.Visits.FindAsync(1).GetAwaiter().GetResult().Close();",
        "foreach (var visit in await context.Visits.ListAsync())\n    visit.Close();",
        "var visits = await context.Visits.ListAsync();\nvisits[0].Close();",
    ] {
        assert_typed(body_text);
    }

    // the task itself has no method of what it yields
    assert!(list_body_calls("context.Visits.FindAsync(1).Close();").is_empty());
    assert!(list_body_calls("var visit = context.Visits.FindAsync(1);\nvisit.Close();").is_empty());
}

#[test]
fn types_the_names_of_a_deconstruction_by_their_written_types() {
    for body_text in [
        "(Visit visit, Room room) = Unknown.Load();\nvisit.Close();\nroom.Clean();",
        "foreach ((Visit visit, var count) in Unknown.Pairs())\n    visit.Close();",
    ] {
        assert_typed(body_text);
    }

    // `var` gives a name no known type, whatever an earlier name of the method holds
    for body_text in [
        "var (visit, room) = Unknown.Load();\nvisit.Close();\nroom.Clean();",
        "foreach (var (key, visit) in Unknown.Pairs())\n    visit.Close();",
        "if (value is { } found)\n{\n    var (visits, count) = Unknown.Load();\n    visits.First().Close();\n}",
    ] {
        assert!(list_body_calls(body_text).is_empty(), "{body_text}");
    }
}

#[test]
fn types_a_service_from_the_container() {
    for body_text in [
        "var visit = provider.GetRequiredService<Visit>();\nvisit.Close();",
        "provider.GetService<Visit>()?.Close();",
        "foreach (var visit in provider.GetServices<Visit>())\n    visit.Close();",
        "using var scope = provider.CreateScope();\nscope.ServiceProvider.GetRequiredService<Visit>().Close();",
    ] {
        assert_typed(body_text);
    }
}

#[test]
fn types_a_value_that_a_call_reads_from_a_text() {
    for body_text in [
        "var visit = JsonConvert.DeserializeObject<Visit>(text);\nvisit.Close();",
        "foreach (var visit in JsonConvert.DeserializeObject<List<Visit>>(text))\n    visit.Close();",
        "row.ToObject<Visit>().Close();",
    ] {
        assert_typed(body_text);
    }
}

#[test]
fn leaves_a_value_with_no_known_type() {
    for body_text in [
        "var visit = Unknown.Find();\nvisit.Close();",
        "dynamic visit = value;\nvisit.Close();",
        "value.Close();",
    ] {
        assert!(list_body_calls(body_text).is_empty(), "{body_text}");
    }
}
