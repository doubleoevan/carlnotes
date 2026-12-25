//! Checks which extension method a C# call gets. The arguments, the type of the value and the types of .NET decide.

use crate::marked_checks::assert_marked;
use crate::package_uses::{ORDERS_PATH, list_project_uses};
use crate::support::{list_calls, list_checks, list_references, read_files, read_part};

/// Holds a visit, its state and a class that no other type extends.
const VISIT_FILE: (&str, &str) = (
    "src/Visit.cs",
    "namespace Acme.Visits;\n\npublic class Visit { public void Close() { } }\n\npublic enum VisitState { Open, Closed \
     }\n\npublic class Room { }\n",
);

/// Names the file that makes the calls.
const CALLER_PATH: &str = "src/VisitService.cs";

/// Writes a static class with the given extension methods.
fn to_extension_text(class_name: &str, methods_text: &str) -> String {
    format!(
        "using System;\nusing System.Collections.Generic;\nusing System.Linq;\nusing System.Threading.Tasks;\n\n\
         namespace Acme.Visits;\n\npublic static class {class_name}\n{{\n{methods_text}\n}}\n"
    )
}

/// Lists the calls of a method body, each as its name and the path that the map records it under.
fn list_body_calls(extension_files: &[(&str, &str)], body_text: &str) -> Vec<String> {
    let caller_text = format!(
        "using System;\nusing System.Collections.Generic;\nusing System.IO;\nusing System.Linq;\n\
         using System.Threading.Tasks;\n\nnamespace Acme.Visits;\n\npublic class VisitService\n{{\n    \
         public void Run(string text, Guid id, DateTime day, List<Visit> visits, IEnumerable<Visit> others, \
         IQueryable<Visit> rows, Dictionary<string, Visit> named, Task<Visit> task, Visit visit, Room room, \
         VisitState state, Stream stream)\n    {{\n        {body_text}\n    }}\n}}\n"
    );

    // read the caller beside the files with the extension methods
    let caller_line = 13;
    let mut source_files = vec![VISIT_FILE, (CALLER_PATH, &caller_text)];
    source_files.extend(extension_files);
    let read_result = read_files("quality", &source_files);

    // leave out the caller's line, which is the same for every case
    list_calls(&read_result, CALLER_PATH)
        .into_iter()
        .map(|call_text| call_text.replace(&format!(":{caller_line}"), ""))
        .collect()
}

#[test]
fn takes_the_method_with_a_parameter_for_every_argument() {
    let short_text = to_extension_text(
        "ShortPages",
        "    public static IQueryable<Visit> Page(this IQueryable<Visit> rows, int page = 1) => rows;\n    \
         public static IQueryable<Visit> Sort(this IQueryable<Visit> rows, string name) => rows;",
    );
    let long_text = to_extension_text(
        "LongPages",
        "    public static IQueryable<Visit> Page(this IQueryable<Visit> rows, int page, int size, \
         params string[] names) => rows;",
    );
    let property_text = to_extension_text(
        "PageNumbers",
        "    extension(IQueryable<Visit> rows) { public int Page => 1; }",
    );

    // a property of the name takes no arguments, so a call never means it
    let extension_files = [
        ("src/ShortPages.cs", short_text.as_str()),
        ("src/LongPages.cs", long_text.as_str()),
        ("src/PageNumbers.cs", property_text.as_str()),
    ];
    for (body_text, method_path) in [
        ("rows.Page();", "src/ShortPages.cs"),
        ("rows.Page(1);", "src/ShortPages.cs"),
        ("rows.Page(1, 2);", "src/LongPages.cs"),
        ("rows.Page(1, 2, \"id\", \"day\");", "src/LongPages.cs"),
        ("ShortPages.Page(rows, 1);", "src/ShortPages.cs"),
    ] {
        assert_eq!(
            list_body_calls(&extension_files, body_text),
            [format!("Page {method_path}")],
            "{body_text}"
        );
    }
    for body_text in ["rows.Sort();", "rows.Sort(\"id\", \"day\");"] {
        assert!(list_body_calls(&extension_files, body_text).is_empty(), "{body_text}");
    }
}

