// what an incremental read follows between C# files: the types that they use, the parts of a type, the calls and the
// usings that a whole project shares. the source reader maps every file of these tests
import { expect, test } from "bun:test"
import type { InspectionKind } from "@carlnotes/contracts/enums"
import { expandPerformanceReadPaths } from "./inspectionReadDependencies"
import {
	findStoredFile,
	listPathsSelectedForChange,
	listSelectedPaths,
	readTestSource,
	selectFilesOfKind,
} from "./sourceReadTestFixtures"

// a web project with the C# files of a test. a large file keeps a change small beside the snapshot
function toProjectFiles(csharpTextsByPath: Record<string, string>): Map<string, string> {
	return new Map([
		["src/Clinic.csproj", '<Project Sdk="Microsoft.NET.Sdk.Web" />\n'],
		["scripts/catalog.ts", `export const catalog = "${"x".repeat(100_000)}"\n`],
		...Object.entries(csharpTextsByPath).map(([filePath, csharpText]) => [filePath, `${csharpText}\n`] as const),
	])
}

// a service, a controller that reaches it through a using, a class of its own namespace that needs none and a class
// that has nothing to do with the three
const SERVICE_PATH = "src/VisitService.cs"
const CONTROLLER_PATH = "src/VisitController.cs"
const REMINDERS_PATH = "src/Reminders.cs"
const VISIT_FILES = {
	[SERVICE_PATH]: "namespace Acme.Visits;\npublic class VisitService { public int Count(int doctorId) => doctorId; }",
	[CONTROLLER_PATH]:
		"using Acme.Visits;\nnamespace Acme.Web;\npublic class VisitController(VisitService visits) { public int Show(int id) => visits.Count(id); }",
	[REMINDERS_PATH]:
		"namespace Acme.Visits;\npublic class Reminders(VisitService visits) { public int Due() => visits.Count(7); }",
	"src/PriceList.cs": "namespace Acme.Visits;\npublic class PriceList { }",
}

test("a changed class brings in the files that use it, with and without a using", () => {
	expect(listPathsSelectedForChange(toProjectFiles(VISIT_FILES), SERVICE_PATH)).toEqual([
		REMINDERS_PATH,
		CONTROLLER_PATH,
		SERVICE_PATH,
	])
})

test("a changed part of a type brings in the other part and a file that calls a method of that part", () => {
	const snapshotFiles = toProjectFiles({
		"src/Visit.cs": "namespace Acme;\npublic partial class Visit { public int Id { get; set; } }",
		"src/Visit.Billing.cs": "namespace Acme;\npublic partial class Visit { public int ToPrice() => 80; }",
		"src/Report.cs": "namespace Acme;\npublic class Report { public int Sum(Visit visit) => visit.ToPrice(); }",
	})
	expect(listPathsSelectedForChange(snapshotFiles, "src/Visit.cs")).toEqual([
		"src/Report.cs",
		"src/Visit.Billing.cs",
		"src/Visit.cs",
	])
})

test("a changed base class brings in a file that calls its method on a class below it", () => {
	const snapshotFiles = toProjectFiles({
		"src/BaseService.cs": "namespace Acme;\npublic class BaseService { public void Log(string text) { } }",
		"src/DoctorService.cs": "namespace Acme;\npublic class DoctorService : BaseService { }",
		"src/VisitService.cs": "namespace Acme;\npublic class VisitService : DoctorService { }",
		"src/Report.cs":
			'namespace Acme;\npublic class Report { public void Run(VisitService visits) => visits.Log("run"); }',
	})
	expect(listPathsSelectedForChange(snapshotFiles, "src/BaseService.cs")).toContain("src/Report.cs")
})

// a namespace that a project's global using brings in, with the files that take a name through it
const USINGS_PATH = "src/GlobalUsings.cs"
const INVOICE_PATH = "src/Billing/Invoice.cs"
const INVOICE_SERVICE_PATH = "src/InvoiceService.cs"
const PAYMENT_SERVICE_PATH = "src/PaymentService.cs"
const BILLING_FILES = {
	[USINGS_PATH]: "global using Acme.Billing;",
	[INVOICE_PATH]: "namespace Acme.Billing;\npublic class Invoice { public int Total { get; set; } }",
	"src/Billing/Payment.cs": "namespace Acme.Billing;\npublic class Payment { public int Amount { get; set; } }",
	[INVOICE_SERVICE_PATH]:
		"namespace Acme;\npublic class InvoiceService { public int Sum(Invoice invoice) => invoice.Total; }",
	[PAYMENT_SERVICE_PATH]:
		"namespace Acme;\npublic class PaymentService { public int Sum(Payment payment) => payment.Amount; }",
}

