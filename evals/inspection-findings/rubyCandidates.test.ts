// the bike fixture's unpaid check. the planted candidates of Performance, Security and Quality hold with no request, and
// a planted line or a control that changes fails the check before any model call
import { expect, test } from "bun:test"
import { fixtureReadPlan } from "./inspectionEvalPolicy"
import {
	type CheckedFixture,
	expectRefusedChange,
	listChangedPaths,
	type RefusedChange,
	refuseRequests,
} from "./inspectionEvalTestFixtures"
import { loadNamedFixture } from "./inspectionFixtures"
import { checkBikeCandidates } from "./rubyCandidates"

// the concern that the pair changes
const RATEABLE_PATH = "app/models/concerns/rateable.rb"

const BIKE_FIXTURE: CheckedFixture = { fixtureName: "bike-rental", checkCandidates: checkBikeCandidates }

test("the bike fixture holds every planted candidate and no candidate on a control", async () => {
	const fetchSpy = refuseRequests()
	await checkBikeCandidates(await loadNamedFixture("bike-rental"))
	expect(fetchSpy).not.toHaveBeenCalled()
})

// each planted issue needs a fact that another file holds
test.each<[string, RefusedChange]>([
	[
		"the station that the controller passes",
		{
			filePath: "app/controllers/stations_controller.rb",
			originalText: "RentalReport.new(station)",
			changedText: "RentalReport.new(params[:id])",
			errorText: "Missing bike candidate for nPlusOneQuery in RentalReport.build_rental_rows",
		},
	],
	[
		"the association of the model",
		{
			filePath: "app/models/rental.rb",
			originalText: "  belongs_to :bike\n",
			changedText: "",
			errorText: "Missing bike candidate for nPlusOneQuery in RentalReport.build_rental_rows",
		},
	],
	[
		"the query that the loop calls",
		{
			filePath: "app/models/station.rb",
			originalText: "repairs.where(closed_at: nil).count",
			changedText: "open_repair_count",
			errorText: "Missing bike candidate for nPlusOneQuery in StationBoard.build_repair_rows",
		},
	],
	[
		"the list that the controller renders",
		{
			filePath: "app/controllers/api/rentals_controller.rb",
			originalText: "RentalBlueprint.render(rentals)",
			changedText: "rentals",
			errorText: "Missing bike candidate for nPlusOneQuery in RentalBlueprint",
		},
	],
	[
		"the variable of the action",
		{
			filePath: "app/controllers/bikes_controller.rb",
			originalText: "@bikes = Bike",
			changedText: "@newest_bikes = Bike",
			errorText: "Missing bike candidate for nPlusOneQuery in <module>",
		},
	],
])("a planted issue is missing without %s", async (_missingPart, refusedChange) => {
	await expectRefusedChange(BIKE_FIXTURE, refusedChange)
})

test.each<[string, RefusedChange]>([
	[
		"a report that no longer includes the bike",
		{
			filePath: "app/services/rental_report.rb",
			originalText: ".includes(:bike, :customer)",
			changedText: "",
			errorText: "Unexpected bike candidate at RentalReport.build_return_rows",
		},
	],
	[
		"a count in place of the loaded size",
		{
			filePath: "app/services/station_board.rb",
			originalText: "station.bikes.size",
			changedText: "station.bikes.count",
			errorText: "Unexpected bike candidate at StationBoard.build_dock_rows",
		},
	],
	[
		"a page whose query no longer includes the station",
		{
			filePath: "app/controllers/rentals_controller.rb",
			originalText: ".includes(:bike, :station)",
			changedText: "",
			errorText: "Unexpected bike candidate at <module>",
		},
	],
	[
		"a page with no limit",
		{
			filePath: "app/services/invoice_export.rb",
			originalText: ".limit(PAGE_INVOICES)",
			changedText: ".to_a",
			errorText: "Unexpected bike candidate at InvoiceExport.write_paid_page",
		},
	],
	[
		"a walk through every row at once",
		{
			filePath: "app/services/invoice_export.rb",
			originalText: "find_each(batch_size: PAGE_INVOICES)",
			changedText: "each",
			errorText: "Unexpected bike candidate at InvoiceExport.write_archive",
		},
	],
	[
		"a thread for each row of a table",
		{
			filePath: "app/services/vendor/part_prices.rb",
			originalText: "MAIN_PRICE_URLS.map {",
			changedText: "Vendor.pluck(:id, :price_url).map {",
			errorText: "Unexpected bike candidate at Vendor::PartPrices.refresh_main_vendors",
		},
	],
	[
		"a fifth scheduled task",
		{
			filePath: "config/schedule.rb",
			originalText: "every 1.hour do",
			changedText: 'every 5.minutes do\n  rake "queues:watch"\nend\n\nevery 1.hour do',
			errorText: "Unexpected bike worker registrations",
		},
	],
	[
		"a status address from a caller",
		{
			filePath: "app/jobs/check_webhook_job.rb",
			originalText: "Net::HTTP.get(URI(STATUS_URL))",
			changedText: "Net::HTTP.get(URI(url))",
			errorText: "Unexpected bike security candidates",
		},
	],
	[
		"a flatter price",
		{
			filePath: "app/services/price_calculator.rb",
			originalText:
				"          if minutes > 30\n            if minutes > 120\n              return 6\n            end\n\n            return 8\n          end\n\n",
			changedText: "",
			errorText: "Unexpected bike quality candidates",
		},
	],
])("%s fails the bike check", async (_changeText, refusedChange) => {
	await expectRefusedChange(BIKE_FIXTURE, refusedChange)
})

test("the bike pair reads the changed concern, the model behind it, the model that includes it and its caller", async () => {
	refuseRequests()
	const bikeFixture = await loadNamedFixture("bike-rental")
	const { decision: readDecision, predecessor: predecessorFiles } = await fixtureReadPlan(
		"bike-rental",
		bikeFixture.snapshotFiles,
		"performance",
	)
	// leave out the routes and the seeds behind those files, because no question about them shows the concern
	expect(readDecision.mode).toBe("incremental")
	expect(readDecision.paths.toSorted()).toEqual([
		"app/controllers/tours_controller.rb",
		RATEABLE_PATH,
		"app/models/rating.rb",
		"app/models/tour.rb",
	])

	// the two revisions differ in that concern alone. the changed read plants its candidate
	expect(listChangedPaths(bikeFixture.snapshotFiles, predecessorFiles)).toEqual([RATEABLE_PATH])
	const predecessorCheck = checkBikeCandidates({ ...bikeFixture, snapshotFiles: predecessorFiles })
	await expect(predecessorCheck).rejects.toThrow("Missing bike candidate for unboundedQuery in Rateable.count_stars")
})
