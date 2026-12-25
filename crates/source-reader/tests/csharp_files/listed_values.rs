//! Reads every type, member and call that the C# Security rules list for the values of a check.

use crate::listed_methods::{QUERY_MARK, assert_lines, load_security_rule, to_method, to_query, to_type_text};
use crate::marked_checks::assert_marked;

/// Marks a path that can change.
const PATH_MARK: &str = " // fileSystemPath";

#[test]
fn takes_no_number_date_or_setting_as_free_text() {
    let known_values = load_security_rule().known_values;
    let mut method_lines = Vec::new();

    // put a value of each safe type into a query, alone and in a list
    let written_types = ["Direction", "Int32", "System.DateTime", "System.Guid", "System.Int64"];
    let written_types = written_types.map(str::to_owned);
    for type_name in known_values.safe_types.iter().chain(&written_types) {
        method_lines.push(to_method(type_name, &to_query("receiver"), ""));

        // letters and bytes make a text together
        let is_text_element = known_values.text_element_types.contains(type_name);
        let list_mark = if is_text_element {
            QUERY_MARK
        } else {
            ""
        };
        let list_type = format!("System.Collections.Generic.List<{type_name}>");
        method_lines.push(to_method(
            &list_type,
            &to_query("string.Join(\",\", receiver)"),
            list_mark,
        ));
    }

    // put a member of each type that holds settings into a query
    for type_name in &known_values.trusted_types {
        method_lines.push(to_method(type_name, &to_query("receiver.Name"), ""));
    }

    // a field of a type with one of the words holds settings. an argument or any other type does not
    let field_words = known_values
        .trusted_type_words
        .iter()
        .map(|type_word| (type_word.as_str(), ""));
    for (type_word, field_mark) in field_words.chain([("Box", QUERY_MARK)]) {
        let type_name = format!("Acme.Mail{type_word}");
        method_lines.push(to_method(&type_name, &to_query("receiver.Name"), QUERY_MARK));

        // read a field of the class
        let query_text = to_query("_mail.Name");
        method_lines.push(format!(
            "private readonly {type_name} _mail; void Run() {{ {query_text}; }}{field_mark}"
        ));
    }
    assert_lines(&method_lines);
}

#[test]
fn takes_no_count_key_or_type_as_free_text() {
    let known_values = load_security_rule().known_values;
    let mut method_lines = Vec::new();
    for member_name in known_values.safe_members.iter().chain(&known_values.key_members) {
        method_lines.push(to_method(
            "Acme.Mail",
            &to_query(&format!("receiver.{member_name}")),
            "",
        ));
    }
    for operation_name in &known_values.safe_calls {
        method_lines.push(to_method(
            "Acme.Mail",
            &to_query(&format!("receiver.{operation_name}()")),
            "",
        ));
    }

    // put the result of each safe call into a query
    for type_operations in &known_values.safe_operations {
        for operation_name in &type_operations.operations {
            let value_text = format!("receiver.{operation_name}(given)");
            method_lines.push(to_method(&type_operations.type_name, &to_query(&value_text), ""));
        }
    }
    assert_lines(&method_lines);
}

#[test]
fn passes_a_value_through_every_listed_call_and_type() {
    let passed_values = load_security_rule().passed_values;
    let mut method_lines = Vec::new();

    // give each type a value that can change and a fixed one
    for (value_text, mark_text) in [("given", QUERY_MARK), ("\"fixed\"", "")] {
        for type_name in &passed_values.passing_types {
            let passed_text = format!("new {}({value_text}).Name", to_type_text(type_name));

            // find the types that open the path they get
            let is_path_type = ["DirectoryInfo", "FileInfo", "StreamReader"]
                .iter()
                .any(|name_ending| type_name.ends_with(name_ending));

            // expect a candidate for the path of such a type too
            let mark_text = if is_path_type && value_text == "given" {
                format!("{PATH_MARK} rawQuery")
            } else {
                mark_text.to_owned()
            };
            method_lines.push(to_method(type_name, &to_query(&passed_text), &mark_text));
        }

        // fill a list and a text
        for operation_name in &passed_values.fill_operations {
            let statement_text = format!(
                "var parts = new List<string>(); parts.{operation_name}({value_text}); {}",
                to_query("string.Join(\",\", parts)")
            );
            method_lines.push(to_method("string", &statement_text, mark_text));
        }
        for operation_name in &passed_values.text_operations {
            let passed_text = format!("{value_text}.{operation_name}()");
            method_lines.push(to_method("string", &to_query(&passed_text), mark_text));
        }

        // join texts and paths
        let joining_operations = passed_values.joining_operations.iter();
        for type_operations in joining_operations.chain(&passed_values.path_operations) {
            for operation_name in &type_operations.operations {
                let passed_text = format!("{}.{operation_name}({value_text})", type_operations.type_name);
                method_lines.push(to_method("string", &to_query(&passed_text), mark_text));
            }
        }

        // join the value behind a separator
        for type_operations in &passed_values.separator_operations {
            for operation_name in &type_operations.operations {
                let passed_text = format!("{}.{operation_name}(\",\", {value_text})", type_operations.type_name);
                method_lines.push(to_method("string", &to_query(&passed_text), mark_text));
            }
        }
    }

    // read every method in one file
    assert_lines(&method_lines);
}