test("a changed global using brings in the files that take a name through it and no other file of a large project", () => {
	const otherFiles = Object.fromEntries(
		Array.from({ length: 200 }, (_, fileIndex) => [
			`src/Rooms/Room${fileIndex}.cs`,
			`namespace Acme.Rooms;\npublic class Room${fileIndex} { public int Beds { get; set; } }`,
		]),
	)
	const snapshotFiles = toProjectFiles({ ...BILLING_FILES, ...otherFiles })
	expect(listPathsSelectedForChange(snapshotFiles, USINGS_PATH)).toEqual([
		USINGS_PATH,
		INVOICE_SERVICE_PATH,
		PAYMENT_SERVICE_PATH,
	])
})

test("a changed type behind a global using brings in its user and no user of another type of the namespace", () => {
	expect(listPathsSelectedForChange(toProjectFiles(BILLING_FILES), INVOICE_PATH)).toEqual([
		INVOICE_PATH,
		INVOICE_SERVICE_PATH,
	])
})

// a class behind a global alias, and a service that calls it by the alias in two places
const SCHEDULE_PATH = "src/Schedules/VisitSchedule.cs"
const ALIAS_FILES = toProjectFiles({
	[USINGS_PATH]: "global using Plan = Acme.Schedules.VisitSchedule;",
	[SCHEDULE_PATH]:
		"namespace Acme.Schedules;\npublic class VisitSchedule { public static int Create(int hour) => hour; }",
	[SERVICE_PATH]:
		"namespace Acme;\npublic class VisitService { public int Book() => Plan.Create(8) + Plan.Create(9); }",
})

test("a changed class behind a global alias brings in the alias and the file that calls through it", () => {
	expect(listPathsSelectedForChange(ALIAS_FILES, SCHEDULE_PATH)).toEqual([USINGS_PATH, SCHEDULE_PATH, SERVICE_PATH])
})

test("the baseline stores a call through a global alias once, and no direct call", () => {
	expect(findStoredFile(ALIAS_FILES, SERVICE_PATH)?.calls).toEqual([{ name: "Create", path: USINGS_PATH }])

	// a call through a using and a call inside the namespace are stored as references alone
	const visitFiles = toProjectFiles(VISIT_FILES)
	expect(findStoredFile(visitFiles, CONTROLLER_PATH)).toMatchObject({ references: [SERVICE_PATH], calls: [] })
	expect(findStoredFile(visitFiles, REMINDERS_PATH)).toMatchObject({ references: [SERVICE_PATH], calls: [] })
})

test("a changed class behind a page brings in the page", () => {
	const snapshotFiles = toProjectFiles({
		"src/Pages/Index.cshtml.cs": 'namespace Acme.Pages;\npublic class IndexModel { public string Title => "Visits"; }',
	}).set("src/Pages/Index.cshtml", "@page\n@model IndexModel\n<h1>@Model.Title</h1>\n")
	expect(listPathsSelectedForChange(snapshotFiles, "src/Pages/Index.cshtml.cs")).toEqual([
		"src/Pages/Index.cshtml",
		"src/Pages/Index.cshtml.cs",
	])
})

test("a deleted or renamed type brings in the unchanged files that used it at the last read", () => {
	const previousFiles = toProjectFiles(VISIT_FILES)

	// the class gets another name in its file
	const renamedClassText = previousFiles.get(SERVICE_PATH)?.replace("class VisitService", "class VisitDesk") ?? ""
	const filesAfterClassRename = new Map(previousFiles).set(SERVICE_PATH, renamedClassText)
	expect(listSelectedPaths({ previousFiles, currentFiles: filesAfterClassRename })).toEqual([
		REMINDERS_PATH,
		CONTROLLER_PATH,
		SERVICE_PATH,
	])

	// the file is deleted, or it moves with the class
	const filesAfterDeletion = new Map(previousFiles)
	filesAfterDeletion.delete(SERVICE_PATH)
	expect(listSelectedPaths({ previousFiles, currentFiles: filesAfterDeletion })).toEqual([
		REMINDERS_PATH,
		CONTROLLER_PATH,
	])
	const filesAfterMove = new Map(filesAfterDeletion).set("src/VisitDesk.cs", renamedClassText)
	expect(listSelectedPaths({ previousFiles, currentFiles: filesAfterMove })).toEqual([
		REMINDERS_PATH,
		CONTROLLER_PATH,
		"src/VisitDesk.cs",
	])
})

