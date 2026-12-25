// check which declared package each use in C# code binds to
import { expect, test } from "bun:test"
import {
	readDotnetPackageRows,
	toDotnetBuildText,
	toFrameworkGroup,
	toNugetLockText,
} from "./dotnetPackageTestFixtures"
import { readDependencies } from "./packageDependencies"
import { readTestSource } from "./sourceReadTestFixtures"

// a project with the packages at the versions given and references to other projects
function toProject(packageVersions: Record<string, string>, projectPaths: string[] = []): string {
	const packageItems = Object.entries(packageVersions).map(
		([packageName, packageVersion]) => `<PackageReference Include="${packageName}" Version="${packageVersion}" />`,
	)
	const projectItems = projectPaths.map((projectPath) => `<ProjectReference Include="${projectPath}" />`)
	const itemGroup = `<ItemGroup>${[...packageItems, ...projectItems].join("")}</ItemGroup>`
	return toDotnetBuildText(`${toFrameworkGroup("net8.0")}\n${itemGroup}`)
}

// name each package with the lines that use it, and mark the ones whose uses may not all be known
function listCallSitesByPackage(snapshotFiles: Record<string, string>): Record<string, string> {
	const { dependencies: packageDependencies } = readDotnetPackageRows(snapshotFiles)
	return Object.fromEntries(
		packageDependencies.map(
			({
				workspace: workspaceFolder,
				packageName,
				installedPackageVersion,
				packageCallSites,
				isPackageCallCoverageIncomplete,
			}) => [
				`${workspaceFolder}: ${packageName} ${installedPackageVersion}`,
				[
					...packageCallSites.map(
						({ filePath, line: callLine, api: calledApi }) => `${calledApi} at ${filePath}:${callLine}`,
					),
					...(isPackageCallCoverageIncomplete ? ["incomplete"] : []),
				].join(", "),
			],
		),
	)
}

const ORDER_WRITER = `using Newtonsoft.Json;
namespace Shop;
public class OrderWriter
{
    public string Write(object order) => JsonConvert.SerializeObject(order);
}
`

const ORDER_CONTEXT = `using Microsoft.EntityFrameworkCore;
namespace Shop;
public class OrderContext : DbContext
{
}
`

test("a use binds to the package that the file's project declares", () => {
	const snapshotFiles = {
		"src/Api/Api.csproj": toProject({ "Newtonsoft.Json": "13.0.3", "Serilog.AspNetCore": "9.0.0" }),
		"src/Api/OrderWriter.cs": ORDER_WRITER,
		"src/Jobs/Jobs.csproj": toProject({ "newtonsoft.json": "12.0.3" }),
		"src/Jobs/OrderWriter.cs": ORDER_WRITER,
		"tools/OrderWriter.cs": ORDER_WRITER,
	}
	expect(listCallSitesByPackage(snapshotFiles)).toEqual({
		"src/Api: Newtonsoft.Json 13.0.3": "JsonConvert.SerializeObject at src/Api/OrderWriter.cs:5",
		"src/Api: Serilog.AspNetCore 9.0.0": "",
		"src/Jobs: Newtonsoft.Json 12.0.3": "JsonConvert.SerializeObject at src/Jobs/OrderWriter.cs:5",
	})
})

test("every version that the target frameworks install has the use", () => {
	const versionItems = [
		`<ItemGroup Condition="'$(TargetFramework)' == 'net48'"><PackageReference Include="Newtonsoft.Json" Version="12.0.3" /></ItemGroup>`,
		`<ItemGroup Condition="'$(TargetFramework)' != 'net48'"><PackageReference Include="Newtonsoft.Json" Version="13.0.3" /></ItemGroup>`,
	]
	const snapshotFiles = {
		"Api.csproj": toDotnetBuildText([toFrameworkGroup("net48;net8.0"), ...versionItems].join("\n")),
		"OrderWriter.cs": ORDER_WRITER,
	}
	expect(listCallSitesByPackage(snapshotFiles)).toEqual({
		".: Newtonsoft.Json 12.0.3": "JsonConvert.SerializeObject at OrderWriter.cs:5",
		".: Newtonsoft.Json 13.0.3": "JsonConvert.SerializeObject at OrderWriter.cs:5",
	})
})