#[test]
fn finds_a_text_from_the_rows_of_every_loaded_type() {
    let to_line = |type_name: &str, mark_text: &str| {
        let load_text = format!(
            "static {} Load() => throw new NotSupportedException();",
            to_type_text(type_name)
        );
        format!("{load_text} void Run() {{ new HtmlString(Load().First().Name); }}{mark_text}")
    };

    // write a method for each type that loads rows. a plain list loads none
    let loaded_types = load_security_rule().loaded_data.types;
    let mut method_lines: Vec<String> = loaded_types
        .iter()
        .map(|type_name| to_line(type_name, " // rawHtml"))
        .collect();
    method_lines.push(to_line("List`1", ""));
    assert_lines(&method_lines);
}

#[test]
fn passes_what_a_lambda_or_a_fixed_list_gives() {
    let passed_values = load_security_rule().passed_values;
    let mut method_lines = Vec::new();

    // change each part of a list with a lambda. a lambda can return a fixed text
    for operation_name in &passed_values.map_operations {
        for (lambda_text, mark_text) in [("name => name", QUERY_MARK), ("name => \"@p\"", "")] {
            let value_text = format!("string.Join(\",\", receiver.{operation_name}({lambda_text}))");
            method_lines.push(to_method("List<string>", &to_query(&value_text), mark_text));
        }
    }

    // the key only picks one of the fixed names. the last value is returned if no name fits
    let list_text = "var names = new Dictionary<string, string> { [\"name\"] = \"title\" }; ";

    // look a name up with a key that can change and with a last value that can change
    for operation_name in &passed_values.lookup_operations {
        for (arguments_text, mark_text) in [("given, \"id\"", ""), ("\"name\", given", QUERY_MARK)] {
            let query_text = to_query(&format!("names.{operation_name}({arguments_text})"));
            method_lines.push(to_method("string", &format!("{list_text}{query_text}"), mark_text));
        }
    }
    assert_lines(&method_lines);
}

#[test]
fn trusts_the_safe_types_and_results_of_each_check() {
    for security_check in &load_security_rule().checks {
        // write the check's first operation around each value
        let first_argument = security_check.checked_arguments.first().unwrap();
        let first_operation = first_argument.operations.first().unwrap();
        let to_checked = |value_text: &str| match first_operation.operations.first() {
            Some(operation_name) => format!("{}.{operation_name}({value_text})", first_operation.type_name),
            None => format!("new {}({value_text})", first_operation.type_name),
        };
        let mut method_lines = vec![to_method(
            "Acme.Mail",
            &to_checked("receiver.Name"),
            &format!(" // {}", security_check.check_name),
        )];

        // write a value of each safe type
        for type_name in &security_check.safe_types {
            method_lines.push(to_method(type_name, &to_checked("receiver"), ""));
        }
        // the files of a folder have their own test, because the folder has its own line
        let safe_operations = security_check.safe_operations.iter();

        // call each safe operation on a parameter
        for type_operations in
            safe_operations.filter(|type_operations| type_operations.type_name != "System.IO.Directory")
        {
            for operation_name in &type_operations.operations {
                let value_text = format!("receiver.{operation_name}(given)");
                method_lines.push(to_method(&type_operations.type_name, &to_checked(&value_text), ""));
            }
        }

        // call a function of the app with a safe word in its name
        for call_word in &security_check.safe_call_words {
            let value_text = format!("Acme.Texts.{call_word}Text(given)");
            method_lines.push(to_method("string", &to_checked(&value_text), ""));
        }
        assert_lines(&method_lines);
    }
}

#[test]
fn takes_the_names_in_an_archive_and_of_an_upload_as_free_text() {
    // find the check of the paths
    let security_rule = load_security_rule();
    let path_check = security_rule
        .checks
        .iter()
        .find(|security_check| security_check.check_name == "fileSystemPath");
    let path_check = path_check.unwrap();

    // read the name of each entry of an archive
    let mut method_lines = Vec::new();
    for type_operations in &path_check.changing_operations {
        for operation_name in &type_operations.operations {
            let statement_text = format!("File.Delete(\"data/\" + receiver.{operation_name}(\"fixed\").Name)");
            method_lines.push(to_method(&type_operations.type_name, &statement_text, PATH_MARK));
        }
    }

    // the name of an upload keeps its ending
    for type_operations in &path_check.unsafe_members {
        for member_name in &type_operations.operations {
            let statement_text = format!("File.Create(\"data/\" + Path.GetFileName(receiver.{member_name}))");

            // an upload comes straight from a visitor
            let request_mark = format!("{PATH_MARK}(request)");
            method_lines.push(to_method(&type_operations.type_name, &statement_text, &request_mark));
        }
    }
    assert_lines(&method_lines);
}

#[test]
fn lists_the_files_of_a_folder_as_paths_that_are_there() {
    let source_text = r#"
class Cleaner
{
    void Run(string folder)
    {
        foreach (var path in Directory.EnumerateFiles(folder)) // fileSystemPath
        {
            File.Delete(path);
        }
        var folders = Directory.GetDirectories(folder); // fileSystemPath
        Directory.Delete(folders[0]);
    }
}
"#;
    assert_marked("security", "src/Cleaner.cs", &[("src/Cleaner.cs", source_text)]);
}
