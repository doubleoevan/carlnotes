//! Checks what a Security read of C# knows about a value after a call that gets it: a list, a text builder, a buffer,
//! an object and a name after `out` or `ref`.

use crate::marked_checks::assert_marked;

/// Reads the members of a controller and compares the checks of each line with its comment.
fn assert_members(members_text: &str) {
    let source_text = format!(
        r#"
using System.Diagnostics;
using System.Net.Sockets;
using System.Text;
using Dapper;
using Microsoft.AspNetCore.Html;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Data.SqlClient;
using Newtonsoft.Json;

public class User {{ public int Id {{ get; set; }} public string Name {{ get; set; }} }}

public class UserForm {{ public string Name {{ get; set; }} }}

public class Filter<TKey> {{ public TKey Key {{ get; set; }} public string Name {{ get; set; }} }}

[ApiController]
public class UsersController(SqlConnection connection, IMapper mapper) : ControllerBase
{{
{members_text}
}}
"#
    );
    assert_marked("security", "src/Users.cs", &[("src/Users.cs", source_text.as_str())]);
}

#[test]
fn finds_a_text_that_a_method_adds_to_a_list_or_to_a_text() {
    assert_members(
        r#"
    private static void AddFilter(StringBuilder sql, string name) => sql.Append(" and Name = '").Append(name).Append("'");

    private static void AddFilters(List<string> filters, string name) => filters.Add("Name = '" + name + "'");

    private static void AddNumbers(List<int> numbers, string name) => numbers.Add(int.Parse(name));

    public void Find(string name)
    {
        var sql = new StringBuilder("select Name from Users where 1 = 1");
        AddFilter(sql, name);
        connection.Query(sql.ToString()); // rawQuery(request)
        var filters = new List<string>();
        AddFilters(filters, name);
        connection.Query("select Name from Users where " + string.Join(" and ", filters)); // rawQuery(request)
        var openFilters = new List<string> { "Open = 1" };
        AddFilters(openFilters, "a");
        connection.Query("select Name from Users where " + string.Join(" and ", openFilters));
        var numbers = new List<int>();
        AddNumbers(numbers, name);
        connection.Query("select Name from Users where Id in (" + string.Join(",", numbers) + ")");
    }
"#,
    );
}

#[test]
fn finds_a_text_that_a_call_writes_into_an_object() {
    assert_members(
        r#"
    public async Task Save(UserForm form, string json)
    {
        var mapped = new User();
        mapper.Map(form, mapped);
        connection.Execute($"insert into Users values ('{mapped.Name}')"); // rawQuery(request)
        var parsed = new User();
        JsonConvert.PopulateObject(json, parsed);
        connection.Execute($"insert into Users values ('{parsed.Name}')"); // rawQuery(request)
        var updated = new User();
        await TryUpdateModelAsync(updated);
        connection.Execute($"insert into Users values ('{updated.Name}')"); // rawQuery(request)
        connection.Execute($"insert into Users values ({updated.Id})");
        var known = new User { Name = "a" };
        known.Refresh();
        connection.Execute($"insert into Users values ('{known.Name}')");
    }
"#,
    );
}

#[test]
fn finds_a_text_that_a_call_reads_into_a_buffer() {
    assert_members(
        r#"
    [HttpPost]
    public async Task ReadBody()
    {
        var buffer = new byte[4096];
        var count = await Request.Body.ReadAsync(buffer, 0, buffer.Length);
        connection.Execute($"insert into Logs values ('{Encoding.UTF8.GetString(buffer, 0, count)}')"); // rawQuery(request)
        using var memory = new MemoryStream();
        await Request.Body.CopyToAsync(memory);
        connection.Execute($"insert into Logs values ('{Encoding.UTF8.GetString(memory.ToArray())}')"); // rawQuery(request)
    }

    private void Serve(Socket socket)
    {
        var buffer = new byte[1024];
        var count = socket.Receive(buffer);
        Process.Start("cmd.exe", "/c " + Encoding.ASCII.GetString(buffer, 0, count)); // shellCommand
        var empty = new byte[1024];
        Process.Start("cmd.exe", "/c " + Encoding.ASCII.GetString(empty));
    }
"#,
    );
}