test("a package of a referenced project counts, and the nearest declaration has the use", () => {
	const snapshotFiles = {
		"src/Api/Api.csproj": toProject({}, ["../Orders/Orders.csproj", "../Common/Common.csproj"]),
		"src/Api/OrderWriter.cs": ORDER_WRITER,
		"src/Orders/Orders.csproj": toProject({ "Newtonsoft.Json": "13.0.2" }, ["../Data/Data.csproj"]),
		"src/Common/Common.csproj": toProject({ "Newtonsoft.Json": "13.0.3" }),
		"src/Data/Data.csproj": toProject({ "Newtonsoft.Json": "13.0.1", "Microsoft.EntityFrameworkCore": "10.0.1" }),
		"src/Api/OrderContext.cs": ORDER_CONTEXT,
	}
	expect(listCallSitesByPackage(snapshotFiles)).toEqual({
		"src/Common: Newtonsoft.Json 13.0.3": "JsonConvert.SerializeObject at src/Api/OrderWriter.cs:5",
		"src/Orders: Newtonsoft.Json 13.0.2": "",
		"src/Data: Newtonsoft.Json 13.0.1": "",
		"src/Data: Microsoft.EntityFrameworkCore 10.0.1": "DbContext at src/Api/OrderContext.cs:3",
	})
})

test("a use of a package that a declared one brings in binds to the declared one", () => {
	const snapshotFiles = {
		"Api.csproj": toProject({ "Microsoft.EntityFrameworkCore.SqlServer": "10.0.1", "Newtonsoft.Json": "13.0.3" }),
		"OrderContext.cs": ORDER_CONTEXT,
	}
	expect(listCallSitesByPackage(snapshotFiles)).toEqual({
		".: Microsoft.EntityFrameworkCore.SqlServer 10.0.1": "DbContext at OrderContext.cs:3",
		".: Newtonsoft.Json 13.0.3": "",
	})
})

test("a use of a declared package that can't be compared binds to no package that brings it in", () => {
	const mappingText = `<configuration><packageSources><add key="company" value="https://packages.kettle-works.example" /></packageSources>
<packageSourceMapping><packageSource key="company"><package pattern="Microsoft.EntityFrameworkCore" /></packageSource></packageSourceMapping></configuration>`
	const snapshotFiles = {
		// one project asks for a moving version, and the other one takes the package from a company's server
		"src/Api/Api.csproj": toProject({
			"Microsoft.EntityFrameworkCore": "10.*",
			"Microsoft.EntityFrameworkCore.SqlServer": "10.0.1",
		}),
		"src/Api/OrderContext.cs": ORDER_CONTEXT,
		"src/Jobs/Jobs.csproj": toProject({
			"Microsoft.EntityFrameworkCore": "10.0.1",
			"Microsoft.EntityFrameworkCore.SqlServer": "10.0.1",
		}),
		"src/Jobs/nuget.config": mappingText,
		"src/Jobs/OrderContext.cs": ORDER_CONTEXT,
	}
	expect(listCallSitesByPackage(snapshotFiles)).toEqual({
		"src/Api: Microsoft.EntityFrameworkCore.SqlServer 10.0.1": "",
		"src/Jobs: Microsoft.EntityFrameworkCore.SqlServer 10.0.1": "",
	})
})

test("of several packages that bring one in, the nearest one that was built with it has the use", () => {
	// Entity Framework and Microsoft's providers are built from one commit. the MySQL provider has one of its own
	const snapshotFiles = {
		"Api.csproj": toProject({
			"Pomelo.EntityFrameworkCore.MySql": "9.0.0",
			"Microsoft.EntityFrameworkCore.Sqlite": "9.0.1",
			"Microsoft.EntityFrameworkCore.SqlServer": "9.0.1",
		}),
		"OrderContext.cs": ORDER_CONTEXT,
	}
	expect(listCallSitesByPackage(snapshotFiles)).toEqual({
		".: Pomelo.EntityFrameworkCore.MySql 9.0.0": "",
		".: Microsoft.EntityFrameworkCore.Sqlite 9.0.1": "",
		".: Microsoft.EntityFrameworkCore.SqlServer 9.0.1": "DbContext at OrderContext.cs:3",
	})
})

