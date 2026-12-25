//! Checks how the uses of a package follow what its members return, what they give to a lambda and what a class
//! inherits from it.

use crate::package_uses::{ORDERS_PATH, list_operations, list_project_uses};

#[test]
fn follows_what_the_members_of_a_package_return() {
    let source_text = r"using Autofac;
using Dapper;

namespace Acme.Api;

public class Orders
{
    public void Add(Clock clock, System.Data.IDbConnection connection)
    {
        var builder = new ContainerBuilder();
        builder.RegisterType<Clock>().AsSelf().SingleInstance();
        using var scope = builder.Build().BeginLifetimeScope();
        scope.Tag.ToString();

        using var rows = connection.QueryMultiple(clock.Statement);
        rows.Read<Clock>();
    }

    public void Close(SqlMapper.GridReader rows) => rows.Dispose();
}
";
    let source_files = [(ORDERS_PATH, source_text)];
    assert_eq!(
        list_operations("autofac", &source_files),
        [
            "ContainerBuilder.ContainerBuilder:10",
            "RegisterType.RegisterType:11",
            "AsSelf.AsSelf:11",
            "IRegistrationBuilder.SingleInstance:11",
            "ContainerBuilder.Build:12",
            "ILifetimeScope.BeginLifetimeScope:12",
            "ILifetimeScope.Tag:13",
        ]
    );
    assert_eq!(
        list_operations("dapper", &source_files),
        [
            "QueryMultiple.QueryMultiple:15",
            "GridReader.Read:16",
            "GridReader.Dispose:19"
        ]
    );
}

#[test]
fn follows_what_a_package_gives_to_a_lambda() {
    let source_text = r"using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using RabbitMQ.Client.Events;

namespace Acme.Api;

public class Orders
{
    public void Add(IServiceCollection services, AsyncEventingBasicConsumer consumer)
    {
        services.AddDbContext<OrderContext>(options => options.EnableDetailedErrors());
        services.AddDbContext<OrderContext>((provider, options) => { options.EnableDetailedErrors(); });
        consumer.ReceivedAsync += async (sender, delivery) => { Read(delivery.RoutingKey); };
    }
}
";

    // the settings of the context come in the first parameter, or after the services
    let source_files = [(ORDERS_PATH, source_text)];
    assert_eq!(
        list_operations("microsoft.entityframeworkcore", &source_files),
        [
            "DbContextOptionsBuilder.EnableDetailedErrors:11",
            "AddDbContext.AddDbContext:11",
            "DbContextOptionsBuilder.EnableDetailedErrors:12",
            "AddDbContext.AddDbContext:12",
        ]
    );
    assert_eq!(
        list_operations("rabbitmq.client", &source_files),
        [
            "BasicDeliverEventArgs.RoutingKey:13",
            "AsyncEventingBasicConsumer.ReceivedAsync:13",
        ]
    );
}

#[test]
fn gives_a_lambda_no_wrong_type_in_a_named_argument() {
    let source_text = r#"using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Hosting;

namespace Acme.Api;

public class Orders
{
    public void Add(IHostApplicationBuilder builder)
    {
        builder.AddSqlServerDbContext<OrderContext>("orders", settings => settings.DisableRetry = true);
        builder.AddSqlServerDbContext<OrderContext>("orders", configureDbContextOptions: options => options.UseSqlServer());
    }
}
"#;

    // the second lambda skips the settings, so it belongs to the parameter after them
    let source_files = [(ORDERS_PATH, source_text)];
    assert_eq!(
        list_operations("aspire.microsoft.entityframeworkcore.sqlserver", &source_files),
        [
            "MicrosoftEntityFrameworkCoreSqlServerSettings.DisableRetry:10",
            "AddSqlServerDbContext.AddSqlServerDbContext:10",
            "AddSqlServerDbContext.AddSqlServerDbContext:11",
        ]
    );
    assert_eq!(
        list_operations("microsoft.entityframeworkcore.sqlserver", &source_files),
        ["UseSqlServer.UseSqlServer:11"]
    );
}

#[test]
fn gives_a_lambda_in_a_named_argument_the_type_of_that_parameter() {
    // the arguments stand in another order than the parameters
    let source_text = r#"using Microsoft.EntityFrameworkCore.Migrations;

public class Orders
{
    public void Create(MigrationBuilder builder)
    {
        builder.CreateTable(
            columns: table => new { Number = table.Column<int>() },
            name: "orders",
            constraints: table => table.PrimaryKey("number", order => order.Number));
    }
}
"#;
    let source_files = [(ORDERS_PATH, source_text)];
    assert_eq!(
        list_project_uses(&["Microsoft.EntityFrameworkCore.Relational"], &source_files),
        [
            "microsoft.entityframeworkcore.relational MigrationBuilder.CreateTable:7 x1",
            "microsoft.entityframeworkcore.relational ColumnsBuilder.Column:8 x1",
            "microsoft.entityframeworkcore.relational CreateTableBuilder.PrimaryKey:10 x1",
        ]
    );
}

