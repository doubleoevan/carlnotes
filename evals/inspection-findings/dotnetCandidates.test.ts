// the clinic fixture's unpaid check. the planted candidates of Performance, Security and Quality hold with no request,
// and a planted line or a control that changes fails the check before any model call
import { expect, test } from "bun:test"
import { checkClinicCandidates } from "./dotnetCandidates"
import { fixtureReadPlan } from "./inspectionEvalPolicy"
import { listChangedPaths, refuseRequests } from "./inspectionEvalTestFixtures"
import { loadNamedFixture } from "./inspectionFixtures"

// the source folders of the app and of the project that it references, and the class of that project that the pair changes
const API_FOLDER = "src/ClinicScheduling.Api"
const DOMAIN_FOLDER = "src/ClinicScheduling.Domain"
const PAID_INVOICES_PATH = `${DOMAIN_FOLDER}/Billing/PaidInvoices.cs`

// one text of one file to change, and the error that the check throws for it
type RefusedChange = { filePath: string; originalText: string; changedText: string; errorText: string }

async function expectRefusedChange({ filePath, originalText, changedText, errorText }: RefusedChange): Promise<void> {
	// require the text that the test changes
	refuseRequests()
	const clinicFixture = await loadNamedFixture("clinic-scheduling")
	const fileText = clinicFixture.snapshotFiles.get(filePath) ?? ""
	expect(fileText).toContain(originalText)

	// run the check with that one file changed
	const changedFiles = new Map([[filePath, fileText.replace(originalText, changedText)]])
	await expect(checkClinicCandidates(clinicFixture, changedFiles)).rejects.toThrow(errorText)
}

test("the clinic fixture holds every planted candidate and no candidate on a control", async () => {
	const fetchSpy = refuseRequests()
	await checkClinicCandidates(await loadNamedFixture("clinic-scheduling"))
	expect(fetchSpy).not.toHaveBeenCalled()
})

// each planted issue needs a name that its own file does not declare
test.each<[string, RefusedChange]>([
	[
		"a global using",
		{
			filePath: `${API_FOLDER}/GlobalUsings.cs`,
			originalText: "global using ClinicScheduling.Domain.Queries;",
			changedText: "",
			errorText: "Missing clinic candidate for nPlusOneQuery in DaySheet.BuildPatientRowsAsync",
		},
	],
	[
		"an implicit using",
		{
			filePath: "Directory.Build.props",
			originalText: "<ImplicitUsings>enable</ImplicitUsings>",
			changedText: "<ImplicitUsings>disable</ImplicitUsings>",
			errorText: "Missing clinic candidate for nPlusOneQuery in DaySheet.BuildPatientRowsAsync",
		},
	],
	[
		"the other part of a partial class",
		{
			filePath: `${API_FOLDER}/Controllers/AppointmentsController.cs`,
			originalText: "public partial class AppointmentsController(",
			changedText: "public partial class BookingsController(",
			errorText: "Missing clinic candidate for synchronousIoOnHotPath in AppointmentsController.CheckCover",
		},
	],
	[
		"a project reference",
		{
			filePath: `${API_FOLDER}/ClinicScheduling.Api.csproj`,
			originalText: '<ProjectReference Include="..\\ClinicScheduling.Domain\\ClinicScheduling.Domain.csproj" />',
			changedText: "",
			errorText: "Missing clinic candidate for nPlusOneQuery in DaySheet.BuildPatientRowsAsync",
		},
	],
])("a planted issue is missing without %s", async (_missingPart, refusedChange) => {
	await expectRefusedChange(refusedChange)
})

test.each<[string, RefusedChange]>([
	[
		"a room's query that no longer includes the practitioner",
		{
			filePath: `${DOMAIN_FOLDER}/Queries/AppointmentQueries.cs`,
			originalText: ".Include(appointment => appointment.Practitioner)",
			changedText: "",
			errorText: "Unexpected clinic candidate at DaySheet.BuildRoomRowsAsync",
		},
	],
	[
		"a page with no limit",
		{
			filePath: PAID_INVOICES_PATH,
			originalText: ".Take(PageRows)",
			changedText: "",
			errorText: "Unexpected clinic candidate at PaidInvoices.ListPaidAfterAsync",
		},
	],
	[
		"a fan-out that waits for no place",
		{
			filePath: `${API_FOLDER}/Services/ReminderSender.cs`,
			originalText: "await places.WaitAsync(cancellationToken);",
			changedText: "",
			errorText: "Unexpected clinic candidate at ReminderSender.SendClosuresAsync",
		},
	],
	[
		"a client of its own in place of the factory's",
		{
			filePath: `${API_FOLDER}/Controllers/TravelController.cs`,
			originalText: 'httpClientFactory.CreateClient("routes")',
			changedText: "new HttpClient()",
			errorText: "Unexpected clinic candidate at TravelController.EstimateTransit",
		},
	],
	[
		"a third job server",
		{
			filePath: `${API_FOLDER}/Startup/JobServers.cs`,
			originalText: "return services.AddHostedService<QueueWatch>();",
			changedText: "services.AddHangfireServer();\n        return services.AddHostedService<QueueWatch>();",
			errorText: "Unexpected clinic worker registrations",
		},
	],
	[
		"a printer status from a caller",
		{
			filePath: `${API_FOLDER}/Services/LetterPrinter.cs`,
			originalText:
				'IsRunningAsync(CancellationToken cancellationToken)\n    {\n        using var status = Process.Start("lpstat", "-r");',
			changedText:
				'IsRunningAsync(string options, CancellationToken cancellationToken)\n    {\n        using var status = Process.Start("lpstat", options);',
			errorText: "Unexpected clinic security candidates",
		},
	],
	[
		"a flatter fee",
		{
			filePath: `${DOMAIN_FOLDER}/Billing/FeeCalculator.cs`,
			originalText: "if (!isChild)",
			changedText: "",
			errorText: "Unexpected clinic quality candidates",
		},
	],
])("%s fails the clinic check", async (_changeText, refusedChange) => {
	await expectRefusedChange(refusedChange)
})

test("the clinic pair reads the changed class of the domain project, its entity and its caller in the app", async () => {
	refuseRequests()
	const clinicFixture = await loadNamedFixture("clinic-scheduling")
	const { decision: readDecision, predecessor: predecessorFiles } = await fixtureReadPlan(
		"clinic-scheduling",
		clinicFixture.snapshotFiles,
		"performance",
	)
	expect(readDecision.mode).toBe("incremental")
	expect(readDecision.paths.toSorted()).toEqual([
		`${API_FOLDER}/Controllers/ExportsController.cs`,
		`${DOMAIN_FOLDER}/Billing/Invoice.cs`,
		PAID_INVOICES_PATH,
	])

	// the two revisions differ in that class alone. the changed read plants its candidate
	expect(listChangedPaths(clinicFixture.snapshotFiles, predecessorFiles)).toEqual([PAID_INVOICES_PATH])
	const predecessorCheck = checkClinicCandidates({ ...clinicFixture, snapshotFiles: predecessorFiles })
	await expect(predecessorCheck).rejects.toThrow("Missing clinic candidate for unboundedQuery in PaidInvoices")
})
