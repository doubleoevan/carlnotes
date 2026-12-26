import { MODULE_SYMBOL_NAME } from "@carlnotes/contracts/inspectionFindings"
import { readSnapshotSource } from "@carlnotes/pipeline/inspections/readAvailableSource"
import type { InspectionFixture } from "./inspectionFixtures"
import { checkLabelledCandidates, type ExpectedCandidate } from "./labelledCandidates"
import { checkSecurityAndQualityCandidates, replaceFiles } from "./securityAndQualityCandidates"

// the candidate of each planted Performance label by the symbol that the label names. a template has no symbols, and a
// serializer's block belongs to its class
const EXPECTED_CANDIDATES = new Map<string, ExpectedCandidate>([
	["RentalReport.build_rental_rows", ["databaseQueries", "loopQuery", 12]],
	["StationBoard.build_bike_rows", ["databaseQueries", "loopQuery", 12]],
	["StationBoard.build_repair_rows", ["databaseQueries", "loopQuery", 25]],
	["RentalBlueprint", ["databaseQueries", "loopQuery", 5]],
	[MODULE_SYMBOL_NAME, ["databaseQueries", "loopQuery", 6]],
	["Rateable.count_stars", ["databaseQueries", "unboundedRead", 15]],
	["InvoiceExport.write_paid_invoices", ["databaseQueries", "unboundedRead", 7]],
	["Vendor::PartPrices.refresh_vendors", ["concurrencyAndJobs", "unboundedRead", 13]],
	["RentalsController.finish", ["hotPathIo", "blockingRequest", 11]],
	["WeatherController.show", ["hotPathIo", "blockingRequest", 3]],
])

// the jobs and the tasks of the schedule. they plant no issue, because the slow queue has a process of its own
const EXPECTED_WORKER_TEXTS = [
	"app/jobs/check_webhook_job.rb:2",
	"app/jobs/notify_workshop_job.rb:2",
	"app/jobs/refresh_forecasts_job.rb:2",
	"app/jobs/refresh_part_prices_job.rb:2",
	"app/jobs/resize_photo_job.rb:2",
	"config/schedule.rb:1",
	"config/schedule.rb:5",
	"config/schedule.rb:9",
	"config/schedule.rb:13",
]

// every static candidate of the two kinds that no paid suite grades. a Security sink takes a value that can change. the
// literal address, command and query, the path built from a number and the escaped output beside the sinks have none
const EXPECTED_CANDIDATE_TEXTS = {
	security: [
		"app/jobs/check_webhook_job.rb:8 requestUrl",
		"app/jobs/resize_photo_job.rb:13 shellCommand",
		"app/jobs/resize_photo_job.rb:9 fileSystemPath",
		"app/services/bike_search.rb:9 rawQuery",
		"app/views/tours/show.html.erb:6 rawHtml",
	],
	quality: ["app/services/price_calculator.rb:8 functionStructure"],
}

/**
 * Checks that the bike fixture has every planted candidate and no candidate on a control, with no model call.
 */
export async function checkBikeCandidates(
	bikeFixture: InspectionFixture,
	// a changed file replaces the fixture's file of the same path, so a test can show what the check refuses
	changedFiles: Map<string, string> = new Map(),
): Promise<void> {
	const bikeFiles = replaceFiles(bikeFixture.snapshotFiles, changedFiles)
	await checkLabelledCandidates(
		{ labels: bikeFixture.labels, snapshotFiles: bikeFiles },
		{ shortFixtureName: "bike", cleanSymbolCount: 10, expectedCandidates: EXPECTED_CANDIDATES },
	)

	// check the jobs and the scheduled tasks, which have no label
	const sourceRead = await readSnapshotSource({ snapshotFiles: bikeFiles, inspectionKind: "performance" })
	const workerTexts = sourceRead.candidates
		.filter(({ checkName }) => checkName === "workerQueue")
		.map(({ path, line }) => `${path}:${line}`)
	if (workerTexts.join("\n") !== EXPECTED_WORKER_TEXTS.join("\n")) {
		throw new Error(`Unexpected bike worker registrations: ${workerTexts.join(", ")}`)
	}

	// check the two kinds that have no labels
	await checkSecurityAndQualityCandidates({
		fixtureName: "bike-rental",
		shortFixtureName: "bike",
		expectedCandidateTexts: EXPECTED_CANDIDATE_TEXTS,
		changedFiles,
	})
}
