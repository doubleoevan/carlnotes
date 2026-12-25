//! Reads every operation of the C# Security checks, once with a value that counts and once with a value that does not.

use source_reader::csharp_syntax::namespace_members::ExtensionOperations;
use source_reader::csharp_syntax::security_rule::{CheckedArgumentRule, UnsafeValue};

use crate::listed_methods::{assert_lines, assert_lines_with, list_operation_methods, load_security_rule, to_method};

/// Marks a web address that can change.
const ADDRESS_MARK: &str = " // requestUrl";

/// Writes each extension method on each type that it extends with one value.
fn list_extension_methods(
    listed_extensions: &[ExtensionOperations],
    arguments_text: &str,
    mark_text: &str,
) -> Vec<String> {
    let mut method_lines = Vec::new();
    for extension_operations in listed_extensions {
        for type_name in &extension_operations.types {
            // write a method for each name on the type
            for operation_name in &extension_operations.operations {
                let statement_text = format!("receiver.{operation_name}({arguments_text})");
                method_lines.push(to_method(type_name, &statement_text, mark_text));
            }
        }
    }
    method_lines
}

/// Returns a value that counts for a check, and one that does not if there is one.
fn to_checked_values(checked_argument: &CheckedArgumentRule) -> (&'static str, Option<&'static str>) {
    match checked_argument.unsafe_value {
        UnsafeValue::Changing | UnsafeValue::Command | UnsafeValue::Path => ("given", Some("\"fixed\"")),
        UnsafeValue::Host => ("given", Some("\"https://example.com/\" + given")),
        UnsafeValue::Request => ("request.Query[\"name\"]", Some("given")),
        UnsafeValue::Any if checked_argument.safe_value_names.is_empty() => ("given", None),
        UnsafeValue::Any => ("TypeNameHandling.All", Some("TypeNameHandling.None")),
    }
}

/// Writes every operation of a check with one value at each index that the check reads. The code names a type for the
/// content of an operation that counts only for HTML.
fn list_checked_methods(
    checked_argument: &CheckedArgumentRule,
    value_text: &str,
    content_type: &str,
    mark_text: &str,
) -> Vec<String> {
    let mut method_lines = Vec::new();

    // name the content's type only for an operation that counts for HTML alone
    let has_type_members = !checked_argument.type_members.is_empty();
    let type_text = if has_type_members {
        format!(", \"{content_type}\"")
    } else {
        String::new()
    };

    // put the value at each index that the check reads
    for argument_index in &checked_argument.argument_indexes {
        let arguments_text = format!("{}{value_text}{type_text}", "\"fixed\", ".repeat(*argument_index));
        method_lines.extend(list_operation_methods(
            &checked_argument.operations,
            &arguments_text,
            mark_text,
        ));
        method_lines.extend(list_extension_methods(
            &checked_argument.extensions,
            &arguments_text,
            mark_text,
        ));
    }

    // write the members whose new value counts
    for type_operations in &checked_argument.written_members {
        for member_name in &type_operations.operations {
            // write the new value of the member
            let mut statement_text = format!("receiver.{member_name} = {value_text}");

            // name the content's type in the members that hold it
            for type_member in &checked_argument.type_members {
                statement_text.push_str(&format!("; receiver.{type_member} = \"{content_type}\""));
            }
            method_lines.push(to_method(&type_operations.type_name, &statement_text, mark_text));
        }
    }
    method_lines
}

#[test]
fn finds_every_listed_operation_only_with_a_value_that_counts() {
    for security_check in &load_security_rule().checks {
        for checked_argument in &security_check.checked_arguments {
            // write the check's name, with a sign for a value that has to come from a visitor
            let (unsafe_text, safe_text) = to_checked_values(checked_argument);
            let request_text = if checked_argument.unsafe_value == UnsafeValue::Request {
                "(request)"
            } else {
                ""
            };
            let mark_text = format!(" // {}{request_text}", security_check.check_name);

            // expect a candidate for the value that counts and none for the other value
            let mut method_lines = list_checked_methods(checked_argument, unsafe_text, "text/html", &mark_text);
            if let Some(safe_text) = safe_text {
                method_lines.extend(list_checked_methods(checked_argument, safe_text, "text/html", ""));
            }

            // expect no candidate for content that is no HTML
            if !checked_argument.type_members.is_empty() {
                method_lines.extend(list_checked_methods(checked_argument, unsafe_text, "text/plain", ""));
            }

            // expect no candidate if an operation with one argument gets two
            if checked_argument.has_one_argument {
                let more_text = format!("{unsafe_text}, \"text/plain\"");
                method_lines.extend(list_checked_methods(checked_argument, &more_text, "", ""));
            }

            // check the methods of the operation if it has any
            if !method_lines.is_empty() {
                assert_lines(&method_lines);
            }
        }
    }
}

#[test]
fn checks_the_address_that_a_listed_call_is_on() {
    // list the operations that check the address before their own name
    let security_rule = load_security_rule();
    let checked_arguments = security_rule
        .checks
        .iter()
        .flat_map(|security_check| &security_check.checked_arguments);

    // call each operation on an address that can change
    let mut method_lines = Vec::new();
    for extension_operations in checked_arguments
        .filter(|checked_argument| checked_argument.should_check_receiver)
        .flat_map(|checked_argument| &checked_argument.extensions)
    {
        for operation_name in &extension_operations.operations {
            // the value before the call can be of each type that holds an address
            for type_name in &extension_operations.types {
                let statement_text = format!("receiver.{operation_name}()");
                method_lines.push(to_method(type_name, &statement_text, ADDRESS_MARK));
            }

            // the path of an address says nothing, and a package of another kind can have a method of the same name
            for statement_text in [
                format!("(\"https://example.com/\" + given).{operation_name}()"),
                format!("receiver.{operation_name}(given)"),
                format!("Acme.Caches.Open().{operation_name}(given)"),
            ] {
                method_lines.push(to_method("Acme.Cache", &statement_text, ""));
            }
        }
    }

    // a call that returns an address keeps the host
    for operation_name in &security_rule.passed_values.address_operations {
        for (address_text, mark_text) in [("given", ADDRESS_MARK), ("\"https://example.com\"", "")] {
            let statement_text = format!("{address_text}.{operation_name}(given).GetStringAsync()");
            method_lines.push(to_method("string", &statement_text, mark_text));
        }
    }

    // call a method of the app that returns an address
    for type_name in &security_rule.passed_values.address_types {
        for (address_text, mark_text) in [("given", ADDRESS_MARK), ("\"https://example.com\"", "")] {
            let type_text = format!("static {type_name} Sign(this string address, string key) => null;");
            let statement_text = format!("{address_text}.Sign(given).GetStringAsync()");
            method_lines.push(format!(
                "{type_text} {}",
                to_method("string", &statement_text, mark_text)
            ));
        }
    }
    assert_lines_with("using Flurl.Http;\n", &method_lines);
}