#[test]
fn follows_what_an_index_and_a_loop_give() {
    let source_text = r#"using Newtonsoft.Json.Linq;

namespace Acme.Api;

public class Orders
{
    public void Clear(JObject order)
    {
        order["id"].Remove();
        foreach (var line in order["lines"])
        {
            line.Remove();
        }
    }
}
"#;
    assert_eq!(
        list_operations("newtonsoft.json", &[(ORDERS_PATH, source_text)]),
        ["JToken.Remove:9", "JToken.Remove:12"]
    );
}

#[test]
fn keeps_the_items_of_a_list_that_a_call_asks_for() {
    let source_text = r"using System.Collections.Generic;
using AutoMapper;
using StackExchange.Redis;

namespace Acme.Api;

public class Orders
{
    public void Ping(IMapper mapper, string[] names)
    {
        foreach (var database in mapper.Map<List<IDatabase>>(names))
            database.Ping();
    }
}
";
    assert_eq!(
        list_project_uses(&["AutoMapper", "StackExchange.Redis"], &[(ORDERS_PATH, source_text)]),
        ["automapper IMapper.Map:11 x1", "stackexchange.redis IRedis.Ping:12 x1"]
    );
}

#[test]
fn takes_a_member_from_the_type_that_declares_it() {
    // the interface of the app repeats a member that the class inherits, and a value of the interface has the app's own
    let source_text = r"using FluentValidation;
using Microsoft.EntityFrameworkCore;

namespace Acme.Api;

public interface IOrderContext
{
    int SaveChanges();
}

public class OrderContext : DbContext, IOrderContext
{
    public void Prepare()
    {
        Database.EnsureCreated();
        this.ChangeTracker.Clear();
    }
}

public class OrderValidator : AbstractValidator<Order>
{
    public OrderValidator()
    {
        this.RuleLevelCascadeMode = CascadeMode.Stop;
    }
}

public class Orders(OrderContext context, IOrderContext other)
{
    public void Save()
    {
        context.SaveChanges();
        other.SaveChanges();
    }
}
";
    let source_files = [(ORDERS_PATH, source_text)];
    assert_eq!(
        list_operations("microsoft.entityframeworkcore", &source_files),
        [
            "DbContext.DbContext:11",
            "DatabaseFacade.EnsureCreated:15",
            "DbContext.Database:15",
            "DbContext.ChangeTracker:16",
            "ChangeTracker.Clear:16",
            "DbContext.SaveChanges:32",
        ]
    );
    assert_eq!(
        list_operations("fluentvalidation", &source_files),
        [
            "AbstractValidator.AbstractValidator:20",
            "CascadeMode.Stop:24",
            "AbstractValidator.RuleLevelCascadeMode:24",
        ]
    );
}

#[test]
fn leaves_out_a_member_of_the_task_itself() {
    let source_text = r"using System.Threading.Tasks;
using StackExchange.Redis;

namespace Acme.Api;

public class Orders
{
    public async Task Run()
    {
        var connection = await Open().ConfigureAwait(false);
        connection.GetDatabase();
    }

    private Task<IConnectionMultiplexer> Open() => null;
}
";
    assert_eq!(
        list_operations("stackexchange.redis", &[(ORDERS_PATH, source_text)]),
        ["IConnectionMultiplexer.GetDatabase:11"]
    );
}

#[test]
fn prefers_a_package_that_the_repository_can_have() {
    // both namespaces hold an attribute of the name
    let source_text = r#"using Asp.Versioning;
using Microsoft.AspNetCore.Mvc;

namespace Acme.Api;

[ApiVersion("1.0")]
public class Orders { }
"#;
    let source_files = [(ORDERS_PATH, source_text)];
    assert!(list_project_uses(&["Dapper"], &source_files).is_empty());

    // this package brings the one of the first namespace in
    assert_eq!(
        list_project_uses(&["Asp.Versioning.Mvc"], &source_files),
        ["asp.versioning.abstractions ApiVersionAttribute.ApiVersionAttribute:6 x1"]
    );
}

#[test]
fn tells_an_enum_from_the_inherited_member_of_its_name() {
    // a validator has a property `CascadeMode` of the enum `CascadeMode`
    let list_rule_uses = |rule_text: &str| {
        let source_text = format!(
            "using FluentValidation;\n\npublic class OrderValidator : AbstractValidator<Order>\n{{\n    \
             public OrderValidator()\n    {{\n        {rule_text}\n    }}\n}}\n"
        );

        // the rule stands on line 7
        let mut rule_uses = list_operations("fluentvalidation", &[(ORDERS_PATH, &source_text)]);
        rule_uses.retain(|rule_use| rule_use.ends_with(":7"));
        rule_uses
    };
    assert_eq!(
        list_rule_uses("RuleFor(order => order.Name).Cascade(CascadeMode.Stop);"),
        ["AbstractValidator.RuleFor:7", "CascadeMode.Stop:7", "Cascade.Cascade:7"]
    );

    // a value for the property itself counts for both
    let written_uses = ["CascadeMode.Stop:7", "AbstractValidator.CascadeMode:7"];
    assert_eq!(list_rule_uses("CascadeMode = CascadeMode.Stop;"), written_uses);
    assert_eq!(list_rule_uses("this.CascadeMode = CascadeMode.Stop;"), written_uses);
}