#[test]
fn leaves_a_map_that_a_call_only_reads() {
    assert_members(
        r#"
    public void Show(string name)
    {
        var labels = new Dictionary<string, string> { ["open"] = "Open" };
        labels.ContainsKey(name);
        labels.TryGetValue(name, out var label);
        ViewData["a"] = new HtmlString(labels["open"]);
        ViewData["b"] = new HtmlString(label);
        var names = new Dictionary<string, string>();
        names.TryAdd("closed", name);
        ViewData["c"] = new HtmlString(names["closed"]); // rawHtml(request)
    }
"#,
    );
}

#[test]
fn gives_a_name_what_a_call_writes_into_it() {
    assert_members(
        r#"
    private static bool TryResolve(string name, out string path) { path = Path.Combine("/srv", name); return true; }

    private static void AddFilter(ref string sql, string name) => sql += " and Name = '" + name + "'";

    public void Show(string name)
    {
        string path = "";
        if (TryResolve(name, out path)) System.IO.File.Delete(path); // fileSystemPath
        var sql = "select Name from Users where 1 = 1";
        connection.Query(sql);
        AddFilter(ref sql, name);
        connection.Query(sql); // rawQuery
        var number = 0;
        if (int.TryParse(name, out number)) connection.Query("select Name from Users where Id = " + number);
        if (Enum.TryParse<DayOfWeek>(name, true, out var day)) connection.Query($"select Name from Users where Day = '{day}'");
        if (Guid.TryParse(name, out var key)) connection.Query($"select Name from Users where Id = '{key}'");
        if (Uri.TryCreate(name, UriKind.Absolute, out var address)) connection.Query($"select Name from Users where Site = '{address}'"); // rawQuery(request)
        var labels = new Dictionary<string, string> { ["open"] = "Open" };
        string label = null;
        if (labels.TryGetValue(name, out label)) new HtmlString(label);
    }
"#,
    );
}

#[test]
fn finds_a_text_in_a_chain_that_ends_with_a_query() {
    assert_members(
        r#"
    public void Save(string name, int id)
    {
        var sql = new StringBuilder();
        sql.Append("insert into Users (Name) values ('").Append(name).Append("');").Append("SELECT SCOPE_IDENTITY()");
        connection.Query(sql.ToString()); // rawQuery(request)
        connection.Execute(new StringBuilder($"delete from Users where Name = '{name}';").Append("delete from Orders").ToString()); // rawQuery(request)
        connection.Execute(new StringBuilder($"delete from Users where Id = {id};").Append("delete from Orders").ToString());
        connection.Execute(name.Insert(0, "select * from Users where ")); // rawQuery(request)
        connection.Execute($"select * from ({name}) x".Replace("x", "select 1")); // rawQuery(request)
    }
"#,
    );
}

#[test]
fn finds_a_text_that_a_query_in_the_code_selects() {
    assert_members(
        r#"
    public void Find(string name, List<int> ids, List<User> users)
    {
        var filters = from id in ids select $"Name = '{name}' and Id = {id}";
        connection.Query("select Name from Users where " + string.Join(" or ", filters)); // rawQuery(request)
        var names = from user in users where user.Id > 1 select user.Name;
        connection.Query("select Name from Users where Name in ('" + string.Join("','", names) + "')"); // rawQuery(request)
        var numbers = from id in ids where id > 1 select $"Id = {id}";
        connection.Query("select Name from Users where " + string.Join(" or ", numbers));
    }
"#,
    );
}

#[test]
fn takes_letters_and_a_type_with_a_safe_argument_for_a_text() {
    assert_members(
        r#"
    public void Find(string name, [FromQuery] Filter<int> filter)
    {
        var letters = name.ToCharArray();
        Array.Reverse(letters);
        connection.Query($"select Id from Users where Name = '{new string(letters)}'"); // rawQuery(request)
        var others = new string(name.Where(letter => letter != ' ').ToArray());
        connection.Query($"select Id from Users where Name = '{others}'"); // rawQuery(request)
        connection.Query($"select Id from Users where Name = '{filter.Name}'"); // rawQuery(request)
        connection.Query($"select Id from Users where Key = {filter.Key}");
    }
"#,
    );
}
