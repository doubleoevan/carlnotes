// the parcel fixture's unpaid check: the planted candidates of Performance, Security and Quality hold with no request,
// and a planted line or a control that moves fails the check before any model call
import { expect, test } from "bun:test"
import { fixtureReadPlan } from "./inspectionEvalPolicy"
import { refuseRequests } from "./inspectionEvalTestFixtures"
import { loadNamedFixture } from "./inspectionFixtures"
import { checkParcelCandidates } from "./rustCandidates"

// the fixture's files that a test changes
const REPORTS_PATH = "store/src/parcels/reports.rs"
const REFRESH_PATH = "worker/src/refresh.rs"
const WEBHOOKS_PATH = "api/src/webhooks.rs"
const WORKER_MANIFEST_PATH = "worker/Cargo.toml"

// the check with one file's text changed
async function checkChangedFile(filePath: string, targetText: string, changedText: string): Promise<void> {
	const fixture = await loadNamedFixture("parcel-tracker")
	const fileText = fixture.snapshotFiles.get(filePath) ?? ""
	expect(fileText).toContain(targetText)
	await checkParcelCandidates(fixture, new Map([[filePath, fileText.replace(targetText, changedText)]]))
}

test("the parcel fixture holds every planted candidate and no candidate on a control", async () => {
	const fetchSpy = refuseRequests()
	await checkParcelCandidates(await loadNamedFixture("parcel-tracker"))
	expect(fetchSpy).not.toHaveBeenCalled()
})

test("a planted Performance line that moves fails the parcel check", async () => {
	refuseRequests()
	const movedLoopCheck = checkChangedFile(REPORTS_PATH, "    let mut report", "\n    let mut report")
	await expect(movedLoopCheck).rejects.toThrow("Missing parcel candidate for nPlusOneQuery")

	// a query that gains a limit is no longer the planted unbounded read
	const limitedQueryCheck = checkChangedFile(
		REPORTS_PATH,
		"where depot_id = $1 order by id",
		"where depot_id = $1 limit 50",
	)
	await expect(limitedQueryCheck).rejects.toThrow("Missing parcel candidate for unboundedQuery")
})

test("a Performance control that gains a candidate fails the parcel check", async () => {
	refuseRequests()
	const unboundedControlCheck = checkChangedFile(
		REFRESH_PATH,
		"    stream::iter(depot_ids)\n        .map(|depot_id| refresh_depot(client, *depot_id))\n        .buffer_unordered(PRIORITY_CONCURRENCY)",
		"    stream::iter(join_all(depot_ids.iter().map(|depot_id| refresh_depot(client, *depot_id))).await)",
	)
	await expect(unboundedControlCheck).rejects.toThrow("Unexpected parcel candidate at refresh_priority_depots")
})

test("a Security control or a Quality lead that changes fails the parcel check", async () => {
	refuseRequests()
	const changingAddressCheck = checkChangedFile(
		WEBHOOKS_PATH,
		'.get("https://carrier.example.com/status")',
		'.get(std::env::var("CARRIER_STATUS_URL").unwrap_or_default())',
	)
	await expect(changingAddressCheck).rejects.toThrow("Unexpected parcel security candidates")

	// a dependency that the worker no longer declares is no longer the planted unused dependency
	const removedDependencyCheck = checkChangedFile(WORKER_MANIFEST_PATH, 'chrono = "0.4.38"\n', "")
	await expect(removedDependencyCheck).rejects.toThrow("Unexpected parcel quality candidates")
})

test("the parcel pair reads the changed module, its facade and the handler that calls through the facade", async () => {
	refuseRequests()
	const fixture = await loadNamedFixture("parcel-tracker")
	const { decision } = await fixtureReadPlan("parcel-tracker", fixture.snapshotFiles, "performance")
	// leave out the main file behind the handler, because no question about it shows the module
	expect(decision.mode).toBe("incremental")
	expect(decision.paths).toEqual([
		"store/src/rates/bands.rs",
		"api/src/quotes.rs",
		"store/src/lib.rs",
		"store/src/rates.rs",
	])

	// the planted files stay out of the incremental read
	const plantedPaths = fixture.labels.plantedFindings.map(({ filePath }) => filePath)
	expect(plantedPaths.filter((plantedPath) => decision.paths.includes(plantedPath))).toEqual([])
})
