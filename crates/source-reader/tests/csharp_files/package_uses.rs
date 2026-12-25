//! Checks the uses of types and extension methods from NuGet packages, which a Tech Stack read returns.

use crate::support::{find_reading, list_package_uses, read_files};
use source_reader::repository_map::file_imports::MAXIMUM_CALLS;

/// Names the C# file whose uses the tests read.
pub const ORDERS_PATH: &str = "src/Acme.Api/Orders.cs";

/// Names the project that holds the file.
pub const PROJECT_PATH: &str = "src/Acme.Api/Acme.Api.csproj";

/// Names the packages that the project declares. A repository without a package has no use of it.
const DECLARED_PACKAGES: [&str; 9] = [
    "Aspire.Microsoft.EntityFrameworkCore.SqlServer",
    "Autofac",
    "Dapper",
    "FluentValidation",
    "Hangfire.NetCore",
    "Microsoft.EntityFrameworkCore",
    "Newtonsoft.Json",
    "RabbitMQ.Client",
    "StackExchange.Redis",
];

/// Writes a project that declares packages.
pub fn to_project_text(package_names: &[&str]) -> String {
    let package_lines: String = package_names
        .iter()
        .map(|package_name| format!("    <PackageReference Include=\"{package_name}\" />\n"))
        .collect();
    format!("<Project Sdk=\"Microsoft.NET.Sdk\">\n  <ItemGroup>\n{package_lines}  </ItemGroup>\n</Project>\n")
}

/// Lists the uses of a file whose project declares packages, as `list_package_uses` writes them.
pub fn list_project_uses(package_names: &[&str], source_files: &[(&str, &str)]) -> Vec<String> {
    let project_text = to_project_text(package_names);
    let mut project_files = vec![(PROJECT_PATH, &*project_text)];
    project_files.extend(source_files);
    list_package_uses(&read_files("upgrades", &project_files), ORDERS_PATH)
}

/// Lists the uses that can belong to a package. A use names every package that ships its type.
pub fn list_operations(package_name: &str, source_files: &[(&str, &str)]) -> Vec<String> {
    let package_uses = list_project_uses(&DECLARED_PACKAGES, source_files);
    let mut wanted_uses = Vec::new();
    for package_use in &package_uses {
        // the names of the packages stand before the type
        let use_words: Vec<&str> = package_use.split(' ').collect();
        if let [package_names @ .., type_member, _] = use_words.as_slice()
            && package_names.contains(&package_name)
        {
            wanted_uses.push((*type_member).to_owned());
        }
    }

    wanted_uses
}

#[test]
fn returns_what_the_code_reaches_in_a_type_of_a_package() {
    let source_text = r#"using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace Acme.Api;

public class Orders
{
    [JsonProperty("id")]
    public string Id { get; set; }

    public JObject Read(string text)
    {
        var settings = new JsonSerializerSettings { DateParseHandling = DateParseHandling.None };
        settings.Converters.Add(new OrderConverter());
        JsonConvert.DefaultSettings = () => settings;
        return JsonConvert.DeserializeObject<JObject>(text, settings);
    }
}

public class OrderConverter : JsonConverter
{
}
"#;
    assert_eq!(
        list_operations("newtonsoft.json", &[(ORDERS_PATH, source_text)]),
        [
            "JsonPropertyAttribute.JsonPropertyAttribute:8",
            "DateParseHandling.None:13",
            "JsonSerializerSettings.JsonSerializerSettings:13",
            "JsonSerializerSettings.DateParseHandling:13",
            "JsonSerializerSettings.Converters:14",
            "JsonConvert.DefaultSettings:15",
            "JsonConvert.DeserializeObject:16",
            "JsonConverter.JsonConverter:20",
        ]
    );
}

#[test]
fn returns_an_attribute_with_type_arguments() {
    let source_text = "using Vogen;\n\n[ValueObject<int>]\npublic partial struct OrderId { }\n";
    assert_eq!(
        list_project_uses(&["Vogen"], &[(ORDERS_PATH, source_text)]),
        ["vogen ValueObjectAttribute.ValueObjectAttribute:3 x1"]
    );
}

