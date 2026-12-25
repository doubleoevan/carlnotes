//! Checks the values that the code puts into an object, and what a check reads of them later.

use crate::marked_checks::assert_marked;

/// Declares the types that the tests fill.
const TYPES_TEXT: &str = r#"
public class Item
{
    public List<string> Names { get; } = new();
    public Dictionary<string, string> Tags { get; } = new();
    public string Name { get; set; } = "";
    public string Kind { get; set; } = "a";
    public Item Next { get; set; }
}
public record ToolOptions(string Folder)
{
    public string Path { get; init; } = "";
    public string Label { get; init; } = "";
}
"#;

/// Reads statements that stand in a method with a text parameter and compares the checks of each line with its comment.
fn assert_statements(statement_text: &str) {
    let source_text = format!(
        r#"
using System.Diagnostics;
using Microsoft.AspNetCore.Html;
using Newtonsoft.Json;

public class Pages
{{
    private static string ToCommand(ToolOptions options) => options.Folder + options.Path;
    private static string ToArgument(Item item) => "-x " + item.Name;

    void Show(string name, List<string> names, Item given)
    {{
{statement_text}
    }}
}}
"#
    );
    let source_files = [("src/Items.cs", TYPES_TEXT), ("src/Pages.cs", source_text.as_str())];
    assert_marked("security", "src/Pages.cs", &source_files);
}

#[test]
fn finds_a_text_in_an_object_that_the_code_uses_as_a_whole() {
    assert_statements(
        r#"
        new HtmlString(JsonConvert.SerializeObject(new { Name = name })); // rawHtml
        new HtmlString(JsonConvert.SerializeObject(new Item { Name = name })); // rawHtml
        new HtmlString(JsonConvert.SerializeObject(new List<Item> { new Item { Name = name } })); // rawHtml
        new HtmlString(JsonConvert.SerializeObject(new[] { new Item { Name = name } })); // rawHtml
        new HtmlString(JsonConvert.SerializeObject(new { Rows = new[] { new Item { Name = name } } })); // rawHtml
        new HtmlString(JsonConvert.SerializeObject(new Item { Next = { Name = name } })); // rawHtml
        new HtmlString(JsonConvert.SerializeObject(new Item { Name = "a", Kind = "b" }));
        new HtmlString(JsonConvert.SerializeObject(new Item { Name = "a", Next = new Item { Name = "b" } }));
        Process.Start("tar", ToArgument(new Item { Name = name })); // shellCommand
        Process.Start("tar", ToArgument(new Item { Name = "a" }));
"#,
    );
}

#[test]
fn finds_a_text_that_the_code_gives_an_object_later() {
    assert_statements(
        r#"
        var item = new Item();
        item.Name = name;
        new HtmlString(JsonConvert.SerializeObject(item)); // rawHtml
        Process.Start("tar", ToArgument(item)); // shellCommand
        Item other = new();
        other.Next = item;
        new HtmlString(JsonConvert.SerializeObject(other)); // rawHtml
        Item same = new Item();
        same.Name = "a";
        new HtmlString(JsonConvert.SerializeObject(same));
        var items = new List<Item>();
        items.Add(item);
        new HtmlString(JsonConvert.SerializeObject(items)); // rawHtml
"#,
    );
}

#[test]
fn reads_nothing_but_the_member_that_the_code_reads() {
    assert_statements(
        r#"
        Item item = new() { Name = name };
        new HtmlString("<p>" + item.Name + "</p>"); // rawHtml
        new HtmlString("<p>" + item.Kind + "</p>");
        var outer = new Item { Name = "a", Next = item };
        new HtmlString("<p>" + outer.Name + "</p>");
        new HtmlString("<p>" + outer.Next.Name + "</p>"); // rawHtml
        new HtmlString("<p>" + outer.Next.Kind + "</p>");
        new HtmlString("<p>" + outer.Next + "</p>"); // rawHtml
        var around = new Item { Next = { Name = name, Kind = "b" } };
        new HtmlString("<p>" + around.Next.Name + "</p>"); // rawHtml
        new HtmlString("<p>" + around.Next.Kind + "</p>");
        new HtmlString("<p>" + around.Name + "</p>");
"#,
    );
}

#[test]
fn finds_a_text_among_the_items_between_braces() {
    assert_statements(
        r#"
        new HtmlString(JsonConvert.SerializeObject(new Item { Names = { name } })); // rawHtml
        new HtmlString(JsonConvert.SerializeObject(new Item { Names = { "a", "b" } }));
        new HtmlString(JsonConvert.SerializeObject(new Item { Tags = { ["a"] = name } })); // rawHtml
        new HtmlString(JsonConvert.SerializeObject(new Item { Tags = { { "a", name } } })); // rawHtml
        new HtmlString(JsonConvert.SerializeObject(new Item { Tags = { ["a"] = "b" } }));
        var item = new Item { Name = "a", Names = { name } };
        new HtmlString("<p>" + item.Name + "</p>");
        new HtmlString("<p>" + item.Names[0] + "</p>"); // rawHtml
        var outer = new Item { Next = { Names = { name } } };
        new HtmlString("<p>" + outer.Next.Names.First() + "</p>"); // rawHtml
        new HtmlString("<p>" + outer.Next.Name + "</p>");
"#,
    );
}

#[test]
fn keeps_what_a_list_starts_with_beside_its_first_items() {
    assert_statements(
        r#"
        Process.Start("tar", string.Join(" ", new List<string>(names) { "a" })); // shellCommand
        Process.Start("tar", string.Join(" ", new List<string>(names))); // shellCommand
        Process.Start("tar", string.Join(" ", new List<string>(4) { "a" }));
        Process.Start("tar", string.Join(" ", new List<string>(4) { "a", name })); // shellCommand
"#,
    );
}

#[test]
fn follows_a_changed_copy_of_a_record() {
    assert_statements(
        r#"
        var changed = new ToolOptions("/usr/bin/") with { Path = name };
        Process.Start(changed.Path); // shellCommand
        Process.Start(changed.Folder);
        Process.Start(changed.Label);
        Process.Start(ToCommand(changed)); // shellCommand
        var known = new ToolOptions("/usr/bin/") with { Path = "tar", Label = "Archive" };
        Process.Start(known.Path);
        Process.Start(ToCommand(known));
        Process.Start((known with { Label = "Files" }).Path);
"#,
    );
}

#[test]
fn keeps_an_object_of_other_code_as_one_that_can_change() {
    assert_statements(
        r#"
        given.Name = "a";
        new HtmlString("<p>" + given.Kind + "</p>"); // rawHtml
        new HtmlString(JsonConvert.SerializeObject(given)); // rawHtml
        given.Next.Name = name;
        new HtmlString("<p>" + given.Next.Name + "</p>"); // rawHtml
"#,
    );
}

#[test]
fn takes_an_object_that_the_code_fills_for_no_setting() {
    // the word `Options` in the type's name says that other objects of the type hold settings
    assert_statements(
        r#"
        Process.Start(ToCommand(new ToolOptions("/usr/bin/") { Path = name })); // shellCommand
        Process.Start(ToCommand(new ToolOptions("/usr/bin/") { Path = "tar" }));
        Process.Start(new ToolOptions(name).Folder); // shellCommand
"#,
    );
}
