//! Reads crafted files whose checks could ask one question again for each line. Each read has to end in the time that a
//! file of its length needs.

use crate::timed_reads::{read_in_time, repeat_text};

/// Writes a class of 64 parts whose seven interfaces have nine parts each. Every part names all seven, so a search
/// through the types above the class takes long.
fn write_wide_class(first_interface: &str, class_body: &str) -> String {
    let interface_names = (0..7)
        .map(|name_index| format!("IPart{name_index}"))
        .collect::<Vec<_>>()
        .join(", ");

    // the first part holds the body
    let class_parts = format!("partial class Step : {interface_names} {{ }}\n").repeat(63);
    let interface_parts = repeat_text(63, |name_index| {
        format!("partial interface IPart{} : {interface_names} {{ }}\n", name_index % 7)
    });
    format!("partial class Step : {first_interface} {{ {class_body} }}\n{class_parts}{interface_parts}")
}

/// Declares 250 namespaces and writes a using of each one.
fn write_namespaces() -> (String, String) {
    let declared_namespaces = repeat_text(250, |name_index| {
        format!("namespace Part{name_index} {{ class Row{name_index} {{ }} }}\n")
    });
    let using_lines = repeat_text(250, |name_index| format!("using Part{name_index};\n"));
    (declared_namespaces, using_lines)
}

#[test]
fn asks_once_whether_a_type_serves_requests() {
    let (declared_namespaces, using_lines) = write_namespaces();

    // a class with very many attributes blocks its thread very many times
    let class_attributes = "[ApiController]\n".repeat(1500);
    let blocking_calls = "load.Wait(); ".repeat(1500);
    let blocking_text = format!(
        "using System.Threading.Tasks;\n{using_lines}{class_attributes}class Visits {{ void Load(Task load) {{ {blocking_calls} }} }}\n"
    );

    // the methods of a class with very many attributes each run a query
    let handler_attributes = "[HttpGet]\n".repeat(1500);
    let query_methods = repeat_text(1500, |name_index| {
        format!("public void Load{name_index}(string name) {{ new SqlCommand(name); }}\n")
    });
    let query_text = format!(
        "using Microsoft.Data.SqlClient;\n{using_lines}{handler_attributes}class Visits {{\n{query_methods}}}\n"
    );

    // read each file for the kind that asks about the class
    for (inspection_kind, source_text) in [("performance", blocking_text), ("security", query_text)] {
        read_in_time(
            inspection_kind,
            &[
                ("src/Visits.cs", &source_text),
                ("src/Namespaces.cs", &declared_namespaces),
            ],
        );
    }
}

#[test]
fn reads_the_parameters_of_a_function_once() {
    // every parameter has a type with very many types above it, and the method creates very many clients
    let wide_class = write_wide_class("IPart0", "");
    let step_parameters = vec!["Step step"; 600].join(", ");
    let created_clients = "new HttpClient(); ".repeat(600);
    let runner_text = format!(
        "using System.Net.Http;\n{wide_class}class Runner {{ void Run({step_parameters}) {{ {created_clients} }} }}\n"
    );
    read_in_time("performance", &[("src/Runner.cs", &runner_text)]);
}

#[test]
fn decides_once_which_lambdas_leave_their_thread_free() {
    // each of the nested lambdas can be work for another thread, so the type of the called value tells
    let wide_class = write_wide_class("IPart0", "");
    let lambda_starts = "step.QueueUserWorkItem(() => { ".repeat(60);
    let lambda_ends = "}); ".repeat(60);

    // every blocking call asks about the lambdas around it
    let blocking_calls = "load.Wait(); ".repeat(2000);
    let runner_text = format!(
        "using System.Threading.Tasks;\n{wide_class}class Runner {{ void Go(Step step, Task load) {{ {lambda_starts}{blocking_calls}{lambda_ends} }} }}\n"
    );
    read_in_time("performance", &[("src/Runner.cs", &runner_text)]);
}

#[test]
fn reads_each_step_of_a_query_once() {
    // a query has 31 steps, and very many calls on it take a lambda
    let step_methods = "public Step Next() { return null; } public void Keep(Func<int, int> keep) { }";
    let query_class = write_wide_class("IQueryable<int>", step_methods);
    let query_steps = ".Next()".repeat(31);
    let query_lambdas = "steps.Keep(row => 0); ".repeat(500);

    // put all of them into one method
    let runner_text = format!(
        "using System.Linq;\n{query_class}class Runner {{ void Go(Step step) {{ var steps = step{query_steps}; {query_lambdas} }} }}\n"
    );
    read_in_time("performance", &[("src/Runner.cs", &runner_text)]);
}

#[test]
fn finds_the_loops_that_wait_for_a_free_place_once() {
    // a function that waits for a free place runs in sixty loops, and another loop starts many tasks
    let nested_loops = "foreach (var name in names) ".repeat(60);
    let limited_calls = "Send(); ".repeat(2000);
    let started_tasks = "Task.Run(send); ".repeat(2000);

    // four files hold the same class
    let sender_text = format!(
        "using System.Threading;\nusing System.Threading.Tasks;\nclass Sender\n{{\n    SemaphoreSlim places;\n    async Task Send() {{ await places.WaitAsync(); }}\n    void Go(List<string> names)\n    {{\n        {nested_loops} {{ {limited_calls} }}\n        foreach (var other in names) {{ {started_tasks} }}\n    }}\n}}\n"
    );
    let source_files = ["src/First.cs", "src/Second.cs", "src/Third.cs", "src/Fourth.cs"]
        .map(|source_path| (source_path, sender_text.as_str()));
    read_in_time("performance", &source_files);
}

#[test]
fn looks_at_the_last_values_of_a_list_for_the_start_of_its_text() {
    // each call puts the list into itself sixteen times
    let list_values = ["names"; 16].join(", ");
    let filling_calls = format!("names.AddRange({list_values}); ").repeat(3000);
    let reader_text = format!("class Visits {{ void Read() {{ var names = new List<string>(); {filling_calls} }} }}\n");
    read_in_time("security", &[("src/Visits.cs", &reader_text)]);
}

#[test]
fn counts_each_look_at_a_value_that_comes_back() {
    // 250 names stand for one list, which holds all of them
    let list_names: Vec<String> = (0..250).map(|name_index| format!("names{name_index}")).collect();
    let named_lists = list_names
        .iter()
        .map(|list_name| format!("List<string> {list_name} = names; "))
        .collect::<String>();

    // add each of them to the list
    let filling_calls = list_names
        .iter()
        .map(|list_name| format!("names.Add({list_name}); "))
        .collect::<String>();

    // very many commands get the list
    let many_commands = "new SqlCommand(names1); ".repeat(3500);
    let reader_text = format!(
        "using Microsoft.Data.SqlClient;\nclass Visits {{ void Read() {{ var names = new List<string>(); {named_lists}{filling_calls}{many_commands} }} }}\n"
    );
    read_in_time("security", &[("src/Visits.cs", &reader_text)]);
}
