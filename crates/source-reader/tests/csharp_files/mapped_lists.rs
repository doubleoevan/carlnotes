//! Checks what a list holds after a call that changes each of its elements, such as `names.Select(Encode)`.

use crate::marked_checks::assert_marked;

/// Reads statements that stand in a request handler and compares the checks of each line with its comment.
fn assert_statements(statement_text: &str) {
    let source_text = format!(
        r#"
using System.Diagnostics;
using System.Text.RegularExpressions;
using System.Web;
using Microsoft.AspNetCore.Html;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

public enum Kind {{ First, Second }}
public class Pages(ClinicContext db) : Controller
{{
    private static string Normalize(string name) => name.Trim();
    private static string EscapeArgument(string name) => "'" + name.Replace("'", "") + "'";

    [HttpGet]
    public IActionResult Show(string[] names, string ids, string name)
    {{
{statement_text}
        return View();
    }}
}}
"#
    );
    assert_marked("security", "src/Pages.cs", &[("src/Pages.cs", source_text.as_str())]);
}

#[test]
fn follows_each_element_through_a_function_with_a_name() {
    assert_statements(
        r#"
        Process.Start("tar", string.Join(" ", names.Select(Path.GetFullPath))); // shellCommand(request)
        Process.Start("tar", string.Join(" ", names.Select(Path.GetFileName))); // shellCommand(request)
        Process.Start("tar", string.Join(" ", names.Select(Normalize))); // shellCommand(request)
        Process.Start("tar", string.Join(" ", names.Select(x => x.Trim()))); // shellCommand(request)
        Process.Start("tar", string.Join(" ", Enumerable.Select(names, x => x.Trim()))); // shellCommand(request)
        Process.Start("tar", string.Join(" ", new[] { "a", "b" }.Select(Path.GetFullPath)));
        Process.Start("tar", string.Join(" ", new[] { "a", name }.Select(Path.GetFullPath))); // shellCommand(request)
"#,
    );
}

#[test]
fn takes_an_escape_by_its_name_for_an_escape_of_each_element() {
    assert_statements(
        r#"
        Process.Start("tar", string.Join(" ", names.Select(EscapeArgument)));
        Process.Start("tar", string.Join(" ", names.Select(x => EscapeArgument(x))));
        Process.Start("tar", string.Join(" ", names.Select(Regex.Escape))); // shellCommand(request)
        ViewData["a"] = new HtmlString(string.Join(" ", names.Select(Regex.Escape))); // rawHtml(request)
        ViewData["b"] = new HtmlString(string.Join(" ", names.Select(HttpUtility.HtmlEncode)));
        System.IO.File.Delete(Path.Combine("/srv", string.Join("-", names.Select(Path.GetFileName))));
        System.IO.File.Delete(Path.Combine("/srv", string.Join("-", names.Select(Path.GetFullPath)))); // fileSystemPath(request)
"#,
    );
}

#[test]
fn takes_a_parsed_element_for_no_text() {
    assert_statements(
        r#"
        db.Database.ExecuteSqlRaw("delete from pages where id in (" + string.Join(",", ids.Split(',').Select(int.Parse)) + ")");
        db.Database.ExecuteSqlRaw("delete from pages where id in (" + string.Join(",", ids.Split(',').Select(Guid.Parse)) + ")");
        db.Database.ExecuteSqlRaw("delete from pages where id in (" + string.Join(",", ids.Split(',').Select(x => long.Parse(x))) + ")");
        db.Database.ExecuteSqlRaw("delete from pages where id in (" + string.Join(",", ids.Split(',').Select(x => x)) + ")"); // rawQuery(request)
        db.Database.ExecuteSqlRaw("delete from pages where kind = '" + Enum.Parse<Kind>(name) + "'");
        db.Database.ExecuteSqlRaw("delete from pages where kind = '" + DateTime.Parse(name).ToString("o") + "'");
        db.Database.ExecuteSqlRaw("delete from pages where kind = '" + DateTimeOffset.ParseExact(name, "o", null) + "'");
        db.Database.ExecuteSqlRaw("delete from pages where kind = '" + Convert.ToInt32(name) + "'");
        db.Database.ExecuteSqlRaw("delete from pages where kind = '" + Convert.ToString(name) + "'"); // rawQuery(request)
"#,
    );
}