#[test]
fn takes_only_a_method_that_extends_the_type_of_the_value() {
    let extension_text = to_extension_text(
        "Extensions",
        "    public static string ToSlug(this string text) => text;\n    \
         public static string Shorten(this Guid id) => \"\";\n    \
         public static int CountOpen(this IEnumerable<Visit> visits) => 0;\n    \
         public static Visit Newest(this IQueryable<Visit> rows) => null;\n    \
         public static int CountNamed(this IDictionary<string, Visit> named) => 0;\n    \
         public static void Forget(this Task task) { }\n    \
         public static string Label(this Enum value) => \"\";\n    \
         public static void EndNow(this IDisposable value) { }\n    \
         public static string Describe(this object value) => \"\";\n    \
         public static T Checked<T>(this T value) => value;",
    );
    let extension_files = [("src/Extensions.cs", extension_text.as_str())];
    for (body_text, method_name) in [
        ("text.ToSlug();", "ToSlug"),
        ("id.Shorten();", "Shorten"),
        ("visits.CountOpen();", "CountOpen"),
        ("visits.ToArray().CountOpen();", "CountOpen"),
        ("rows.CountOpen();", "CountOpen"),
        ("rows.Newest();", "Newest"),
        ("visits.AsQueryable().Newest();", "Newest"),
        ("named.CountNamed();", "CountNamed"),
        ("task.Forget();", "Forget"),
        ("state.Label();", "Label"),
        ("stream.EndNow();", "EndNow"),
        ("text.Describe();", "Describe"),
        ("room.Describe();", "Describe"),
        ("room.Checked();", "Checked"),
    ] {
        assert_eq!(
            list_body_calls(&extension_files, body_text),
            [format!("{method_name} src/Extensions.cs")],
            "{body_text}"
        );
    }

    // a text holds characters. a task and a class of the repository are no enum
    for body_text in [
        "visits.ToSlug();",
        "id.ToSlug();",
        "text.Shorten();",
        "text.CountOpen();",
        "named.CountOpen();",
        "named.Newest();",
        "visits.CountNamed();",
        "visits.Forget();",
        "task.Label();",
        "room.Label();",
        "text.EndNow();",
    ] {
        assert!(list_body_calls(&extension_files, body_text).is_empty(), "{body_text}");
    }
}

#[test]
fn leaves_a_method_that_the_type_of_dotnet_has_itself() {
    let extension_text = to_extension_text(
        "Extensions",
        "    public static bool Contains(this IEnumerable<Visit> visits, Visit visit) => true;\n    \
         public static DateTime AddDays(this DateTime day, double count, bool isWorkDay) => day;",
    );
    let extension_files = [("src/Extensions.cs", extension_text.as_str())];
    for body_text in ["visits.Contains(visit);", "day.AddDays(1);"] {
        assert!(list_body_calls(&extension_files, body_text).is_empty(), "{body_text}");
    }

    // an `IEnumerable` has no `Contains` of its own, and no `AddDays` of .NET takes two arguments
    for (body_text, method_name) in [
        ("others.Contains(visit);", "Contains"),
        ("day.AddDays(1, true);", "AddDays"),
    ] {
        assert_eq!(
            list_body_calls(&extension_files, body_text),
            [format!("{method_name} src/Extensions.cs")],
            "{body_text}"
        );
    }
}

#[test]
fn needs_a_known_value_for_a_common_name() {
    let extension_text = to_extension_text(
        "Extensions",
        "    public static IQueryable<Visit> Where(this IQueryable<Visit> rows, string name) => rows;\n    \
         public static IQueryable<Visit> WhereOpen(this IQueryable<Visit> rows) => rows;",
    );
    let extension_files = [("src/Extensions.cs", extension_text.as_str())];
    for (body_text, method_name) in [
        ("rows.Where(\"open\");", "Where"),
        ("rows.WhereOpen();", "WhereOpen"),
        ("Unknown.List().WhereOpen();", "WhereOpen"),
    ] {
        assert_eq!(
            list_body_calls(&extension_files, body_text),
            [format!("{method_name} src/Extensions.cs")],
            "{body_text}"
        );
    }
    assert!(list_body_calls(&extension_files, "Unknown.List().Where(\"open\");").is_empty());
}

#[test]
fn types_a_call_that_can_go_to_methods_of_two_files() {
    let to_text = |class_name: &str| {
        to_extension_text(
            class_name,
            "    public static IEnumerable<Visit> OnlyOpen(this IEnumerable<Visit> visits) => visits;",
        )
    };
    let (first_text, second_text) = (to_text("FirstExtensions"), to_text("SecondExtensions"));
    let extension_files = [
        ("src/FirstExtensions.cs", first_text.as_str()),
        ("src/SecondExtensions.cs", second_text.as_str()),
    ];
    assert_eq!(
        list_body_calls(&extension_files, "visits.OnlyOpen().First().Close();"),
        ["Close src/Visit.cs"]
    );
}

