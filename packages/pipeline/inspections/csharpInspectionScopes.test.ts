// check which C# files and .NET pages a subject reads: the files that hold its operations, the files that limit them and
// the files that draw a page or a screen
import { expect, test } from "bun:test"
import type { InspectionSubject } from "@carlnotes/contracts/inspections"
import { listSubjectPaths } from "./sourceReadTestFixtures"

test("C# operations keep their files in scope under the names that only .NET gives them", () => {
	const operationsBySubject: [InspectionSubject, string][] = [
		["databaseQueries", "class OrderStore(ShopDbContext context) { }"],
		["databaseQueries", "class OrderList(IOrderRepository orders) { }"],
		["databaseQueries", "_session.Load(id);"],
		["databaseQueries", "var find = EF.CompileAsyncQuery((ShopDbContext shop, int id) => shop.Orders.Find(id));"],
		["aiCalls", "using Microsoft.SemanticKernel;"],
		["aiCalls", "class Coach(AzureOpenAIClient client) { }"],
		["capacityAndDeploys", "endpoint.PrefetchCount = 16;"],
		["capacityAndDeploys", "class Closing(IHostApplicationLifetime lifetime) { }"],
		["concurrencyAndJobs", "lock (gate) { total++; }"],
		["concurrencyAndJobs", "SemaphoreSlim slots = new(4);"],
		["concurrencyAndJobs", "var orders = Channel.CreateUnbounded<Order>();"],
		["injection", "Process.Start(command);"],
		["injection", "MarkupString bio = new(text);"],
		["cryptography", "Aes aes = Aes.Create();"],
		["cryptography", "handler.ServerCertificateCustomValidationCallback = (_, _, _, _) => true;"],
		["configuration", "app.UseDeveloperExceptionPage();"],
	]
	for (const [inspectionSubject, operationText] of operationsBySubject) {
		// the same words in a TypeScript file change no scope, and a file with no operation stays out
		const snapshotFiles = new Map([
			["Run.cs", `${operationText}\n`],
			["src/run.ts", `${operationText}\n`],
			["src/Total.cs", "class Total { int Add(int first, int second) => first + second; }\n"],
		])
		expect({ operation: operationText, paths: listSubjectPaths(inspectionSubject, snapshotFiles) }).toEqual({
			operation: operationText,
			paths: ["Run.cs"],
		})
	}
})

test("ordinary C# code gives a subject with its own operations no file", () => {
	// `System` is a namespace here and no shell, `_chat` is a field, and `foreach` starts no parallel work
	const snapshotFiles = new Map([
		[
			"src/Services/Inbox.cs",
			`using System.Text;
namespace Acme.Services;

public class Inbox(Chat chat)
{
    private readonly Chat _chat = chat;

    public int Count(IEnumerable<string> items)
    {
        foreach (var item in items)
        {
            _chat.Messages(item);
        }
        return System.Math.Max(0, _chat.Total());
    }

    public IEnumerable<string> Dates(IEnumerable<DateTime> days) => days.Select(day => day.ToString("yyyy-MM-dd"));
}
`,
		],
	])
	for (const inspectionSubject of [
		"databaseQueries",
		"aiCalls",
		"injection",
		"cryptography",
		"concurrencyAndJobs",
	] as const) {
		expect(listSubjectPaths(inspectionSubject, snapshotFiles)).toEqual([])
	}
})

test("a C# file that sets a limit joins the files of the operation that it limits", () => {
	const snapshotFiles = new Map([
		["src/Services/Coach.cs", "using OpenAI.Chat;\nclass Coach(ChatClient chat) { }\n"],
		["src/Services/ResilienceOptions.cs", "record ResilienceOptions(int Attempts = 3);\n"],
		["src/Services/CultureProvider.cs", "class CultureProvider { }\n"],
		["src/Workers/OrderLoop.cs", "class OrderLoop { }\n"],
		["src/Workflows/OrderSteps.cs", "class OrderSteps { }\n"],
		["src/Orders/Order.cs", "class Order { }\n"],
		["src/appsettings.json", '{"Hangfire": {"WorkerCount": 4}}\n'],
	])
	expect(listSubjectPaths("aiCalls", snapshotFiles)).toEqual([
		"src/Services/Coach.cs",
		"src/Services/ResilienceOptions.cs",
	])
	expect(listSubjectPaths("capacityAndDeploys", snapshotFiles)).toEqual([
		"src/Workers/OrderLoop.cs",
		"src/appsettings.json",
	])
})

