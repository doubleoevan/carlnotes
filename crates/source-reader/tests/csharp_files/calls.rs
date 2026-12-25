//! Checks that the map records a C# call only for a declaration that the read holds.

use source_reader::repository_map::file_imports::MAXIMUM_CALLS;

use crate::support::{list_calls, list_references, read_files};

/// Names the file that makes the calls.
const CALLER_PATH: &str = "src/VisitController.cs";

/// Holds the interface of the service.
const INTERFACE_FILE: (&str, &str) = (
    "src/IVisitService.cs",
    "namespace Acme.Visits;\n\npublic interface IVisitService\n{\n    void Schedule(int id);\n}\n",
);

/// Holds the class with a method of its own and a method of its base type.
const SERVICE_FILE: (&str, &str) = (
    "src/VisitService.cs",
    "namespace Acme.Visits;\n\npublic class VisitService : BaseService, IVisitService\n{\n    \
     public void Schedule(int id) { Log(\"\"); }\n}\n",
);

/// Holds the base type.
const BASE_FILE: (&str, &str) = (
    "src/BaseService.cs",
    "namespace Acme.Visits;\n\npublic abstract class BaseService\n{\n    public void Log(string text) { }\n}\n",
);

#[test]
fn names_a_method_of_the_type_and_of_its_base_type() {
    let caller_text = "namespace Acme.Visits;\n\npublic class VisitController\n{\n    \
                       private readonly VisitService _visits;\n\n    public void Post()\n    {\n        \
                       _visits.Schedule(1);\n        this._visits.Log(\"\");\n    }\n}\n";
    let read_result = read_files(
        "quality",
        &[INTERFACE_FILE, SERVICE_FILE, BASE_FILE, (CALLER_PATH, caller_text)],
    );
    assert_eq!(
        list_calls(&read_result, CALLER_PATH),
        ["Schedule src/VisitService.cs:9", "Log src/BaseService.cs:10"]
    );
    assert_eq!(
        list_references(&read_result, CALLER_PATH),
        [BASE_FILE.0, SERVICE_FILE.0]
    );
    assert_eq!(list_calls(&read_result, SERVICE_FILE.0), ["Log src/BaseService.cs:5"]);
}

#[test]
fn names_the_constructor_of_the_type_that_the_code_creates() {
    let caller_text = "namespace Acme.Visits;\n\npublic class VisitController\n{\n    \
                       public object Get() => new VisitService();\n    \
                       public void Post() => new VisitService().Schedule(1);\n}\n";
    let read_result = read_files("quality", &[SERVICE_FILE, BASE_FILE, (CALLER_PATH, caller_text)]);

    // a constructor counts under the name of its type
    assert_eq!(
        list_calls(&read_result, CALLER_PATH),
        [
            "VisitService src/VisitService.cs:5",
            "VisitService src/VisitService.cs:6",
            "Schedule src/VisitService.cs:6"
        ]
    );
    assert_eq!(list_references(&read_result, CALLER_PATH), [SERVICE_FILE.0]);
}

#[test]
fn keeps_the_first_calls_of_a_file_with_very_many() {
    let call_lines = "        visits.Schedule(1);\n".repeat(MAXIMUM_CALLS + 50);
    let caller_text = format!(
        "namespace Acme.Visits;\n\npublic class VisitController(VisitService visits)\n{{\n    \
         public void Post()\n    {{\n{call_lines}    }}\n}}\n"
    );

    // read a file with more calls than a file keeps
    let read_result = read_files("quality", &[SERVICE_FILE, BASE_FILE, (CALLER_PATH, &caller_text)]);
    let caller_calls = list_calls(&read_result, CALLER_PATH);
    assert_eq!(caller_calls.len(), MAXIMUM_CALLS);
    assert_eq!(caller_calls[0], "Schedule src/VisitService.cs:7");
}

#[test]
fn names_a_method_of_the_base_type_behind_base() {
    let caller_text = "namespace Acme.Visits;\n\npublic class VisitController : BaseService\n{\n    \
                       public new void Log(string text) => base.Log(text);\n    \
                       public void Post() => base.Missing();\n}\n";
    let read_result = read_files("quality", &[BASE_FILE, (CALLER_PATH, caller_text)]);
    assert_eq!(list_calls(&read_result, CALLER_PATH), ["Log src/BaseService.cs:5"]);
}

