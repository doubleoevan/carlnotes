//! Checks which texts of a query a Security read of C# finds.

use crate::marked_checks::{assert_marked, assert_security_lines};

/// Declares the context and the tables that the queries read.
const STORE_TEXT: &str = r#"
using Microsoft.EntityFrameworkCore;

namespace Clinic;

public class Visit { public int Id { get; set; } public string Name { get; set; } }

public class StoreContext : DbContext { public DbSet<Visit> Visits => Set<Visit>(); }

public static class Names { public const string Columns = "id, name"; public static readonly string Order = "id"; }

public enum Direction { Asc, Desc }
"#;

/// Reads the members of a class that holds a context and a connection. Compares the checks of each line with its
/// comment.
fn assert_queries(members_text: &str) {
    let source_text = format!(
        "using Dapper;\nusing Microsoft.Data.SqlClient;\nusing Microsoft.EntityFrameworkCore;\n\nnamespace Clinic;\n\npublic class Visits(StoreContext context, SqlConnection connection)\n{{\n{members_text}\n}}\n"
    );
    let source_files = [("src/Store.cs", STORE_TEXT), ("src/Visits.cs", &source_text)];
    assert_marked("security", "src/Visits.cs", &source_files);
}

#[test]
fn finds_a_query_with_a_value_in_its_text() {
    assert_queries(
        r##"
    void Join(string name)
    {
        context.Visits.FromSqlRaw("select * from visits where name = '" + name + "'"); // rawQuery
        context.Visits.FromSqlRaw($"select * from visits where name = '{name}'"); // rawQuery
        var lines = @$"select * from visits
            where name = '{name}'";
        context.Visits.FromSqlRaw(lines); // rawQuery
        connection.Query<Visit>(string.Format("select * from visits where name = '{0}'", name)); // rawQuery
        connection.Execute(string.Concat("delete from visits where name = '", name, "'")); // rawQuery
        new SqlCommand($"""select * from visits where name = '{name}'""", connection); // rawQuery
        new SqlDataAdapter("select * from visits where name = '" + name + "'", connection); // rawQuery
    }

    void Hold(string name)
    {
        var sql = "select * from visits where name = '" + name + "'";
        connection.Query<Visit>(sql); // rawQuery
        var command = connection.CreateCommand();
        command.CommandText = sql; // rawQuery
        command.CommandText = "select 1";
        var other = new SqlCommand { CommandText = $"select {name}" }; // rawQuery
    }
"##,
    );
}

#[test]
fn finds_a_text_that_another_class_can_replace() {
    assert_queries(
        r#"
    protected virtual string GetFilter(string name) => "";
    protected string GetFixedFilter(string name) => "";

    void Find(string name)
    {
        connection.Query("select * from visits where 1 = 1" + GetFilter(name)); // rawQuery
        connection.Query("select * from visits where 1 = 1" + GetFixedFilter(name));
    }
"#,
    );
}

#[test]
fn finds_a_text_or_a_list_that_the_code_fills() {
    assert_queries(
        r#"
    private readonly List<string> _filters = ["1 = 1"];
    private readonly string[] _parts = ["1 = 1", "2 = 2"];
    private string _order = "id";

    void Fill(string name, string order)
    {
        var added = "select * from visits";
        added += " where name = '" + name + "'";
        connection.Query(added); // rawQuery

        var built = new StringBuilder("select * from visits");
        built.Append(" where name = '").Append(name).Append("'");
        connection.Query(built.ToString()); // rawQuery

        var filters = new List<string> { "1 = 1" };
        filters.Add($"name = '{name}'");
        connection.Query("select * from visits where " + string.Join(" and ", filters)); // rawQuery

        _filters.Add($"name = '{name}'");
        connection.Query("select * from visits where " + string.Join(" and ", _filters)); // rawQuery
        _parts[1] = $"name = '{name}'";
        connection.Query("select * from visits where " + string.Join(" and ", _parts)); // rawQuery
        _order = order;
        connection.Query("select * from visits order by " + _order); // rawQuery
    }

    void FillWithFixedTexts(int page)
    {
        var built = new StringBuilder("select * from visits");
        built.Append(" where name is not null").Append(" offset ").Append(page);
        connection.Query(built.ToString());
        var filters = new List<string> { "1 = 1" };
        filters.Add("name is not null");
        connection.Query("select * from visits where " + string.Join(" and ", filters));
    }
"#,
    );
}

