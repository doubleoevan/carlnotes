//! Checks which values with the name of a setting a Security read of C# trusts.

use crate::marked_checks::assert_marked;

/// Declares the settings, a row with such a name and the store that loads it.
const SETTINGS_TEXT: &str = r#"
using Microsoft.EntityFrameworkCore;

namespace Shop;

public class SearchOptions { public string Name { get; set; } }

public class StorageOptions
{
    public string Root { get; set; }
    public string GetPath(string name) => Path.Combine(Root, name);
}

public static class AppConfig
{
    public static string Root => "/srv";
    public static string GetPath(string name) => Path.Combine("/srv", name);
}

public class WebhookConfiguration { public int Id { get; set; } public string Url { get; set; } }

public class ShopContext : DbContext { public DbSet<WebhookConfiguration> Webhooks { get; set; } }
"#;

/// Reads one file beside the settings and compares the checks of each line with its comment.
fn assert_lines(source_text: &str) {
    let source_files = [("src/Settings.cs", SETTINGS_TEXT), ("src/Shop.cs", source_text)];
    assert_marked("security", "src/Shop.cs", &source_files);
}

#[test]
fn trusts_the_settings_that_the_app_keeps() {
    assert_lines(
        r#"
using Microsoft.Extensions.Options;

namespace Shop;

public class Storage(IOptions<StorageOptions> options, StorageOptions storage, IServiceProvider services)
{
    private readonly StorageOptions _options = options.Value;

    public void Read()
    {
        File.ReadAllText(_options.Root);
        File.ReadAllText(options.Value.Root);
        File.ReadAllText(storage.Root);
        File.ReadAllText(AppConfig.Root);
        File.ReadAllText(services.GetRequiredService<StorageOptions>().Root);
    }
}
"#,
    );
}

#[test]
fn finds_a_value_with_the_name_of_a_setting_that_other_code_gives() {
    assert_lines(
        r#"
using Dapper;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Data.SqlClient;

namespace Shop;

public class ProductsController(ProductStore store, SqlConnection connection) : ControllerBase
{
    public void Find([FromQuery] SearchOptions options)
    {
        store.Find(options);
        connection.Query($"select Name from Products where Name = '{options.Name}'"); // rawQuery(request)
    }
}

public class ProductStore(SqlConnection connection)
{
    public void Find(SearchOptions options) => connection.Query($"select Name from Products where Name = '{options.Name}'"); // rawQuery
}
"#,
    );
}

#[test]
fn finds_a_row_with_the_name_of_a_setting() {
    assert_lines(
        r#"
using Microsoft.EntityFrameworkCore;

namespace Shop;

public class WebhookSender(ShopContext context, HttpClient client)
{
    public async Task Send(int id)
    {
        var webhook = await context.Webhooks.FirstAsync(webhook => webhook.Id == id);
        await client.GetAsync(webhook.Url); // requestUrl
        await client.GetAsync("https://example.com/webhooks/" + webhook.Id);
    }
}
"#,
    );
}

#[test]
fn reads_the_arguments_of_a_call_on_a_setting() {
    assert_lines(
        r#"
namespace Shop;

public class Storage(StorageOptions storage)
{
    public void Read(string name)
    {
        File.ReadAllText(storage.GetPath(name)); // fileSystemPath
        File.ReadAllText(storage.GetPath("readme.txt"));
        File.ReadAllText(AppConfig.GetPath(name)); // fileSystemPath
        File.ReadAllText(Environment.ExpandEnvironmentVariables(name)); // fileSystemPath
        File.ReadAllText(Environment.ExpandEnvironmentVariables("%HOME%/readme.txt"));
    }
}
"#,
    );
}
