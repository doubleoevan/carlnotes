//! Checks which package and which method a call goes to where several ones have the name.

use crate::package_uses::{ORDERS_PATH, list_project_uses};

/// Lists the uses in one file of a project that declares packages.
fn list_file_uses(package_names: &[&str], source_text: &str) -> Vec<String> {
    list_project_uses(package_names, &[(ORDERS_PATH, source_text)])
}

#[test]
fn takes_the_extension_method_if_only_that_one_takes_the_type_of_the_call() {
    // the session has a method `Query` by itself, and it returns another query than `Query<Order>`
    let source_text = r"using YesSql;

public class Orders
{
    public async Task Read(ISession session)
    {
        await session.Query<Order>().ListAsync();
        await session.Query().For<Order>().ListAsync();
    }
}

public class Order { }
";
    assert_eq!(
        list_file_uses(&["YesSql.Abstractions"], source_text),
        [
            "yessql.abstractions Query.Query:7 x2",
            "yessql.abstractions IQuery.ListAsync:7 x2",
            "yessql.abstractions ISession.Query:8 x3",
            "yessql.abstractions IQuery.For:8 x3",
            "yessql.abstractions IQuery.ListAsync:8 x3",
        ]
    );
}

#[test]
fn keeps_a_method_of_the_repository_from_a_type_that_it_cannot_extend() {
    // the package's rule is no list, so `Empty` is the method of the package
    let source_text = r"using System.Collections.Generic;
using FluentValidation;

public class OrderValidator : AbstractValidator<Order>
{
    public OrderValidator()
    {
        RuleFor(order => order.Name).Empty().When(order => order.IsDraft);
    }
}

public class Order
{
    public string Name { get; set; }

    public bool IsDraft { get; set; }
}

public static class ListExtensions
{
    public static bool Empty<T>(this IEnumerable<T> values) => false;
}
";
    assert_eq!(
        list_file_uses(&["FluentValidation"], source_text),
        [
            "fluentvalidation AbstractValidator.AbstractValidator:4 x1",
            "fluentvalidation AbstractValidator.RuleFor:8 x3",
            "fluentvalidation Empty.Empty:8 x3",
            "fluentvalidation When.When:8 x3",
        ]
    );
}

#[test]
fn takes_a_method_in_a_namespace_of_dotnet_last_for_an_unknown_value() {
    // every file has `System.Linq`, so the using of the other package says more
    let source_text = r"using System.Linq;
using Microsoft.EntityFrameworkCore;

public class Orders
{
    public async Task Read(IOrderStore store, IAsyncEnumerable<Order> orders)
    {
        await store.ListOpen().ToListAsync();
        await orders.ToListAsync();
    }
}
";
    assert_eq!(
        list_file_uses(&["Microsoft.EntityFrameworkCore", "System.Linq.Async"], source_text),
        [
            "microsoft.entityframeworkcore ToListAsync.ToListAsync:8 x2",
            "system.linq.async ToListAsync.ToListAsync:9 x1",
        ]
    );
}

#[test]
fn compares_the_elements_of_an_array() {
    // the package has a method `Contains` for an array of ranges
    let source_text = r"using Microsoft.EntityFrameworkCore;
using NpgsqlTypes;

public class Orders
{
    public void Read(int[] numbers, NpgsqlRange<int>[] ranges)
    {
        numbers.Contains(1);
        ranges.Contains(1);
    }
}
";
    assert_eq!(
        list_file_uses(&["Npgsql.EntityFrameworkCore.PostgreSQL"], source_text),
        ["npgsql.entityframeworkcore.postgresql Contains.Contains:9 x1"]
    );
}

#[test]
fn gives_an_unknown_value_no_type_from_a_method_with_a_common_name() {
    // the package has a method `Where` for its own builder
    let source_text = r"using System.Linq;
using Autofac;

public class Orders
{
    public void Read(ContainerBuilder builder, IOrderStore store)
    {
        store.ListOpen().Where(order => order.IsOpen).Distinct();
        builder.RegisterAssemblyTypes(typeof(Orders).Assembly).Where(type => type.IsPublic);
    }
}
";
    assert_eq!(
        list_file_uses(&["Autofac"], source_text),
        [
            "autofac RegisterAssemblyTypes.RegisterAssemblyTypes:9 x2",
            "autofac Where.Where:9 x2",
        ]
    );
}