test("the first by name of two equally near packages has the use, and only a package of the highest version counts", () => {
	const snapshotFiles = {
		"src/Api/Api.csproj": toProject({
			"Microsoft.EntityFrameworkCore.SqlServer": "10.0.1",
			"Microsoft.AspNetCore.Identity.EntityFrameworkCore": "10.0.1",
		}),
		"src/Api/OrderContext.cs": ORDER_CONTEXT,
		"src/Jobs/Jobs.csproj": toProject({
			"Microsoft.EntityFrameworkCore.InMemory": "8.0.1",
			"Microsoft.EntityFrameworkCore.SqlServer": "10.0.1",
		}),
		"src/Jobs/OrderContext.cs": ORDER_CONTEXT,
	}
	expect(listCallSitesByPackage(snapshotFiles)).toEqual({
		"src/Api: Microsoft.EntityFrameworkCore.SqlServer 10.0.1": "",
		"src/Api: Microsoft.AspNetCore.Identity.EntityFrameworkCore 10.0.1": "DbContext at src/Api/OrderContext.cs:3",
		"src/Jobs: Microsoft.EntityFrameworkCore.InMemory 8.0.1": "",
		"src/Jobs: Microsoft.EntityFrameworkCore.SqlServer 10.0.1": "DbContext at src/Jobs/OrderContext.cs:3",
	})
})

const BLOB_READER = `using Azure;
namespace Shop;
public class BlobReader
{
    public int Read(RequestFailedException failure) => failure.Status;
}
`

test("a use stays open if several packages bring its package in and none was built with it", () => {
	const snapshotFiles = {
		"Api.csproj": toProject({ "Azure.Storage.Blobs": "12.22.0", "Azure.Messaging.ServiceBus": "7.18.0" }),
		"BlobReader.cs": BLOB_READER,
	}
	expect(listCallSitesByPackage(snapshotFiles)).toEqual({
		".: Azure.Storage.Blobs 12.22.0": "incomplete",
		".: Azure.Messaging.ServiceBus 7.18.0": "incomplete",
	})
})

test("a use follows the packages that a package brings in over four steps", () => {
	const basketService = `using Grpc.Core;
namespace Shop;
public class BasketService
{
    public Exception Fail() => new RpcException(Status.DefaultCancelled);
}
`
	const snapshotFiles = { "Api.csproj": toProject({ "Grpc.AspNetCore": "2.71.0" }), "BasketService.cs": basketService }
	expect(listCallSitesByPackage(snapshotFiles)).toEqual({
		".: Grpc.AspNetCore 2.71.0": "Status.DefaultCancelled at BasketService.cs:5, RpcException at BasketService.cs:5",
	})
})

test("a lockfile says which declared package brings one in", () => {
	const lockedPackages = {
		"Azure.Storage.Blobs": { resolved: "12.22.0", dependencies: { "Azure.Storage.Common": "12.21.0" } },
		"Azure.Messaging.ServiceBus": { resolved: "7.18.0", dependencies: { "Azure.Core": "1.40.0" } },
		"Azure.Core": { type: "Transitive", resolved: "1.40.0" },
		"Azure.Storage.Common": { type: "Transitive", resolved: "12.21.0" },
	}
	const snapshotFiles = {
		"Api.csproj": toProject({ "Azure.Storage.Blobs": "12.22.0", "Azure.Messaging.ServiceBus": "7.18.0" }),
		"packages.lock.json": toNugetLockText({ "net8.0": lockedPackages }),
		"BlobReader.cs": BLOB_READER,
	}
	expect(listCallSitesByPackage(snapshotFiles)).toEqual({
		".: Azure.Storage.Blobs 12.22.0": "",
		".: Azure.Messaging.ServiceBus 7.18.0": "RequestFailedException.Status at BlobReader.cs:5",
	})
})

const TOKEN_READER = `using Azure.Identity;
namespace Shop;
public class TokenReader
{
    private readonly DefaultAzureCredential _credential = new DefaultAzureCredential();
}
`

