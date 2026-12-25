// Test evidence, request comparisons and per-attempt prices without dispatching calls.
import { expect, test } from "bun:test"
import { checkComponentCandidates } from "./componentCandidates"
import { checkVerdicts, compareRequests, indexRequests, readComponentProgress } from "./componentRelease"
import { refuseRequests } from "./inspectionEvalTestFixtures"
import type { ReleaseSuite } from "./releasePlans"
import { toFinishedReport } from "./releaseRunTestFixtures"

test("each app has three planted operations, clean controls and a paired caller", async () => {
	const fetchSpy = refuseRequests()
	await checkComponentCandidates()
	expect(fetchSpy).not.toHaveBeenCalled()
})
test("a missing template operation blocks the paid plan", async () => {
	refuseRequests()
	await expect(
		checkComponentCandidates(new Map([["pages/index.vue", "<template>Archived admissions</template>"]])),
	).rejects.toThrow("Missing event-tickets candidate")
})

const worker: ReleaseSuite = { key: "full/worker-deploys", fixtureName: "worker-deploys", mode: "full", estimate: 3 }
const tickets: ReleaseSuite = { key: "full/event-tickets", fixtureName: "event-tickets", mode: "full", estimate: 4 }
function request(suite: ReleaseSuite, body: string): string {
	return JSON.stringify([suite.key, "model", "call", "system", "tool", body])
}
test("compare every request regardless of order, count duplicates and price separate reliability rounds", () => {
	// Compare reordered requests before introducing a duplicate.
	const firstRequest = request(worker, "one")
	const secondRequest = request(worker, "two")
	const originalRequests = indexRequests([firstRequest, secondRequest].join("\n"))
	const addedSuiteRequests = indexRequests([secondRequest, firstRequest, request(tickets, "new")].join("\n"))
	const { attempts } = compareRequests([tickets, worker], originalRequests, addedSuiteRequests)
	expect(attempts).toEqual([{ ...tickets, round: 1 }])
	// An extra identical request still changes the suite.
	const duplicateRequests = indexRequests([firstRequest, firstRequest, secondRequest].join("\n"))
	expect(
		compareRequests([worker], originalRequests, duplicateRequests).attempts.map(({ estimate, round }) => [
			estimate,
			round,
		]),
	).toEqual([
		[3, 1],
		[3, 2],
		[3, 3],
	])
	expect(() => compareRequests([worker], originalRequests, new Map())).toThrow("Missing recorded")
	expect(() => compareRequests([worker], new Map(), originalRequests)).toThrow("Missing recorded")
})

test("a partial report fails its own round and cannot replace a missing one", () => {
	// Require all three worker reports even when the first two pass.
	const attempts = [1, 2, 3].map((round) => ({ ...worker, round }))
	const reports: Parameters<typeof checkVerdicts>[1] = {
		"full/worker-deploys#1": toFinishedReport(worker),
		"full/worker-deploys#2": toFinishedReport(worker),
	}
	expect(checkVerdicts(attempts, reports)).toBe(false)

	// Count the partial read as one failure, then two failures.
	const partialReport = { ...toFinishedReport(worker), passEnding: "partial" as const }
	reports["full/worker-deploys#3"] = partialReport
	expect(checkVerdicts(attempts, reports)).toBe(true)
	reports["full/worker-deploys#2"] = partialReport
	expect(checkVerdicts(attempts, reports)).toBe(false)
})

test("a partial component report never passes a single attempt", () => {
	const partialReport = { ...toFinishedReport(tickets), passEnding: "partial" as const }
	expect(checkVerdicts([{ ...tickets, round: 1 }], { "full/event-tickets#1": partialReport })).toBe(false)
})

test("one extra fails an otherwise complete component report", () => {
	const attempt = { ...tickets, round: 1 }
	const componentReport = toFinishedReport(tickets)
	const passesComponentGate = (): boolean => checkVerdicts([attempt], { [`${tickets.key}#1`]: componentReport })
	expect(passesComponentGate()).toBe(true)
	componentReport.unlabelledFindings.push({
		filePath: "pages/other.vue",
	} as (typeof componentReport.unlabelledFindings)[number])
	expect(passesComponentGate()).toBe(false)
})

test("an incremental extra needs every same-mode peer to establish the shared cap", () => {
	// Build one result per member of the original ten-issue group.
	const toAttempt = (fixtureName: string): ReleaseSuite & { round: number } => ({
		key: `incremental/${fixtureName}`,
		fixtureName,
		mode: "incremental",
		round: 1,
		estimate: 1,
	})
	const orders = toAttempt("orders-api")
	const inventory = toAttempt("inventory-service")
	const attempts = [orders, toAttempt("shop-monorepo"), inventory]
	// Keep one unlabelled finding in each fixture, then remove the third.
	const reports: Parameters<typeof checkVerdicts>[1] = {}
	const extra = { filePath: "other.ts" } as ReturnType<typeof toFinishedReport>["unlabelledFindings"][number]
	for (const attempt of attempts) {
		reports[`${attempt.key}#1`] = { ...toFinishedReport(attempt), kind: "performance", unlabelledFindings: [extra] }
	}
	// Do not assume a missing peer contributed zero extra findings.
	const ordersOnly = { ...toFinishedReport(orders), kind: "performance" as const, unlabelledFindings: [extra] }
	expect(checkVerdicts([orders], { [`${orders.key}#1`]: ordersOnly })).toBe(false)
	expect(checkVerdicts(attempts, reports)).toBe(false)
	reports[`${inventory.key}#1`] = { ...toFinishedReport(inventory), kind: "performance" }
	expect(checkVerdicts(attempts, reports)).toBe(true)
})

test("a new comparison keeps the paid checkpoint intact and blocks incompatible spending", async () => {
	// Simulate an interrupted fixture without opening the release ledger.
	const checkpointPath = `logs/component-release-${crypto.randomUUID()}.json`
	const savedCheckpoint = JSON.stringify({ revision: "old", results: {}, inProgress: "full/event-tickets" })
	await Bun.write(checkpointPath, savedCheckpoint)
	try {
		// Compare against a new revision without authorizing either paid restart.
		expect(await readComponentProgress(checkpointPath, "new", true)).toEqual({ revision: "new", results: {} })
		for (const revision of ["old", "new"]) {
			await expect(readComponentProgress(checkpointPath, revision, false)).rejects.toThrow("Incompatible")
		}
		// Check that neither rehearsal nor failed execution replaced prior progress.
		expect(await Bun.file(checkpointPath).text()).toEqual(savedCheckpoint)
	} finally {
		await Bun.file(checkpointPath).delete()
	}
})