#[test]
fn returns_an_extension_method_with_its_own_package() {
    // the service collection and the connection belong to .NET. each method belongs to the package that adds it
    let source_text = r"using Dapper;
using Hangfire;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace Acme.Api;

public static class Orders
{
    public static void Add(IServiceCollection services, System.Data.IDbConnection connection)
    {
        services.AddHangfireServer();
        services.AddDbContext<OrderContext>();
        services.AddSingleton<Clock>();
        connection.Execute(Clock.Statement);
    }
}
";
    let source_files = [(ORDERS_PATH, source_text)];
    assert_eq!(
        list_operations("hangfire.netcore", &source_files),
        ["AddHangfireServer.AddHangfireServer:12"]
    );
    assert_eq!(list_operations("dapper", &source_files), ["Execute.Execute:15"]);

    // Entity Framework has a method of the same name for another value
    assert_eq!(
        list_operations("microsoft.entityframeworkcore", &source_files),
        ["AddDbContext.AddDbContext:13"]
    );
}

#[test]
fn returns_what_a_class_inherits_from_a_package() {
    let source_text = r"using FluentValidation;

namespace Acme.Api;

public class OrderValidator : AbstractValidator<Order>
{
    public OrderValidator()
    {
        RuleFor(order => order.Id);
        CheckTotal();
        Log(1);

        void Log(int count) { }
    }

    private void CheckTotal() { }
}

public class Orders(OrderValidator validator)
{
    public object Check(Order order) => validator.Validate(order);
}
";

    // the class declares the check of the total, and the constructor declares the log
    assert_eq!(
        list_operations("fluentvalidation", &[(ORDERS_PATH, source_text)]),
        [
            "AbstractValidator.AbstractValidator:5",
            "AbstractValidator.RuleFor:9",
            "AbstractValidator.Validate:21",
        ]
    );
}

#[test]
fn takes_a_type_of_the_repository_before_one_of_a_package() {
    // the project declares a class with the name of a class of the package
    let source_text = r"using Newtonsoft.Json;

namespace Acme.Api;

public class JsonConvert
{
    public static string Write(object order) => null;
}

public class Orders
{
    public string Write(object order) => JsonConvert.Write(order);
}
";
    assert!(list_operations("newtonsoft.json", &[(ORDERS_PATH, source_text)]).is_empty());
}

#[test]
fn needs_the_namespace_of_a_type() {
    // no using brings the namespace in, and the full name needs none
    let source_text = r"namespace Acme.Api;

public class Orders
{
    public string Write(object order) => JsonConvert.SerializeObject(order);

    public string WriteAll(object orders) => Newtonsoft.Json.JsonConvert.SerializeObject(orders);
}
";
    assert_eq!(
        list_operations("newtonsoft.json", &[(ORDERS_PATH, source_text)]),
        ["JsonConvert.SerializeObject:7"]
    );
}

#[test]
fn returns_no_use_of_a_package_outside_the_table() {
    let source_text = r"using Acme.Private.Billing;

namespace Acme.Api;

public class Orders
{
    public void Send() => new BillingClient().SendAsync();
}
";
    let source_files = [(ORDERS_PATH, source_text)];
    assert!(list_project_uses(&["Acme.Private.Billing"], &source_files).is_empty());
}

#[test]
fn returns_a_package_only_if_the_repository_can_have_it() {
    let source_text = "using Dapper;\n\npublic class Orders\n{\n    object Read() => new DynamicParameters();\n}\n";
    let source_files = [(ORDERS_PATH, source_text)];
    assert!(list_project_uses(&["Newtonsoft.Json"], &source_files).is_empty());
    let dapper_operation = ["dapper DynamicParameters.DynamicParameters:5 x1"];
    assert_eq!(list_project_uses(&["Dapper"], &source_files), dapper_operation);

    // another package brings this one in
    assert_eq!(list_project_uses(&["Dapper.Contrib"], &source_files), dapper_operation);

    // so does a package that the repository builds
    let project_file = (
        "src/Contrib/Dapper.Contrib.csproj",
        "<Project Sdk=\"Microsoft.NET.Sdk\" />\n",
    );
    let source_files = [(ORDERS_PATH, source_text), project_file];
    assert_eq!(list_project_uses(&["Dapper.Contrib"], &source_files), dapper_operation);
}