#[test]
fn finds_a_text_in_a_list_inside_another_list() {
    assert_queries(
        r#"
    private readonly Dictionary<string, List<string>> _filters = new();
    private readonly Dictionary<string, List<string>> _fixedFilters = new();
    private readonly string[][] _rows = [["1 = 1"], ["2 = 2"]];

    void Fill(string name)
    {
        _filters.Add("name", new());
        _filters["name"].Add($"name = '{name}'");
        _fixedFilters["name"] = ["1 = 1"];
        _fixedFilters["name"].Insert(0, "name is not null");
        _rows[0][0] = $"name = '{name}'";
    }

    void Read(string key)
    {
        connection.Query("select * from visits where " + string.Join(" and ", _filters["name"])); // rawQuery
        connection.Query("select * from visits where " + string.Join(" and ", _filters.Values.SelectMany(list => list))); // rawQuery
        if (_filters.TryGetValue(key, out var texts)) connection.Query("select * from visits where " + texts[0]); // rawQuery
        connection.Query("select * from visits where " + _rows[1][0]); // rawQuery
        connection.Query("select * from visits where " + string.Join(" and ", _fixedFilters["name"]));
    }
"#,
    );
}

#[test]
fn keeps_the_value_before_a_branch() {
    assert_queries(
        r#"
    void Pick(string sort, string direction, bool isOld)
    {
        if (sort == null) sort = "id";
        connection.Query("select * from visits order by " + sort); // rawQuery
        direction ??= "asc";
        connection.Query("select * from visits order by id " + direction); // rawQuery

        var column = "id";
        if (isOld) column = sort;
        connection.Query("select * from visits order by " + column); // rawQuery
        var chosen = isOld ? sort : "id";
        connection.Query("select * from visits order by " + chosen); // rawQuery
    }

    void PickFixed(string sort, bool isOld, int page)
    {
        var column = sort switch { "name" => "name", _ => "id" };
        var direction = isOld ? "desc" : "asc";
        connection.Query($"select * from visits order by {column} {direction}");
        var size = 10;
        if (page > 5) size++;
        connection.Query($"select top {size} * from visits");
    }
"#,
    );
}

#[test]
fn leaves_a_query_with_fixed_and_numeric_values() {
    assert_queries(
        r#"
    private const string Table = "visits";
    private static readonly string[] Columns = ["id", "name"];
    private static readonly Dictionary<string, string> Sorts = new() { ["name"] = "name", ["day"] = "created_at" };

    void Read(int id, Guid key, DateTime day, Direction direction, List<int> ids, string sort)
    {
        connection.Query("select " + Names.Columns + " from " + Table);
        connection.Query($"select {string.Join(", ", Columns)} from visits order by {Names.Order}");
        connection.Query($"select * from {nameof(Visit)} where id = {id} or key = '{key}' or day > '{day:O}'");
        connection.Query($"select * from visits where id in ({string.Join(",", ids)}) order by id {direction}");
        connection.Query($"select * from visits order by {Sorts[sort]}");
        connection.Query($"select * from visits order by {Sorts.GetValueOrDefault(sort, "id")}");
        connection.Query("select * from visits order by " + (Sorts.TryGetValue(sort, out var column) ? column : "id"));
    }

    void ReadWithParameters(string name, List<string> names)
    {
        connection.Query<Visit>("select * from visits where name = @name", new { name });
        context.Visits.FromSqlRaw("select * from visits where name = {0}", name);
        var command = new SqlCommand("select * from visits where name = @name", connection);
        command.Parameters.AddWithValue("@name", name);
        var places = string.Join(",", names.Select((_, place) => "@name" + place));
        connection.Query($"select * from visits where name in ({places})");
    }
"#,
    );
}

#[test]
fn leaves_the_calls_that_make_a_parameter_of_each_value() {
    assert_queries(
        r#"
    async Task Run(string name)
    {
        context.Visits.FromSql($"select * from visits where name = {name}");
        context.Visits.FromSqlInterpolated($"select * from visits where name = {name}");
        await context.Database.ExecuteSqlAsync($"delete from visits where name = {name}");
        await context.Database.ExecuteSqlInterpolatedAsync($"delete from visits where name = {name}");
        context.Database.SqlQuery<int>($"select count(*) from visits where name = {name}");
        context.Database.SqlQueryRaw<int>($"select count(*) from visits where name = '{name}'"); // rawQuery
        await context.Database.ExecuteSqlRawAsync($"delete from visits where name = '{name}'"); // rawQuery
    }
"#,
    );

    // the older Entity Framework puts the values into the text
    let source_text = r#"
using System.Data.Entity;

class ClinicContext : DbContext { public DbSet<string> Visits { get; set; } }

class Visits(ClinicContext context)
{
    void Run(string name)
    {
        context.Database.SqlQuery<int>($"select count(*) from visits where name = '{name}'"); // rawQuery
        context.Database.ExecuteSqlCommand($"delete from visits where name = '{name}'"); // rawQuery
        context.Visits.SqlQuery("select * from visits where name = @p0", name);
    }
}
"#;
    assert_marked("security", "src/Visits.cs", &[("src/Visits.cs", source_text)]);
}