#[test]
fn takes_a_type_that_only_older_versions_bring_in_last() {
    // the first versions of MediatR brought in a package whose `AsyncExtensions` stands outside every namespace
    let to_source_text = |using_line: &str| {
        format!(
            "{using_line}
namespace Acme.Api;

public class Orders
{{
    public object Read(IQueryable<string> orders) => AsyncExtensions.ToListAsync(orders);
}}
"
        )
    };
    let declared_packages = ["MediatR", "linq2db"];
    assert_eq!(
        list_file_uses(&declared_packages, &to_source_text("using LinqToDB.Async;")),
        ["linq2db AsyncExtensions.ToListAsync:6 x1"]
    );

    // the older type counts if nothing else has the name, and a class of the repository comes before it
    let plain_text = to_source_text("using System.Linq;");
    assert_eq!(
        list_file_uses(&declared_packages, &plain_text),
        ["microsoft.bcl.async AsyncExtensions.ToListAsync:6 x1"]
    );
    let class_file = (
        "shared/AsyncExtensions.cs",
        "namespace Acme;\n\npublic static class AsyncExtensions { }\n",
    );
    assert!(list_project_uses(&declared_packages, &[(ORDERS_PATH, &plain_text), class_file]).is_empty());
}

#[test]
fn takes_the_type_that_the_newest_version_has() {
    // the interface stands in one of the two namespaces in newer versions and in the other one in older versions
    let source_text = "using k8s;\nusing k8s.Models;\n\npublic class Order : IMetadata<V1ObjectMeta> { }\n";
    assert_eq!(
        list_file_uses(&["KubernetesClient"], source_text),
        ["kubernetesclient IMetadata.IMetadata:4 x1"]
    );
}

#[test]
fn leaves_out_a_package_that_the_repository_builds() {
    let source_text = "using Dapper;\n\npublic class Orders\n{\n    \
                       public object Read(object row) => SqlMapper.GetRowParser(row);\n}\n";
    let orders_file = (ORDERS_PATH, source_text);
    assert_eq!(
        list_project_uses(&["Dapper"], &[orders_file]),
        ["dapper SqlMapper.GetRowParser:5 x1"]
    );

    // NuGet takes the project of the name and not the package
    let project_text = "<Project Sdk=\"Microsoft.NET.Sdk\" />\n";
    let project_file = ("src/Dapper/Dapper.csproj", project_text);
    assert!(list_project_uses(&["Dapper"], &[orders_file, project_file]).is_empty());

    // a package that the built one brings in still has its uses
    let source_text = r"using Hangfire;
using Microsoft.AspNetCore.Builder;

public class Jobs
{
    public void Start(IApplicationBuilder app)
    {
        app.UseHangfireDashboard();
        BackgroundJob.Delete(string.Empty);
    }
}
";
    let jobs_file = (ORDERS_PATH, source_text);
    let project_file = ("src/Hangfire/Hangfire.AspNetCore.csproj", project_text);
    let core_use = "hangfire.core BackgroundJob.Delete:9 x1";
    assert_eq!(
        list_project_uses(&["Hangfire.AspNetCore"], &[jobs_file]),
        [
            "hangfire.aspnetcore UseHangfireDashboard.UseHangfireDashboard:8 x1",
            core_use
        ]
    );
    assert_eq!(
        list_project_uses(&["Hangfire.AspNetCore"], &[jobs_file, project_file]),
        [core_use]
    );
}

#[test]
fn names_a_package_that_only_older_versions_bring_in_last() {
    // the type moved from the second package into the first one. a third package has only the interfaces of the type,
    // so no use names it
    let source_text = r"using NetTopologySuite;

public class Orders
{
    public object Read() => NtsGeometryServices.Instance.CreateGeometryFactory();
}
";
    let package_uses = [
        "nettopologysuite nettopologysuite.core NtsGeometryServices.Instance:5 x1",
        "nettopologysuite nettopologysuite.core NtsGeometryServices.CreateGeometryFactory:5 x1",
    ];
    assert_eq!(list_file_uses(&["NetTopologySuite"], source_text), package_uses);

    // the newest version of the first one has the type, so it comes before a class of a project that nothing references
    let class_file = (
        "shared/NtsGeometryServices.cs",
        "namespace NetTopologySuite;\n\npublic class NtsGeometryServices { }\n",
    );
    let project_file = ("shared/Acme.Shared.csproj", "<Project Sdk=\"Microsoft.NET.Sdk\" />\n");
    let source_files = [(ORDERS_PATH, source_text), class_file, project_file];
    assert_eq!(list_project_uses(&["NetTopologySuite"], &source_files), package_uses);
}
