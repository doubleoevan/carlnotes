// the pending Source screens: one failed start never stops the others, unless Temporal cannot be reached
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { restoreConnectionPool, stubConnectionPool, toTableUpdates } from "@carlnotes/db/connectionPoolStub"
import * as monitoring from "@carlnotes/server/monitoring"
import { screenPendingSources } from "./screen"
import * as temporalClient from "./temporalClient"

afterEach(() => {
	restoreConnectionPool()
	mock.restore()
})

test("a failed screen start is reported and the next Source still starts, and no start follows one that cannot reach Temporal", async () => {
	// three pending Sources, a quiet console, and the reports
	let pendingSourceIds = ["source-1", "source-2", "source-3"]
	const sentQueries = stubConnectionPool(() => pendingSourceIds.map((sourceId) => [sourceId]))
	spyOn(console, "error").mockImplementation(() => {})
	const reportErrorSpy = spyOn(monitoring, "reportError").mockImplementation(() => {})

	// the first start fails on its own, the other two start, and all three are recorded as attempted
	const startSpy = spyOn(temporalClient, "startSourceScreenWorkflow").mockResolvedValue(undefined)
	startSpy.mockRejectedValueOnce(new Error("bad source"))
	await screenPendingSources()
	expect(startSpy.mock.calls.map(([sourceId]) => sourceId)).toEqual(["source-1", "source-2", "source-3"])
	expect(reportErrorSpy.mock.calls.map((reportCall) => reportCall.slice(1))).toEqual([
		["source-screen", { sourceId: "source-1" }],
	])
	expect(toTableUpdates(sentQueries, "sources").at(-1)?.values.slice(-3)).toEqual(["source-1", "source-2", "source-3"])

	// the starts under way when one never connects are the only attempts, and no Source is recorded as attempted
	startSpy.mockClear()
	startSpy.mockRejectedValue(
		new temporalClient.TemporalConnectError(new Error("Failed to connect before the deadline")),
	)
	pendingSourceIds = Array.from({ length: 20 }, (_, i) => `source-${i}`)
	await screenPendingSources()
	expect(startSpy).toHaveBeenCalledTimes(8)
	expect(toTableUpdates(sentQueries, "sources")).toHaveLength(1)
})

test("repeated sweeps start every pending Source within the limit, least recently started first", async () => {
	// 250 pending Sources, none started yet, and the sweep that last started each
	const lastSweepBySourceId = new Map<string, number>(
		Array.from({ length: 250 }, (_, i) => [`source-${String(i).padStart(3, "0")}`, 0]),
	)
	let sweepCount = 0

	// the database orders the pending Sources by their last start, never started ones first, and records each start
	const sentQueries = stubConnectionPool((sentQuery) => {
		// an update records the sweep as each attempted Source's last start
		if (sentQuery.text.startsWith('update "sources"')) {
			sweepCount += 1
			for (const sourceId of sentQuery.values.filter((boundValue) => lastSweepBySourceId.has(String(boundValue)))) {
				lastSweepBySourceId.set(String(sourceId), sweepCount)
			}
			return []
		}

		// a select returns the least recently started Sources first, up to its limit
		const rowLimit = sentQuery.text.includes(" limit ") ? Number(sentQuery.values.at(-1)) : lastSweepBySourceId.size
		const orderedSourceIds = [...lastSweepBySourceId].sort(
			([firstId, firstSweep], [secondId, secondSweep]) => firstSweep - secondSweep || firstId.localeCompare(secondId),
		)
		return orderedSourceIds.slice(0, rowLimit).map(([sourceId]) => [sourceId])
	})

	// every start succeeds
	const startSpy = spyOn(temporalClient, "startSourceScreenWorkflow").mockResolvedValue(undefined)

	// run three sweeps and count each one's starts
	const startCounts: number[] = []
	for (let i = 0; i < 3; i++) {
		startSpy.mockClear()
		await screenPendingSources()
		startCounts.push(startSpy.mock.calls.length)
	}

	// each sweep reads by last start and starts no more than the limit, and every Source has started at least once
	expect(sentQueries[0]?.text).toContain('order by "sources"."screen_started_at" asc nulls first, "sources"."id" asc')
	expect(sentQueries[0]?.text).toContain('("sources"."screen_started_at" is null or "sources"."screen_started_at" <= $')
	expect(startCounts).toEqual([100, 100, 100])
	expect([...lastSweepBySourceId.values()].filter((lastSweep) => lastSweep === 0)).toHaveLength(0)

	// a Topic's own screen reads every pending Source it has
	startSpy.mockClear()
	await screenPendingSources("topic-1")
	expect(sentQueries.at(-2)?.text).not.toContain(" limit ")
	expect(sentQueries.at(-2)?.text).not.toContain("screen_started_at")
	expect(startSpy).toHaveBeenCalledTimes(250)
})