#[test]
fn takes_a_type_through_the_usings_that_a_package_adds() {
    let source_text = "public class Orders\n{\n    object Read() => new EndpointConfiguration(\"orders\");\n}\n";
    let project_text = to_project_text(&["NServiceBus"]);
    let list_endpoint_uses = |project_text: &str| {
        let source_files = [(PROJECT_PATH, project_text), (ORDERS_PATH, source_text)];
        list_package_uses(&read_files("upgrades", &source_files), ORDERS_PATH)
    };

    // the package adds its namespace only to a project that turns implicit usings on
    assert!(list_endpoint_uses(&project_text).is_empty());
    let usings_property = "<PropertyGroup><ImplicitUsings>enable</ImplicitUsings></PropertyGroup>\n  <ItemGroup>";
    assert_eq!(
        list_endpoint_uses(&project_text.replace("<ItemGroup>", usings_property)),
        ["nservicebus EndpointConfiguration.EndpointConfiguration:3 x1"]
    );
}

#[test]
fn keeps_the_first_use_of_each_name_in_a_file_with_very_many() {
    let write_lines = "        JsonConvert.SerializeObject(order);\n".repeat(MAXIMUM_CALLS + 50);
    let source_text = format!(
        "using Dapper;\nusing Newtonsoft.Json;\n\npublic class Orders\n{{\n    void Write(object order)\n    {{\n\
         {write_lines}        new DynamicParameters();\n    }}\n}}\n"
    );
    let project_text = to_project_text(&["Dapper", "Newtonsoft.Json"]);
    let read_result = read_files(
        "upgrades",
        &[(PROJECT_PATH, &project_text), (ORDERS_PATH, &source_text)],
    );

    // expect the last line, which is the first use of its name
    let package_uses = list_package_uses(&read_result, ORDERS_PATH);
    let write_use = "newtonsoft.json JsonConvert.SerializeObject:8 x1";
    assert_eq!(
        package_uses,
        [write_use, "dapper DynamicParameters.DynamicParameters:258 x1"]
    );

    // count the lines, because one entry holds every line of a repeated use
    let package_call_sites = &find_reading(&read_result, ORDERS_PATH).call_sites.package_call_sites;
    let line_counts = package_call_sites
        .iter()
        .map(|call_site| 1 + call_site.additional_lines.len());
    assert_eq!(line_counts.sum::<usize>(), MAXIMUM_CALLS);

    // expect only the package that lost uses to count as incomplete
    let incomplete_packages = read_result.incomplete_packages.iter();
    let package_names: Vec<&str> = incomplete_packages
        .map(|package_uses| &*package_uses.package_name)
        .collect();
    assert_eq!(package_names, ["newtonsoft.json"]);
}

#[test]
fn returns_a_package_of_dotnet_only_if_a_project_names_it() {
    // every project has the package, and only a project that names it can change its version
    let source_text = r"using System.Text.Json;

namespace Acme.Api;

public class Orders
{
    public string Write(object order) => JsonSerializer.Serialize(order);
}
";
    let source_files = [(ORDERS_PATH, source_text)];
    assert!(list_project_uses(&["Dapper"], &source_files).is_empty());
    assert_eq!(
        list_project_uses(&["System.Text.Json"], &source_files),
        ["system.text.json JsonSerializer.Serialize:7 x1"]
    );
}

#[test]
fn returns_package_uses_only_for_tech_stack() {
    let source_text = "using Dapper;\n\npublic class Orders\n{\n    object Read() => new DynamicParameters();\n}\n";
    let project_text = to_project_text(&["Dapper"]);

    // the other kinds never open the table of packages
    for inspection_kind in ["performance", "security", "quality"] {
        let source_files = [(PROJECT_PATH, &*project_text), (ORDERS_PATH, source_text)];
        let read_result = read_files(inspection_kind, &source_files);
        assert!(list_package_uses(&read_result, ORDERS_PATH).is_empty());
    }
}