test("a changed class behind an interface brings in the interface and the registration, and not the caller", () => {
	const snapshotFiles = toProjectFiles({
		"src/IVisitService.cs": "namespace Acme;\npublic interface IVisitService { int Count(int doctorId); }",
		[SERVICE_PATH]:
			"namespace Acme;\npublic class VisitService : IVisitService { public int Count(int doctorId) => 7; }",
		[CONTROLLER_PATH]:
			"namespace Acme;\npublic class VisitController(IVisitService visits) { public int Show(int id) => visits.Count(id); }",
		"src/Program.cs":
			"using Acme;\nvar builder = WebApplication.CreateBuilder(args);\nbuilder.Services.AddScoped<IVisitService, VisitService>();\nbuilder.Build().Run();",
	})
	expect(listPathsSelectedForChange(snapshotFiles, SERVICE_PATH)).toEqual([
		"src/IVisitService.cs",
		"src/Program.cs",
		SERVICE_PATH,
	])
})

test("a changed query behind an interface brings the loop that runs it into a Performance read", () => {
	const reportPath = "src/Report.cs"
	const snapshotFiles = toProjectFiles({
		"src/IDoctorFinder.cs": "namespace Acme;\npublic interface IDoctorFinder { Doctor? Find(int id); }",
		"src/ClinicContext.cs":
			"using Microsoft.EntityFrameworkCore;\nnamespace Acme;\npublic class Doctor { public int Id { get; set; } }\npublic class ClinicContext : DbContext { public DbSet<Doctor> Doctors { get; set; } }",
		"src/DoctorFinder.cs":
			"namespace Acme;\npublic class DoctorFinder(ClinicContext context) : IDoctorFinder {\n    public Doctor? Find(int id) => context.Doctors.First(doctor => doctor.Id == id);\n}",
		[reportPath]:
			"namespace Acme;\npublic class Report(IDoctorFinder doctors) {\n    public void Run(int[] ids) {\n        foreach (var id in ids) { doctors.Find(id); }\n    }\n}",
	})

	// the reader names the query of the class behind the interface
	const sourceRead = readTestSource(snapshotFiles)
	expect(sourceRead.candidates).toContainEqual(
		expect.objectContaining({ path: reportPath, line: 4, checkName: "loopQuery", queryPath: "src/DoctorFinder.cs" }),
	)

	// the change of the class selects the loop
	const readDecision = { paths: ["src/DoctorFinder.cs"], removed: [], remainingBytes: 5000 }
	expect(expandPerformanceReadPaths(snapshotFiles, sourceRead, undefined, readDecision)).toContain(reportPath)
})

test("a Performance read leaves out a test that calls a changed class, and a Quality read selects the test", () => {
	const testPath = "tests/Clinic.Tests/VisitServiceTests.cs"
	const snapshotFiles = toProjectFiles({
		...VISIT_FILES,
		"tests/Clinic.Tests/Clinic.Tests.csproj":
			'<Project Sdk="Microsoft.NET.Sdk"><ItemGroup><ProjectReference Include="../../src/Clinic.csproj" /></ItemGroup></Project>',
		[testPath]:
			"using Acme.Visits;\nnamespace Acme.Tests;\npublic class VisitServiceTests { public int Counts() => new VisitService().Count(7); }",
	})

	// each kind reads the files that it selects from the tree
	const listPathsOfKind = (inspectionKind: InspectionKind): string[] =>
		listPathsSelectedForChange(selectFilesOfKind(snapshotFiles, inspectionKind), SERVICE_PATH)

	// Performance selects no test, so its map has no entry that a wider read could add
	expect(listPathsOfKind("performance")).toEqual([REMINDERS_PATH, CONTROLLER_PATH, SERVICE_PATH])
	expect(listPathsOfKind("quality")).toEqual([REMINDERS_PATH, CONTROLLER_PATH, SERVICE_PATH, testPath])
})