test.each<[string, string]>([
	["src/Shop/Pages/Orders.cshtml", "@page\n<h1>Orders</h1>\n"],
	["src/Shop/Components/Cart.razor", "<h1>Cart</h1>\n"],
	["src/Shop/Orders.aspx", '<%@ Page Language="C#" %>\n<h1>Orders</h1>\n'],
	["src/Shop/MainWindow.xaml", "<Window />\n"],
	["src/Shop/MainWindow.axaml", "<Window />\n"],
	["src/Shop/Pages/Orders.cshtml.cs", "class OrdersModel { }\n"],
	["src/Shop/Shell.cs", "using System.Windows;\nclass Shell : Window { }\n"],
	["src/Shop/MainForm.cs", "class MainForm : Form { MainForm() { InitializeComponent(); } }\n"],
	["src/Shop/Badge.cs", "using Microsoft.AspNetCore.Components;\nclass Badge : ComponentBase { }\n"],
	["src/Shop/Pages/Total.cs", 'class Total { string Page = "<html><script></script></html>"; }\n'],
])("a .NET file that draws a page or a window is frontend code: %s", (filePath, fileText) => {
	const snapshotFiles = new Map([
		[filePath, fileText],
		["src/Shop/Orders/Order.cs", "class Order { }\n"],
	])
	expect(listSubjectPaths("frontendRenderingAndBundle", snapshotFiles)).toEqual([filePath])
})

const MAIL_AND_ERROR_FILES: [string, string][] = [
	["src/Api/Views/Emails/OrderShipped.cshtml", "<p>Your order is on its way.</p>\n"],
	["src/Api/MailTemplates/Invoice.razor", "<p>Your invoice</p>\n"],
	["src/Api/Views/_ViewImports.cshtml", "@using Acme.Orders\n"],
	["src/Api/Pages/Error.cshtml", "@page\n<h1>Something failed</h1>\n"],
	["src/Api/Pages/Error.cshtml.cs", "class ErrorModel { }\n"],
]

test.each<[string, [string, string][]]>([
	[
		"an API with folders that sound like a frontend",
		[
			["src/Web/OrderController.cs", "namespace Acme.Web;\nclass OrderController { }\n"],
			["src/Client/OrderClient.cs", "namespace Acme.Client;\nclass OrderClient { }\n"],
			["src/Web/appsettings.json", "{}\n"],
		],
	],
	["mail templates and error pages alone", MAIL_AND_ERROR_FILES],
])("a .NET project with no screen has no frontend file: %s", (_name, fileEntries) => {
	expect(listSubjectPaths("frontendRenderingAndBundle", new Map(fileEntries))).toEqual([])
})

test("one page brings in the mail templates and the error pages beside it", () => {
	const snapshotFiles = new Map([...MAIL_AND_ERROR_FILES, ["src/Api/Pages/Index.cshtml", "@page\n<h1>Orders</h1>\n"]])
	expect(listSubjectPaths("frontendRenderingAndBundle", snapshotFiles)).toEqual([...snapshotFiles.keys()].sort())
})

test("a page of ASP.NET holds its operations in its markup", () => {
	const snapshotFiles = new Map([
		["src/Pages/Bio.cshtml", "@model BioModel\n@Html.Raw(Model.Bio)\n"],
		["src/Pages/Name.cshtml", "@model NameModel\n@Html.DisplayFor(model => model.Name)\n"],
		["src/Components/Orders.razor", "@inject ShopDbContext Context\n<h1>Orders</h1>\n"],
	])
	expect(listSubjectPaths("injection", snapshotFiles)).toEqual(["src/Pages/Bio.cshtml"])
	expect(listSubjectPaths("databaseQueries", snapshotFiles)).toEqual(["src/Components/Orders.razor"])
})