#[test]
fn takes_the_name_of_a_table_for_a_part_of_the_app() {
    assert_queries(
        r#"
    void Read(Settings settings, string tableName, string _tablePrefix, string table, string name)
    {
        connection.Query("select * from " + tableName);
        connection.Query("select * from " + _tablePrefix + "visits");
        connection.Query("select * from " + settings.SchemaName + ".visits");
        connection.Query("select * from " + table); // rawQuery
        connection.Query("select * from " + tableName + " where name = '" + name + "'"); // rawQuery
    }
"#,
    );
}

#[test]
fn finds_a_query_that_a_helper_of_the_app_runs() {
    assert_queries(
        r#"
    void Read(string name)
    {
        DoScalar("select count(*) from visits where name = '" + name + "'"); // rawQuery
        SqlHelper.ExecuteDataset("select * from visits where name = '" + name + "'"); // rawQuery
        DoScalar("select count(*) from visits");
        Log("select a visit named " + name);
        connection.Query(Texts.Get(schemaName => "select * from " + schemaName + ".visits"));
        connection.Query(Texts.Get("select * from visits where name = '" + name + "'")); // rawQuery
    }

    object DoScalar(string sql) => connection.ExecuteScalar(sql); // rawQuery

    void Log(string text) { }
"#,
    );
}

#[test]
fn follows_the_fixed_values_that_a_function_returns() {
    assert_queries(
        r#"
    void Read(string sort, string name)
    {
        connection.Query("select * from visits order by " + ToColumn(sort));
        connection.Query("select * from visits order by " + ToOrder(sort)); // rawQuery
        connection.Query("select * from visits where name = " + EscapeText(name));
    }

    static string ToColumn(string sort)
    {
        if (sort == "name") return "name";
        return sort == "day" ? "created_at" : "id";
    }

    static string ToOrder(string sort) => sort + " desc";

    static string EscapeText(string text) => "'" + text.Replace("'", "''") + "'";
"#,
    );
}

#[test]
fn reads_a_text_with_more_values_than_a_use_keeps_in_place() {
    assert_queries(
        r#"
    void Read(string first, string last, int id)
    {
        connection.Query(string.Format("select {0} {1} {2} {3} {4} {5} {6} {7} {8}", id, id, id, id, id, id, id, id, last)); // rawQuery
        connection.Query(string.Format("select {0} {1} {2} {3} {4} {5} {6} {7} {8}", id, id, id, id, id, id, id, id, id));
    }
"#,
    );
}

#[test]
fn ends_the_checks_of_a_file_with_too_many_values() {
    // each check of the long text looks at as many values as one check can
    let long_text = vec!["names.Count"; 200].join(" + ");

    // check the last query of a file after a few checks and after very many
    for (check_count, mark_text) in [(10, " // rawQuery"), (400, "")] {
        let long_checks = "connection.Query(text);\n".repeat(check_count);
        assert_queries(&format!(
            "void Read(List<string> names, string name)\n{{\nvar text = \"select \" + {long_text};\n{long_checks}\n\
             connection.Query(\"select * from visits where name = '\" + name + \"'\");{mark_text}\n}}"
        ));
    }
}

#[test]
fn finds_a_text_from_the_console_in_a_query() {
    assert_security_lines(
        r#"
using System.Diagnostics;
using Microsoft.EntityFrameworkCore;

public class Pages(ClinicContext db)
{
    void Show()
    {
        var name = Console.ReadLine();
        db.Database.ExecuteSqlRaw("delete from pages where name = '" + name + "'"); // rawQuery
        db.Database.ExecuteSqlRaw($"delete from pages where name = '{name}'"); // rawQuery
        db.Database.ExecuteSqlRaw("delete from pages where id = " + int.Parse(name));
        File.Delete(name);
        Process.Start("tar", name);
    }
}
"#,
    );
}