#[test]
fn names_the_file_of_an_interface() {
    let caller_text = "namespace Acme.Visits;\n\npublic class VisitController(IVisitService visits)\n{\n    \
                       public void Post() => visits.Schedule(1);\n}\n";
    let program_text = "using Acme.Visits;\n\nvar builder = WebApplication.CreateBuilder(args);\n\
                        builder.Services.AddScoped<IVisitService, VisitService>();\n";
    let program_path = "src/Program.cs";
    let read_result = read_files(
        "quality",
        &[
            INTERFACE_FILE,
            SERVICE_FILE,
            BASE_FILE,
            (CALLER_PATH, caller_text),
            (program_path, program_text),
        ],
    );
    assert_eq!(
        list_calls(&read_result, CALLER_PATH),
        ["Schedule src/IVisitService.cs:5"]
    );
    assert_eq!(
        list_references(&read_result, SERVICE_FILE.0),
        [BASE_FILE.0, INTERFACE_FILE.0]
    );
    assert_eq!(
        list_references(&read_result, program_path),
        [INTERFACE_FILE.0, SERVICE_FILE.0]
    );
}

/// Holds a visit and a room, each with no method.
const VISIT_FILE: (&str, &str) = (
    "src/Visit.cs",
    "namespace Acme.Visits;\n\npublic class Visit { }\n\npublic class Room { }\n",
);

/// Holds a class that calls an extension method on a visit.
const DTO_CALLER_TEXT: &str = "using Acme.Mapping;\n\nnamespace Acme.Visits;\n\npublic class VisitController\n{\n    \
                               public object Get(Visit visit) => visit.ToDto();\n}\n";

#[test]
fn names_the_one_visible_extension_method() {
    let extension_texts = [
        "namespace Acme.Mapping;\n\npublic static class VisitMapping\n{\n    \
         public static object ToDto(this Visits.Visit visit) => visit;\n}\n",
        "namespace Acme.Mapping;\n\npublic static class VisitMapping\n{\n    extension(Visits.Visit visit)\n    {\n        \
         public object ToDto() => visit;\n    }\n}\n",
    ];
    for extension_text in extension_texts {
        let extension_file = ("src/VisitMapping.cs", extension_text);

        // a method for another type, one that needs an argument and one of an unseen namespace don't count
        let other_files = [
            (
                "src/RoomMapping.cs",
                "namespace Acme.Mapping;\n\npublic static class RoomMapping\n{\n    \
                 public static object ToDto(this Visits.Room room) => room;\n}\n",
            ),
            (
                "src/SizedMapping.cs",
                "namespace Acme.Mapping;\n\npublic static class SizedMapping\n{\n    \
                 public static object ToDto(this Visits.Visit visit, int size) => visit;\n}\n",
            ),
            (
                "src/HiddenMapping.cs",
                "namespace Acme.Hidden;\n\npublic static class HiddenMapping\n{\n    \
                 public static object ToDto(this Visits.Visit visit) => visit;\n}\n",
            ),
        ];
        let caller_file = (CALLER_PATH, DTO_CALLER_TEXT);
        let read_result = read_files(
            "quality",
            &[
                VISIT_FILE,
                extension_file,
                other_files[0],
                other_files[1],
                other_files[2],
                caller_file,
            ],
        );
        assert_eq!(
            list_calls(&read_result, CALLER_PATH),
            ["ToDto src/VisitMapping.cs:7"],
            "{extension_text}"
        );
        assert_eq!(
            list_references(&read_result, CALLER_PATH),
            [VISIT_FILE.0, extension_file.0]
        );
    }
}

#[test]
fn leaves_an_extension_method_that_two_files_declare() {
    let to_extension_text = |class_name: &str| {
        format!(
            "namespace Acme.Mapping;\n\npublic static class {class_name}\n{{\n    \
             public static object ToDto(this Visits.Visit visit) => visit;\n}}\n"
        )
    };
    let read_result = read_files(
        "quality",
        &[
            VISIT_FILE,
            ("src/FirstMapping.cs", &to_extension_text("FirstMapping")),
            ("src/SecondMapping.cs", &to_extension_text("SecondMapping")),
            (CALLER_PATH, DTO_CALLER_TEXT),
        ],
    );
    assert!(list_calls(&read_result, CALLER_PATH).is_empty());
    assert_eq!(
        list_references(&read_result, CALLER_PATH),
        ["src/FirstMapping.cs", "src/SecondMapping.cs", VISIT_FILE.0]
    );
}

