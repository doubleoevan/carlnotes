//! Writes a method for each entry of the C# Security rules and compares the checks of its line with a comment.

use source_reader::csharp_syntax::security_rule::CSharpSecurityRule;
use source_reader::linked_checks::TypeOperations;
use source_reader::rules::parse_rule_file;

use crate::marked_checks::assert_marked;

/// Starts each generated file. The extension methods of these packages count only if the file sees their namespaces.
const FILE_START: &str = "using Dapper;
using LinqToDB.Data;
using Microsoft.AspNetCore.Html;
using Microsoft.EntityFrameworkCore;
using RepoDb;
using ServiceStack.OrmLite;
using SixLabors.ImageSharp;
using System.IO.Compression;
using System.Linq.Dynamic.Core;

enum Direction { Up, Down }
";

/// Marks a query that can change.
pub const QUERY_MARK: &str = " // rawQuery";

/// Loads the rules of the Security checks.
pub fn load_security_rule() -> CSharpSecurityRule {
    parse_rule_file("security/csharp/operations.yml").unwrap().unwrap()
}

/// Writes a listed type with a type argument for each of its parameters, as `DbSet<string>` for ``DbSet`1``.
pub fn to_type_text(type_name: &str) -> String {
    match type_name.split_once('`') {
        Some((own_name, parameter_count)) => {
            let type_arguments = vec!["string"; parameter_count.parse().unwrap()].join(", ");
            format!("{own_name}<{type_arguments}>")
        }
        None => type_name.to_owned(),
    }
}

/// Writes a query with one value in it.
pub fn to_query(value_text: &str) -> String {
    format!("new System.Data.SqlClient.SqlCommand(\"select \" + {value_text})")
}

/// Reads each line as a member of its own class and compares its checks with its comment.
pub fn assert_lines(member_lines: &[String]) {
    assert_lines_with(FILE_START, member_lines);
}

/// Reads each line as a member of its own class after the start of a file. Compares its checks with its comment.
pub fn assert_lines_with(file_start: &str, member_lines: &[String]) {
    assert!(!member_lines.is_empty());
    let mut source_text = file_start.to_owned();
    for (line_index, member_line) in member_lines.iter().enumerate() {
        source_text.push_str(&format!("class Listed{line_index} {{ {member_line}\n}}\n"));
    }
    assert_marked("security", "src/Listed.cs", &[("src/Listed.cs", &source_text)]);
}

/// Writes a method that gets a text, a request and a value of a listed type.
pub fn to_method(type_name: &str, statement_text: &str, mark_text: &str) -> String {
    let type_text = to_type_text(type_name);
    let parameters_text = format!("string given, Microsoft.AspNetCore.Http.HttpRequest request, {type_text} receiver");
    format!("void Run({parameters_text}) {{ {statement_text}; }}{mark_text}")
}

/// Writes each operation of a list with one value.
pub fn list_operation_methods(
    listed_operations: &[TypeOperations],
    arguments_text: &str,
    mark_text: &str,
) -> Vec<String> {
    let mut method_lines = Vec::new();
    for type_operations in listed_operations {
        // call each operation of the type
        for operation_name in &type_operations.operations {
            let statement_text = format!("receiver.{operation_name}({arguments_text})");
            method_lines.push(to_method(&type_operations.type_name, &statement_text, mark_text));
        }

        // construct the type if the rule lists its constructor
        if type_operations.is_constructed {
            let type_text = to_type_text(&type_operations.type_name);
            let statement_text = format!("new {type_text}({arguments_text})");
            method_lines.push(to_method(&type_operations.type_name, &statement_text, mark_text));
        }
    }
    method_lines
}