test("a type that two packages ship binds to the declared one that brings the other in", () => {
	// Azure.Core ships the types of Azure.Identity in its newer versions
	const snapshotFiles = {
		"Api.csproj": toProject({ "Azure.Identity": "1.12.0", "Azure.Storage.Blobs": "12.22.0" }),
		"TokenReader.cs": TOKEN_READER,
	}
	expect(listCallSitesByPackage(snapshotFiles)).toEqual({
		".: Azure.Identity 1.12.0": "DefaultAzureCredential at TokenReader.cs:5",
		".: Azure.Storage.Blobs 12.22.0": "",
	})
})

// Serilog had the console sink itself in its first versions
const LOG_SETUP = `using Serilog;
namespace Shop;
public class LogSetup
{
    public object Create() => new LoggerConfiguration().WriteTo.Console().CreateLogger();
}
`

test("a name that two declared packages ship binds to the one that brings the other in", () => {
	const snapshotFiles = {
		"Api.csproj": toProject({ Serilog: "4.2.0", "Serilog.Sinks.Console": "6.0.0" }),
		"LogSetup.cs": LOG_SETUP,
	}
	expect(listCallSitesByPackage(snapshotFiles)).toEqual({
		".: Serilog 4.2.0":
			"LoggerConfiguration at LogSetup.cs:5, LoggerConfiguration.WriteTo at LogSetup.cs:5, LoggerConfiguration.CreateLogger at LogSetup.cs:5",
		".: Serilog.Sinks.Console 6.0.0": "Console at LogSetup.cs:5",
	})
})

test("a use that a package with no known version can have binds to no other package", () => {
	const snapshotFiles = {
		// the sink ships Console too and brings Serilog in
		"src/Api/Api.csproj": toProject({ Serilog: "4.2.0", "Serilog.Sinks.Console": "6.*" }),
		"src/Api/LogSetup.cs": LOG_SETUP,
		// the SQL Server provider brings Entity Framework in, and the MySQL provider was not built with it
		"src/Jobs/Jobs.csproj": toProject({
			"Microsoft.EntityFrameworkCore.SqlServer": "10.*",
			"Pomelo.EntityFrameworkCore.MySql": "9.0.0",
		}),
		"src/Jobs/OrderContext.cs": ORDER_CONTEXT,
		// a project that is nearer than the one with the known version
		"src/Web/Web.csproj": toProject({ "Microsoft.EntityFrameworkCore.SqlServer": "10.*" }, ["../Data/Data.csproj"]),
		"src/Web/OrderContext.cs": ORDER_CONTEXT,
		"src/Data/Data.csproj": toProject({ "Microsoft.EntityFrameworkCore.Sqlite": "9.0.1" }),
	}
	expect(listCallSitesByPackage(snapshotFiles)).toEqual({
		"src/Api: Serilog 4.2.0":
			"LoggerConfiguration at src/Api/LogSetup.cs:5, LoggerConfiguration.WriteTo at src/Api/LogSetup.cs:5, LoggerConfiguration.CreateLogger at src/Api/LogSetup.cs:5",
		"src/Jobs: Pomelo.EntityFrameworkCore.MySql 9.0.0": "incomplete",
		"src/Data: Microsoft.EntityFrameworkCore.Sqlite 9.0.1": "",
	})
})

test("a package that was built with the used one has the use beside a package with no known version", () => {
	const snapshotFiles = {
		"Api.csproj": toProject({
			"Microsoft.EntityFrameworkCore.SqlServer": "10.*",
			"Microsoft.EntityFrameworkCore.Sqlite": "9.0.1",
		}),
		"OrderContext.cs": ORDER_CONTEXT,
	}
	expect(listCallSitesByPackage(snapshotFiles)).toEqual({
		".: Microsoft.EntityFrameworkCore.Sqlite 9.0.1": "DbContext at OrderContext.cs:3",
	})
})

test("a name binds to neither of two declared packages if none brings the other in", () => {
	// linq2db has a ToListAsync beside the one of Entity Framework, which SqlServer brings in
	const orderReader = `using LinqToDB;
using LinqToDB.Async;
using Microsoft.EntityFrameworkCore;
namespace Shop;
public class OrderReader
{
    public object Read(IQueryable<string> orders) => orders.ToListAsync();
}
`
	const snapshotFiles = {
		"Api.csproj": toProject({ linq2db: "5.4.1", "Microsoft.EntityFrameworkCore.SqlServer": "9.0.1" }),
		"OrderReader.cs": orderReader,
	}
	expect(listCallSitesByPackage(snapshotFiles)).toEqual({
		".: linq2db 5.4.1": "incomplete",
		".: Microsoft.EntityFrameworkCore.SqlServer 9.0.1": "incomplete",
	})
})