#[test]
fn gives_an_extension_method_only_to_a_value_that_can_have_it() {
    let extension_file = (
        "src/Extensions.cs",
        "namespace Acme.Visits;\n\npublic static class Extensions\n{\n    \
         public static bool IsEmpty(this Guid id) => true;\n    \
         public static bool HasKey(this Visit visit, string key) => true;\n    \
         public static void Register(this IServiceCollection services) { }\n}\n",
    );
    let list_body_calls = |body_text: &str| -> Vec<String> {
        let caller_text = format!(
            "namespace Acme.Visits;\n\npublic class VisitController\n{{\n    public void Post(string text, Guid id, \
             Dictionary<string, int> counts, ServiceCollection services, Visit visit, object any)\n    {{\n        \
             {body_text}\n    }}\n}}\n"
        );
        let read_result = read_files("quality", &[VISIT_FILE, extension_file, (CALLER_PATH, &caller_text)]);
        list_calls(&read_result, CALLER_PATH)
    };

    // a value of the extended type has the method, and one of another outside type can have it too
    let extended_bodies = [
        ("id.IsEmpty();", "IsEmpty"),
        ("visit.HasKey(\"\");", "HasKey"),
        ("any.HasKey(\"\");", "HasKey"),
        ("services.Register();", "Register"),
        ("Find().Register();", "Register"),
    ];
    for (body_text, method_name) in extended_bodies {
        assert_eq!(
            list_body_calls(body_text),
            [format!("{method_name} src/Extensions.cs:7")],
            "{body_text}"
        );
    }

    // the name of a type has no extension method. a dictionary is no visit, and a visit is no service collection
    for body_text in [
        "string.IsEmpty(text);",
        "Guid.IsEmpty(id);",
        "counts.HasKey(\"\");",
        "visit.Register();",
    ] {
        assert!(list_body_calls(body_text).is_empty(), "{body_text}");
    }
}

#[test]
fn takes_the_extension_method_of_the_known_type_first() {
    // extend two unrelated types with a method of one name
    let to_extension_text = |class_name: &str, type_name: &str| {
        format!(
            "namespace Acme.Visits;\n\npublic static class {class_name}\n{{\n    \
             public static string GetValue(this {type_name} value, string name) => name;\n}}\n"
        )
    };

    // call the method on a value of the second type
    let caller_text = "namespace Acme.Visits;\n\npublic class VisitController\n{\n    \
                       public string Get(ClaimsPrincipal user) => user.GetValue(\"id\");\n}\n";
    let read_result = read_files(
        "quality",
        &[
            (
                "src/JsonExtensions.cs",
                &to_extension_text("JsonExtensions", "JsonElement"),
            ),
            (
                "src/UserExtensions.cs",
                &to_extension_text("UserExtensions", "ClaimsPrincipal"),
            ),
            (CALLER_PATH, caller_text),
        ],
    );

    // expect the method that extends the type of the value
    assert_eq!(
        list_calls(&read_result, CALLER_PATH),
        ["GetValue src/UserExtensions.cs:5"]
    );
    assert_eq!(list_references(&read_result, CALLER_PATH), ["src/UserExtensions.cs"]);
}

#[test]
fn takes_the_extension_method_of_the_nearer_element_type() {
    let to_extension_text = |class_name: &str, method_text: &str| {
        format!(
            "namespace Acme.Visits;\n\npublic static class {class_name}\n{{\n    \
             public static int {method_text} => 1;\n}}\n"
        )
    };

    // extend a list of one type, of every type and of the nearer type
    let animal_text = to_extension_text("AnimalExports", "Export(this IEnumerable<Animal> rows)");
    let any_text = to_extension_text("AnyExports", "Export<T>(this IEnumerable<T> rows)");
    let cat_text = to_extension_text("CatExports", "Export(this IEnumerable<Cat> rows)");
    let caller_text = r"namespace Acme.Visits;

public class Animal { }

public class Cat : Animal { }

public class Dog : Animal { }

public class AnimalController
{
    public int GetCats(List<Cat> cats) => cats.Export();
    public int GetAnimals(List<Animal> animals) => animals.Export();
    public int GetDogs(List<Dog> dogs) => dogs.Export();
}
";
    let read_result = read_files(
        "quality",
        &[
            ("src/AnimalExports.cs", &animal_text),
            ("src/AnyExports.cs", &any_text),
            ("src/CatExports.cs", &cat_text),
            (CALLER_PATH, caller_text),
        ],
    );

    // all three methods take a list of cats. dogs have no method of their own, and the one for every type fits them
    // better than the one for animals
    assert_eq!(
        list_calls(&read_result, CALLER_PATH),
        [
            "Export src/CatExports.cs:11",
            "Export src/AnimalExports.cs:12",
            "Export src/AnyExports.cs:13",
        ]
    );
}

