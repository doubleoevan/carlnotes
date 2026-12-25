//! Checks that an escape makes nothing safe if other code undoes it, or if it is made for something else.

use crate::marked_checks::assert_security_lines;

#[test]
fn finds_a_value_whose_escape_a_later_call_takes_back() {
    assert_security_lines(
        r#"
using System.Net;
using System.Text;
using System.Text.Json;
using System.Web;
using Microsoft.AspNetCore.Html;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

public class Pages(ClinicContext db) : Controller
{
    [HttpGet]
    public IActionResult Show(string name, List<string> names)
    {
        var escaped = HttpUtility.HtmlEncode(name);
        var decoded = HttpUtility.HtmlDecode(escaped);
        ViewData["a"] = new HtmlString("<p>" + escaped + "</p>");
        ViewData["b"] = new HtmlString("<p>" + decoded + "</p>"); // rawHtml(request)
        ViewData["c"] = new HtmlString(WebUtility.HtmlDecode("<p>" + WebUtility.HtmlEncode(name) + "</p>")); // rawHtml(request)
        ViewData["d"] = new HtmlString(HttpUtility.UrlDecode(HttpUtility.HtmlEncode(name))); // rawHtml(request)
        ViewData["e"] = new HtmlString(HttpUtility.HtmlEncode(HttpUtility.UrlDecode(name)));
        ViewData["f"] = new HtmlString(JsonSerializer.Deserialize<string>(JsonSerializer.Serialize(name))); // rawHtml(request)
        ViewData["g"] = new HtmlString(HttpUtility.HtmlDecode(string.Join("", names.Select(HttpUtility.HtmlEncode)))); // rawHtml(request)
        db.Database.ExecuteSqlRaw("delete from pages where name = '" + Uri.UnescapeDataString(Uri.EscapeDataString(name)) + "'"); // rawQuery(request)
        System.IO.File.Delete("/srv/pages/" + Uri.UnescapeDataString(Path.GetFileName(name))); // fileSystemPath(request)
        System.IO.File.Delete(Path.Combine("/srv/pages", Path.GetFileName(name).UrlDecode())); // fileSystemPath(request)
        System.IO.File.Delete(Path.Combine("/srv/pages", Encoding.UTF8.GetString(Convert.FromBase64String(Path.GetFileName(name))))); // fileSystemPath(request)
        System.IO.File.Delete(Path.Combine("/srv/pages", Path.GetFileName(HttpUtility.UrlDecode(name))));
        return View();
    }
}
"#,
    );
}

#[test]
fn leaves_a_fixed_text_that_the_code_decodes() {
    assert_security_lines(
        r#"
using System.Net;
using System.Web;
using Microsoft.AspNetCore.Html;

public class Pages(IConfiguration configuration)
{
    void Show(string name, int page)
    {
        new HtmlString(HttpUtility.HtmlDecode("&lt;p&gt;"));
        new HtmlString(HttpUtility.HtmlDecode(HttpUtility.HtmlEncode(page)));
        new HtmlString(WebUtility.HtmlDecode(configuration["Pages:Title"]));
        File.Delete("/srv/pages/" + Uri.UnescapeDataString("first%20page.txt"));
        File.Delete("/srv/pages/" + Uri.UnescapeDataString(name.Length + ".txt"));
    }
}
"#,
    );
}

#[test]
fn takes_an_escape_for_something_else_for_none() {
    assert_security_lines(
        r#"
using System.Diagnostics;
using System.Security;
using System.Text.RegularExpressions;
using System.Web;
using Microsoft.AspNetCore.Html;
using Microsoft.EntityFrameworkCore;

public class Pages(ClinicContext db)
{
    void Show(string name)
    {
        db.Database.ExecuteSqlRaw("delete from pages where name = '" + Regex.Escape(name) + "'"); // rawQuery
        db.Database.ExecuteSqlRaw("delete from pages where name = '" + Sql.Escape(name) + "'");
        db.Database.ExecuteSqlRaw("delete from pages where name = '" + SecurityElement.Escape(name) + "'");
        Process.Start("tar", Regex.Escape(name)); // shellCommand
        Process.Start("tar", SecurityElement.Escape(name)); // shellCommand
        Process.Start("tar", Shell.Escape(name));
        new HtmlString("<p>" + Regex.Escape(name) + "</p>"); // rawHtml
        new HtmlString("<p>" + SecurityElement.Escape(name) + "</p>");
        new HtmlString("<p>" + HttpUtility.UrlPathEncode(name) + "</p>"); // rawHtml
        new HtmlString("<p>" + HttpUtility.UrlEncode(name) + "</p>");
    }
}
"#,
    );
}

#[test]
fn finds_json_whose_signs_the_code_leaves_as_they_are() {
    assert_security_lines(
        r#"
using System.Text.Encodings.Web;
using System.Text.Json;
using Microsoft.AspNetCore.Html;

public class Pages
{
    private static readonly JsonSerializerOptions Relaxed = new() { Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping };
    private static readonly JsonSerializerOptions Indented = new() { WriteIndented = true };

    void Show(string name)
    {
        new HtmlString(JsonSerializer.Serialize(name));
        new HtmlString(JsonSerializer.Serialize(name, Indented));
        new HtmlString(JsonSerializer.Serialize(name, Relaxed)); // rawHtml
        var options = new JsonSerializerOptions { Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping };
        new HtmlString(JsonSerializer.Serialize(name, options)); // rawHtml
        new HtmlString(JsonSerializer.Serialize("fixed", options));
        new HtmlString(JavaScriptEncoder.UnsafeRelaxedJsonEscaping.Encode(name)); // rawHtml
        new HtmlString(JavaScriptEncoder.Default.Encode(name));
    }
}
"#,
    );
}