const ORDER_LOG = `using Microsoft.Extensions.Logging;
namespace Shop;
public class OrderLog
{
    public void Write(ILogger logger) => logger.LogInformation("Order shipped");
}
`

test("a type of .NET binds only to a package that a project declares", () => {
	const snapshotFiles = {
		"src/Api/Api.csproj": toProject({ "Serilog.AspNetCore": "9.0.0" }),
		"src/Api/OrderLog.cs": ORDER_LOG,
		"src/Jobs/Jobs.csproj": toProject({ "Microsoft.Extensions.Logging.Abstractions": "9.0.0" }),
		"src/Jobs/OrderLog.cs": ORDER_LOG,
	}
	expect(listCallSitesByPackage(snapshotFiles)).toEqual({
		"src/Api: Serilog.AspNetCore 9.0.0": "",
		"src/Jobs: Microsoft.Extensions.Logging.Abstractions 9.0.0": "LogInformation at src/Jobs/OrderLog.cs:5",
	})
})

test("the uses of a package with unknown types are incomplete", () => {
	const snapshotFiles = { "Api.csproj": toProject({ "Acme.Kettles": "2.1.0", "Newtonsoft.Json": "13.0.3" }) }
	expect(listCallSitesByPackage(snapshotFiles)).toEqual({
		".: Acme.Kettles 2.1.0": "incomplete",
		".: Newtonsoft.Json 13.0.3": "",
	})
})

test("an unread file leaves the uses of its project and of the referenced projects incomplete", () => {
	const snapshotFiles = new Map(
		Object.entries({
			"src/Api/Api.csproj": toProject({ "Newtonsoft.Json": "13.0.3" }, ["../Data/Data.csproj"]),
			"src/Data/Data.csproj": toProject({ Dapper: "2.1.35" }),
			"src/Jobs/Jobs.csproj": toProject({ Dapper: "2.1.35" }),
			"src/Api/Orders.cs": "",
		}),
	)
	const packageUsage = { ...readTestSource(snapshotFiles, "upgrades"), unreadPaths: ["src/Api/Orders.cs"] }
	const { dependencies: packageDependencies, packageCoverageGaps } = readDependencies(snapshotFiles, packageUsage)
	expect(
		packageDependencies.map(({ workspace: workspaceFolder, isPackageCallCoverageIncomplete }) => [
			workspaceFolder,
			!!isPackageCallCoverageIncomplete,
		]),
	).toEqual([
		["src/Api", true],
		["src/Data", true],
		["src/Jobs", false],
	])
	expect(packageCoverageGaps).toEqual([
		{ filePath: "src/Api/Orders.cs", packageCoverageReason: "Couldn’t parse this file to check package usage." },
	])
})

test("a file with more uses than the reader lists marks only the NuGet packages of the later ones", () => {
	const snapshotFiles = new Map(
		Object.entries({
			"Api.csproj": toProject({ "Newtonsoft.Json": "13.0.3", Dapper: "2.1.35" }),
			"package.json": JSON.stringify({ dependencies: { dapper: "1.0.0" } }),
			"package-lock.json": JSON.stringify({ packages: { "node_modules/dapper": { version: "1.0.0" } } }),
			"Orders.cs": "",
		}),
	)
	const incompletePackages = [{ ecosystem: "nuget" as const, packageName: "dapper", filePath: "Orders.cs" }]
	const { dependencies: packageDependencies } = readDependencies(snapshotFiles, {
		...readTestSource(snapshotFiles, "upgrades"),
		incompletePackages,
	})
	expect(
		packageDependencies.map(({ ecosystem: packageEcosystem, packageName, isPackageCallCoverageIncomplete }) => [
			`${packageEcosystem ?? "npm"} ${packageName}`,
			!!isPackageCallCoverageIncomplete,
		]),
	).toEqual([
		["npm dapper", false],
		["nuget Newtonsoft.Json", false],
		["nuget Dapper", true],
	])
})
