//! Checks the names that a C# using gives to a type or to a namespace, in one file and in a whole project.

use crate::support::{list_calls, list_references, read_files};

/// Holds the aliased class.
const SCHEDULE_FILE: (&str, &str) = (
    "src/Visits/VisitSchedule.cs",
    "namespace Acme.Visits;\n\npublic class VisitSchedule\n{\n    public static VisitSchedule Create() => new();\n    \
     public void Print() { }\n}\n",
);

/// Names the file that uses the alias.
const SERVICE_PATH: &str = "src/Work/VisitService.cs";

/// Holds a class that calls the aliased class through its alias.
const SERVICE_TEXT: &str = "namespace Acme.Work;\n\npublic class VisitService\n{\n    public void Run()\n    {\n        \
                            var schedule = Schedule.Create();\n        schedule.Print();\n        new Schedule();\n    }\n}\n";

#[test]
fn records_a_call_through_a_global_alias_under_the_file_of_the_alias() {
    let usings_file = (
        "src/Work/GlobalUsings.cs",
        "global using Schedule = Acme.Visits.VisitSchedule;\n",
    );
    let read_result = read_files("quality", &[SCHEDULE_FILE, usings_file, (SERVICE_PATH, SERVICE_TEXT)]);
    assert_eq!(
        list_calls(&read_result, SERVICE_PATH),
        [
            "Create src/Work/GlobalUsings.cs:7",
            "Print src/Visits/VisitSchedule.cs:8",
            "VisitSchedule src/Work/GlobalUsings.cs:9",
        ]
    );
    assert_eq!(
        list_references(&read_result, SERVICE_PATH),
        [SCHEDULE_FILE.0, usings_file.0]
    );
    assert_eq!(list_references(&read_result, usings_file.0), [SCHEDULE_FILE.0]);
}

#[test]
fn reads_an_alias_of_one_file_as_the_type_itself() {
    let service_text = format!("using Schedule = Acme.Visits.VisitSchedule;\n\n{SERVICE_TEXT}");
    let read_result = read_files("quality", &[SCHEDULE_FILE, (SERVICE_PATH, &service_text)]);
    assert_eq!(
        list_calls(&read_result, SERVICE_PATH),
        [
            "Create src/Visits/VisitSchedule.cs:9",
            "Print src/Visits/VisitSchedule.cs:10",
            "VisitSchedule src/Visits/VisitSchedule.cs:11",
        ]
    );
    assert_eq!(list_references(&read_result, SERVICE_PATH), [SCHEDULE_FILE.0]);
}

#[test]
fn goes_on_from_the_alias_of_a_namespace() {
    let service_text = "using Visits = Acme.Visits;\n\nnamespace Clinic;\n\npublic class VisitService\n{\n    \
                        public void Run(Visits.VisitSchedule first, Visits::VisitSchedule second)\n    {\n        \
                        first.Print();\n        second.Print();\n        Visits.VisitSchedule.Create();\n    }\n}\n";
    let read_result = read_files("quality", &[SCHEDULE_FILE, (SERVICE_PATH, service_text)]);
    assert_eq!(
        list_calls(&read_result, SERVICE_PATH),
        [
            "Print src/Visits/VisitSchedule.cs:9",
            "Print src/Visits/VisitSchedule.cs:10",
            "Create src/Visits/VisitSchedule.cs:11",
        ]
    );
}

#[test]
fn keeps_the_type_argument_of_an_aliased_list() {
    let service_text = "using Schedules = System.Collections.Generic.List<Acme.Visits.VisitSchedule>;\n\nnamespace Clinic;\n\n\
                        public class VisitService\n{\n    public void Run(Schedules schedules)\n    {\n        \
                        foreach (var schedule in schedules)\n        {\n            schedule.Print();\n        }\n    }\n}\n";
    let read_result = read_files("quality", &[SCHEDULE_FILE, (SERVICE_PATH, service_text)]);
    assert_eq!(
        list_calls(&read_result, SERVICE_PATH),
        ["Print src/Visits/VisitSchedule.cs:11"]
    );
}

#[test]
fn takes_an_alias_in_a_namespace_before_the_types_around_it() {
    // the namespace `Acme.Work` around the code has another class `Schedule`
    let other_file = (
        "src/Work/Schedule.cs",
        "namespace Acme.Work;\n\npublic class Schedule\n{\n    public void Print() { }\n}\n",
    );
    let service_text = "namespace Acme.Work.Visits\n{\n    using Acme.Work;\n    using Schedule = \
                        Acme.Visits.VisitSchedule;\n\n    public class VisitService\n    {\n        public void \
                        Run(Schedule schedule) => schedule.Print();\n    }\n}\n";
    let read_result = read_files("quality", &[SCHEDULE_FILE, other_file, (SERVICE_PATH, service_text)]);
    assert_eq!(
        list_calls(&read_result, SERVICE_PATH),
        ["Print src/Visits/VisitSchedule.cs:8"]
    );
    assert_eq!(list_references(&read_result, SERVICE_PATH), [SCHEDULE_FILE.0]);
}