#[test]
fn prefers_a_method_of_the_type_to_an_extension() {
    let visit_file = (
        "src/Visit.cs",
        "namespace Acme.Visits;\n\npublic class Visit\n{\n    public object ToDto() => this;\n}\n",
    );
    let extension_file = (
        "src/VisitMapping.cs",
        "namespace Acme.Mapping;\n\npublic static class VisitMapping\n{\n    \
         public static object ToDto(this Visits.Visit visit) => visit;\n}\n",
    );
    let read_result = read_files("quality", &[visit_file, extension_file, (CALLER_PATH, DTO_CALLER_TEXT)]);
    assert_eq!(list_calls(&read_result, CALLER_PATH), ["ToDto src/Visit.cs:7"]);
}

#[test]
fn records_no_call_of_a_method_that_no_file_declares() {
    let context_file = (
        "src/ClinicContext.cs",
        "using Microsoft.EntityFrameworkCore;\n\nnamespace Acme.Visits;\n\npublic class ClinicContext : DbContext { }\n",
    );
    let caller_text = "namespace Acme.Visits;\n\npublic class VisitController(ClinicContext context)\n{\n    \
                       public Task Post() => context.SaveChangesAsync();\n}\n";
    let read_result = read_files("quality", &[context_file, (CALLER_PATH, caller_text)]);
    assert!(list_calls(&read_result, CALLER_PATH).is_empty());
    assert_eq!(list_references(&read_result, CALLER_PATH), [context_file.0]);
}

#[test]
fn reads_a_static_method_and_a_static_using() {
    let math_file = (
        "src/Prices.cs",
        "namespace Acme.Billing;\n\npublic static class Prices\n{\n    public const int Base = 1;\n    \
         public static int Total(int count) => count;\n}\n",
    );
    let caller_text = "using static Acme.Billing.Prices;\n\nnamespace Acme.Visits;\n\npublic class VisitController\n{\n    \
                       public int First() => Total(Base);\n    public int Second() => Billing.Prices.Total(1);\n}\n";
    let read_result = read_files("quality", &[math_file, (CALLER_PATH, caller_text)]);
    assert_eq!(
        list_calls(&read_result, CALLER_PATH),
        ["Total src/Prices.cs:7", "Total src/Prices.cs:8"]
    );
    assert_eq!(list_references(&read_result, CALLER_PATH), [math_file.0]);
}

#[test]
fn reads_the_types_inside_a_static_using_of_a_short_name() {
    let prices_file = (
        "src/Prices.cs",
        "namespace Acme.Billing;\n\npublic static class Prices\n{\n    public static class Rooms { public static int \
         Read() => 1; }\n}\n",
    );

    // the name goes on from a using of the file or from a namespace around the code
    for usings_text in [
        "using Acme.Billing;\nnamespace Acme.Visits;\nusing static Prices;",
        "using System;\nnamespace Acme.Billing.Cards;\nusing static Prices;",
        "using System;\nnamespace Acme.Visits;\nusing static Acme.Billing.Prices;",
    ] {
        let caller_text = format!("{usings_text}\npublic class VisitController {{ int First() => Rooms.Read(); }}\n");
        let read_result = read_files("quality", &[prices_file, (CALLER_PATH, caller_text.as_str())]);
        assert_eq!(list_calls(&read_result, CALLER_PATH), ["Read src/Prices.cs:4"]);
    }
}

#[test]
fn leaves_a_call_of_a_local_function() {
    let caller_text = "namespace Acme.Visits;\n\npublic class VisitController : BaseService\n{\n    public void Post()\n    \
                       {\n        Log(1);\n        void Log(int id) { }\n    }\n}\n";
    let read_result = read_files("quality", &[BASE_FILE, (CALLER_PATH, caller_text)]);
    assert!(list_calls(&read_result, CALLER_PATH).is_empty());
}