/// Holds a context and a property that an `extension` block adds to it.
const CONTEXT_FILES: [(&str, &str); 2] = [
    (
        "src/ClinicContext.cs",
        "using Microsoft.EntityFrameworkCore;\n\nnamespace Acme.Visits;\n\npublic class ClinicContext : DbContext\n{\n    \
         public DbSet<Visit> Visits { get; set; }\n}\n\npublic static class VisitLists\n{\n    \
         public static void Print(this IEnumerable<Visit> visits) { }\n}\n",
    ),
    (
        "src/ClinicQueries.cs",
        "using System.Linq;\n\nnamespace Acme.Visits;\n\npublic static class ClinicQueries\n{\n    \
         extension(ClinicContext context)\n    {\n        \
         public IQueryable<Visit> OpenVisits => context.Visits.Where(visit => visit.State == VisitState.Open);\n    }\n}\n",
    ),
];

/// Holds a service that reads the property.
const REPORT_FILE: (&str, &str) = (
    "src/VisitReport.cs",
    r"using System.Linq;

namespace Acme.Visits;

public class VisitReport(ClinicContext context)
{
    public void Print(List<VisitState> states)
    {
        foreach (var state in states)
            context.OpenVisits.First(visit => visit.State == state); // loopQuery
        context.OpenVisits.Print();
    }
}
",
);

#[test]
fn gives_an_extension_property_its_type() {
    let source_files = [VISIT_FILE, CONTEXT_FILES[0], CONTEXT_FILES[1], REPORT_FILE];
    assert_marked("performance", REPORT_FILE.0, &source_files);

    // the report references the file of the property
    let whole_result = read_files("performance", &source_files);
    let whole_references = list_references(&whole_result, REPORT_FILE.0);
    assert_eq!(whole_references, [CONTEXT_FILES[0].0, CONTEXT_FILES[1].0, VISIT_FILE.0]);

    // expect the same references, no candidate and no call if another part of the read holds the property
    let selected_paths = source_files.map(|(file_path, _)| file_path);
    let part_result = read_part("performance", &source_files, &selected_paths, &[CONTEXT_FILES[1].0]);
    assert_eq!(list_references(&part_result, REPORT_FILE.0), whole_references);
    assert!(list_checks(&part_result, REPORT_FILE.0).is_empty());
    assert_eq!(
        list_calls(&whole_result, REPORT_FILE.0),
        ["Print src/ClinicContext.cs:11"]
    );
    assert!(list_calls(&part_result, REPORT_FILE.0).is_empty());

    // a property for every context does not hide the one for this context
    let other_text = "using Microsoft.EntityFrameworkCore;\n\nnamespace Acme.Visits;\n\n\
                      public static class AnyQueries\n{\n    \
                      extension(DbContext context)\n    {\n        \
                      public List<Visit> OpenVisits => [];\n    }\n}\n";
    let mut source_files = source_files.to_vec();
    source_files.push(("src/AnyQueries.cs", other_text));
    assert_marked("performance", REPORT_FILE.0, &source_files);

    // expect no candidate and the files of both if another part of the read holds the one for this context
    let selected_paths: Vec<&str> = source_files.iter().map(|(file_path, _)| *file_path).collect();
    let part_result = read_part("performance", &source_files, &selected_paths, &[CONTEXT_FILES[1].0]);
    assert_eq!(
        list_references(&part_result, REPORT_FILE.0),
        [
            "src/AnyQueries.cs",
            CONTEXT_FILES[0].0,
            CONTEXT_FILES[1].0,
            VISIT_FILE.0
        ]
    );
    assert!(list_checks(&part_result, REPORT_FILE.0).is_empty());
}

#[test]
fn counts_an_extension_property_as_the_app_and_not_as_the_package() {
    let settings_text = "using StackExchange.Redis;\n\nnamespace Acme.Api;\n\npublic static class CacheSettings\n{\n    \
                         extension(IDatabase database)\n    {\n        \
                         public string Region => \"eu\";\n    }\n}\n";
    let orders_text = "using StackExchange.Redis;\n\nnamespace Acme.Api;\n\npublic class Orders(IDatabase database)\n{\n    \
                       public string Region => database.Region;\n    public int Place => database.Database;\n}\n";
    let source_files = [
        (ORDERS_PATH, orders_text),
        ("src/Acme.Api/CacheSettings.cs", settings_text),
    ];
    assert_eq!(
        list_project_uses(&["StackExchange.Redis"], &source_files),
        ["stackexchange.redis IDatabase.Database:8 x1"]
    );
}
