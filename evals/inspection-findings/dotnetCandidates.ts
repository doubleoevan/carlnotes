import { readSnapshotSource } from "@carlnotes/pipeline/inspections/readAvailableSource"
import type { InspectionFixture } from "./inspectionFixtures"
import { checkLabelledCandidates, type ExpectedCandidate } from "./labelledCandidates"
import { checkSecurityAndQualityCandidates, replaceFiles } from "./securityAndQualityCandidates"

// the source folders of the app and of the project that it references
const API_FOLDER = "src/ClinicScheduling.Api"
const DOMAIN_FOLDER = "src/ClinicScheduling.Domain"

// the candidate of each planted Performance label by the symbol that the label names
const EXPECTED_CANDIDATES = new Map<string, ExpectedCandidate>([
	["DaySheet.BuildPatientRowsAsync", ["databaseQueries", "loopQuery", 15]],
	["WaitingRoom.BuildPractitionerRowsAsync", ["databaseQueries", "loopQuery", 21]],
	["PaidInvoices.ListPaidAsync", ["databaseQueries", "unboundedRead", 16]],
	["ReminderSender.SendRemindersAsync", ["concurrencyAndJobs", "unboundedRead", 12]],
	["AppointmentsController.CheckCover", ["hotPathIo", "blockingRequest", 11]],
	["TravelController.EstimateDrive", ["hotPathIo", "blockingRequest", 14]],
	["VisitSummaries.SummarizeVisitAsync", ["aiCalls", "modelCall", 14]],
])

// the registrations of the two job servers and of the service that watches their queues. they plant no issue, because
// each queue has workers of its own
const EXPECTED_WORKER_TEXTS = [11, 17, 24].map(
	(lineNumber) => `${API_FOLDER}/Startup/JobServers.cs:${lineNumber} capacityAndDeploys workerQueue`,
)

// every static candidate of the two kinds that no paid suite grades. a Security sink takes a changing value. the fixed
// file, address and command, the query with a parameter and the encoded text beside the sinks have no candidate
const EXPECTED_CANDIDATE_TEXTS = {
	security: [
		`${API_FOLDER}/Controllers/DocumentsController.cs:16 fileSystemPath`,
		`${API_FOLDER}/Pages/Patients/Notes.cshtml:9 rawHtml`,
		`${API_FOLDER}/Services/CalendarFeeds.cs:8 requestUrl`,
		`${API_FOLDER}/Services/LetterPrinter.cs:10 shellCommand`,
		`${API_FOLDER}/Services/PatientSearch.cs:13 rawQuery`,
	],
	quality: [`${DOMAIN_FOLDER}/Billing/FeeCalculator.cs:14 functionStructure`],
}

/**
 * Checks that the clinic fixture has every planted candidate and no candidate on a control, with no model call.
 */
export async function checkClinicCandidates(
	clinicFixture: InspectionFixture,
	// a changed file replaces the fixture's file of the same path, so a test can show what the check refuses
	changedFiles: Map<string, string> = new Map(),
): Promise<void> {
	const clinicFiles = replaceFiles(clinicFixture.snapshotFiles, changedFiles)
	await checkLabelledCandidates(
		{ labels: clinicFixture.labels, snapshotFiles: clinicFiles },
		{ shortFixtureName: "clinic", cleanSymbolCount: 7, expectedCandidates: EXPECTED_CANDIDATES },
	)

	// check the worker registrations, which have no label
	const sourceRead = await readSnapshotSource({ snapshotFiles: clinicFiles, inspectionKind: "performance" })
	const workerTexts = sourceRead.candidates
		.filter(({ checkName }) => checkName === "workerQueue")
		.map(({ path, line, subject, checkName }) => `${path}:${line} ${subject} ${checkName}`)
	if (workerTexts.join("\n") !== EXPECTED_WORKER_TEXTS.join("\n")) {
		throw new Error(`Unexpected clinic worker registrations: ${workerTexts.join(", ")}`)
	}

	// check the two kinds that have no labels
	await checkSecurityAndQualityCandidates({
		fixtureName: "clinic-scheduling",
		shortFixtureName: "clinic",
		expectedCandidateTexts: EXPECTED_CANDIDATE_TEXTS,
		changedFiles,
	})
}
