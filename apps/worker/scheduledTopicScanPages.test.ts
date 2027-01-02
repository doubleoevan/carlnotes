// scheduled topic page tests: a sweep reads its scheduled Topics a page at a time in slot order, starts each with the
// slot it spends, and reads limits for no Topic behind the pages it starts
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { restoreConnectionPool } from "@carlnotes/db/connectionPoolStub"
import * as dailyTopicLimits from "@carlnotes/db/dailyTopicLimits"
import * as quotas from "@carlnotes/db/quotas"
import * as scheduleChanges from "@carlnotes/db/scheduleChanges"
import * as scheduledScanReads from "@carlnotes/db/scheduledScanReads"
import * as scan from "@carlnotes/pipeline/scan"
import * as temporalClient from "@carlnotes/pipeline/temporalClient"
import * as monitoring from "@carlnotes/server/monitoring"
import * as scanQueue from "./scanQueue"
import * as scheduledTopicFilter from "./scheduledTopicFilter"
import * as scheduledTopicLimits from "./scheduledTopicLimits"
import * as scheduledTopicPages from "./scheduledTopicPages"
import { reportLateScheduledScans, startScheduledTopicScanPages } from "./scheduledTopicScans"
import { STARTED_TOPIC_SCAN_START, toScheduledTopic } from "./scheduledTopicTestFixtures"

// put each spied function and the connection pool's own query back after each test, whether its assertions pass or not
afterEach(() => {
	restoreConnectionPool()
	mock.restore()
})

// the scheduled Topics in the order the sweep reads them, each named by its place, and what a sweep's reads saw
type PagedSweep = {
	pageReads: { firstTopicId: string | undefined; topicCount: number }[]
	limitReadTopicIds: string[][]
	startedTopicIds: string[]
	startedScheduledSlotAts: (Date | null)[]
}

test("the slot read pages the scan Topics by id, and puts every page's slots in one sweep order", async () => {
	// a full page of 1,000 first Scans, then a short page whose one Topic sorts before them
	const fullPageTopicIds = Array.from({ length: 1000 }, (_, place) => `topic-${String(place + 1).padStart(4, "0")}`)
	const scheduleRowReads: (string | undefined)[] = []
	spyOn(scheduledTopicFilter, "loadScanTopicScheduleRows").mockImplementation(async (afterTopicId) => {
		scheduleRowReads.push(afterTopicId)
		const topicIds = afterTopicId ? ["topic-0000"] : fullPageTopicIds
		return topicIds.map(
			(topicId) => ({ topicId, hasCompletedScan: false }) as scheduledTopicFilter.ScanTopicScheduleRow,
		)
	})
	spyOn(scheduleChanges, "loadScheduleChanges").mockResolvedValue(new Map())
	spyOn(scheduledScanReads, "loadRecordedScheduledSlotAts").mockResolvedValue(new Map())

	// two reads, the second after the full page's last Topic, and every Topic in one order
	const scheduledTopicSlots = await scheduledTopicPages.loadScheduledTopicSlots(new Date("2026-11-20T12:00:00Z"))
	expect(scheduleRowReads).toEqual([undefined, "topic-1000"])
	expect(scheduledTopicSlots).toHaveLength(1001)
	expect(scheduledTopicSlots.slice(0, 2).map(({ topicId }) => topicId)).toEqual(["topic-0000", "topic-0001"])
})

// stub a sweep over the given count of scheduled Topics: the ids and slots in sweep order, less the Topics an earlier
// sweep started, each page's Topics, each page's limits, with the given owners over quota, and the starts. topic-000 is
// the Topic whose slot came first, and each Topic's slot is a minute after the one before unless the test sets them
function stubPagedSweep(
	scheduledTopicCount: number,
	overQuotaOwnerIds: string[] = [],
	toScheduledSlotAt = (place: number): Date => new Date(Date.UTC(2026, 10, 20, 9, place)),
): PagedSweep {
	const scheduledTopics = Array.from({ length: scheduledTopicCount }, (_, place) =>
		toScheduledTopic(`topic-${String(place).padStart(3, "0")}`, `owner-${place % 3}`),
	)
	const pagedSweep: PagedSweep = {
		pageReads: [],
		limitReadTopicIds: [],
		startedTopicIds: [],
		startedScheduledSlotAts: [],
	}
	spyOn(scheduledTopicPages, "loadScheduledTopicSlots").mockImplementation(async () =>
		scheduledTopics.flatMap((topic, place) => {
			const scheduledSlotAt = toScheduledSlotAt(place)
			return pagedSweep.startedTopicIds.includes(topic.id)
				? []
				: [{ topicId: topic.id, scheduledSlotAt, startsAt: scheduledSlotAt }]
		}),
	)

	spyOn(scanQueue, "loadWaitingScanTopicIds").mockResolvedValue(new Set())
	// a page is the Topics of the page's ids, in the order of the ids
	spyOn(scheduledTopicPages, "loadScheduledTopics").mockImplementation(async (topicIds) => {
		pagedSweep.pageReads.push({ firstTopicId: topicIds[0], topicCount: topicIds.length })
		return scheduledTopics.filter((topic) => topicIds.includes(topic.id))
	})

	// the limits are read for the page's Topics alone, and no owner is past a cutoff or a budget
	spyOn(scheduledTopicLimits, "loadScheduledTopicLimits").mockImplementation(async (pageTopics) => {
		pagedSweep.limitReadTopicIds.push(pageTopics.map((topic) => topic.id))
		return { dailyTopicIdsByOwner: new Map(), dailyTopicOnWeeklyScanIds: new Set(), budgetExhaustedOwnerIds: new Set() }
	})
	spyOn(scheduledTopicLimits, "loadDailySpendCutoffOwnerIds").mockResolvedValue(new Set())
	spyOn(dailyTopicLimits, "loadRemainingScansForOwners").mockImplementation(
		async (ownerIds) => new Map(ownerIds.map((id) => [id, overQuotaOwnerIds.includes(id) ? 0 : 1000])),
	)
	spyOn(quotas, "scansRemainingToday").mockImplementation(async (ownerId) =>
		overQuotaOwnerIds.includes(ownerId) ? 0 : 1000,
	)
	spyOn(scan, "startTopicScan").mockImplementation(
		async (topicId, _ownerId, _trigger, scheduledSlotAt = null): Promise<scan.TopicScanStart> => {
			pagedSweep.startedTopicIds.push(topicId)
			pagedSweep.startedScheduledSlotAts.push(scheduledSlotAt)
			return STARTED_TOPIC_SCAN_START
		},
	)
	return pagedSweep
}

// start a paged sweep's Scans with the given dispatch count at the given moment
function startPagedSweep(
	dispatchableScanCount: number | null,
	now = new Date("2026-11-20T12:00:00Z"),
): ReturnType<typeof startScheduledTopicScanPages> {
	return startScheduledTopicScanPages({
		now,
		cutoffState: {} as never,
		startedScanIds: [],
		dispatchableScanCount,
		signal: new AbortController().signal,
	})
}

test("a sweep reads one page of the earliest slots, and limits for no Topic behind them", async () => {
	// 300 scheduled Topics, and a sweep that may start 100 Scans
	const pagedSweep = stubPagedSweep(300)
	const topicSweepSummary = await startPagedSweep(100)

	// one page of 100 from the start of the order, whose Topics alone had their limits read, and all of them started
	expect(pagedSweep.pageReads).toEqual([{ firstTopicId: "topic-000", topicCount: 100 }])
	expect(pagedSweep.limitReadTopicIds.map((topicIds) => topicIds.length)).toEqual([100])
	expect(pagedSweep.startedTopicIds).toHaveLength(100)
	expect(pagedSweep.startedTopicIds.slice(0, 2)).toEqual(["topic-000", "topic-001"])
	expect(pagedSweep.startedTopicIds.at(-1)).toBe("topic-099")

	// each Scan starts with the slot it records
	expect(pagedSweep.startedScheduledSlotAts[1]).toEqual(new Date("2026-11-20T09:01:00Z"))

	// the 200 Topics behind them were never read, and stay scheduled behind the backlog
	expect(topicSweepSummary).toMatchObject({ scheduled: 300, started: 100, skippedOverBacklog: 200 })
})

test("a sweep reads on past the Topics it has to skip until it has started as many Scans as it may", async () => {
	// one owner in three is over quota, so a page of 30 starts 20 Scans
	const pagedSweep = stubPagedSweep(300, ["owner-0"])
	const topicSweepSummary = await startPagedSweep(30)

	// the second page starts after the first page's last Topic, and holds the fewest Topics a page may
	expect(pagedSweep.pageReads).toEqual([
		{ firstTopicId: "topic-000", topicCount: 30 },
		{ firstTopicId: "topic-030", topicCount: 20 },
	])
	expect(pagedSweep.startedTopicIds).toHaveLength(30)
	expect(pagedSweep.startedTopicIds.at(-1)).toBe("topic-044")

	// ten over quota on the first page and five on the second, five read behind the last start, and 250 never read
	expect(topicSweepSummary).toMatchObject({
		scheduled: 300,
		started: 30,
		skippedOverQuota: 15,
		skippedOverBacklog: 255,
	})
})

test("a sweep that may start more Scans than are scheduled reads every page and leaves none behind", async () => {
	const pagedSweep = stubPagedSweep(250)
	const topicSweepSummary = await startPagedSweep(1000)

	// pages of the most Topics a page may hold, and a short page that ends the read
	expect(pagedSweep.pageReads).toEqual([
		{ firstTopicId: "topic-000", topicCount: 200 },
		{ firstTopicId: "topic-200", topicCount: 50 },
	])
	expect(topicSweepSummary).toMatchObject({ scheduled: 250, started: 250, skippedOverBacklog: 0 })
})

test("a sweep that could not read the scheduled queue reads no page and leaves every Topic", async () => {
	const pagedSweep = stubPagedSweep(40)
	const topicSweepSummary = await startPagedSweep(null)
	expect(pagedSweep.pageReads).toEqual([])
	expect(topicSweepSummary).toMatchObject({ scheduled: 40, started: 0, skippedTemporalOutage: 40 })
})

test("a start that cannot reach Temporal ends the sweep's pages, and every Topic after it stays scheduled", async () => {
	// the third start fails with a transport failure
	const pagedSweep = stubPagedSweep(300)
	spyOn(console, "error").mockImplementation(() => {})
	spyOn(monitoring, "reportError").mockImplementation(() => {})
	spyOn(temporalClient, "isTemporalTransportFailure").mockReturnValue(true)

	// every other start succeeds
	spyOn(scan, "startTopicScan").mockImplementation(async (topicId): Promise<scan.TopicScanStart> => {
		if (topicId === "topic-002") {
			throw new Error("the temporal server is unavailable")
		}
		return STARTED_TOPIC_SCAN_START
	})
	const topicSweepSummary = await startPagedSweep(100)

	// one page was read, two Scans started, and the 297 Topics after the failed start stay scheduled
	expect(pagedSweep.pageReads).toHaveLength(1)
	expect(topicSweepSummary).toMatchObject({ scheduled: 300, started: 2, failed: 1, skippedTemporalOutage: 297 })
})

test("300 Topics at one slot start 100 a run, and every Topic has started by the third run", async () => {
	// every Topic's slot is 9:00, and each sweep starts 100 Scans with the backlog drained between sweeps
	const nineOClock = new Date("2026-11-20T09:00:00Z")
	const pagedSweep = stubPagedSweep(300, [], () => nineOClock)

	// the 9:00 sweep starts 100 and leaves 200 waiting, none of them yet late
	const firstRunSummary = await startPagedSweep(100, nineOClock)
	expect(firstRunSummary).toMatchObject({
		scheduled: 300,
		started: 100,
		skippedOverBacklog: 200,
		longestWaitMinutes: 0,
	})

	// the 9:15 sweep leaves 100 waiting for 15 minutes, and the 9:30 sweep starts the last of them
	const secondRunSummary = await startPagedSweep(100, new Date("2026-11-20T09:15:00Z"))
	expect(secondRunSummary).toMatchObject({
		scheduled: 200,
		started: 100,
		skippedOverBacklog: 100,
		longestWaitMinutes: 15,
	})
	const thirdRunSummary = await startPagedSweep(100, new Date("2026-11-20T09:30:00Z"))
	expect(thirdRunSummary).toMatchObject({ scheduled: 100, started: 100, skippedOverBacklog: 0, longestWaitMinutes: 0 })

	// every Topic started once, and none was skipped
	expect(new Set(pagedSweep.startedTopicIds).size).toBe(300)
	expect(thirdRunSummary.skippedOverQuota + thirdRunSummary.failed).toBe(0)
})

test("a wait past the late report setting is reported once for the run, with the count of waiting Topics", async () => {
	// 150 Topics whose slot came 75 minutes before a sweep that starts 100 of them
	stubPagedSweep(150, [], () => new Date("2026-11-20T09:00:00Z"))
	const reportThresholdCrossingSpy = spyOn(monitoring, "reportThresholdCrossing").mockReturnValue(true)
	const topicSweepSummary = await startPagedSweep(100, new Date("2026-11-20T10:15:00Z"))
	reportLateScheduledScans(topicSweepSummary)

	// one report names the 50 waiting Topics and the 75 minutes
	expect(reportThresholdCrossingSpy).toHaveBeenCalledTimes(1)
	expect(reportThresholdCrossingSpy.mock.calls[0]?.[0]).toMatchObject({
		condition: "scan-late",
		values: { waitingCount: 50, longestWaitMinutes: 75 },
	})

	// a wait inside the setting reports nothing
	reportLateScheduledScans({ ...topicSweepSummary, longestWaitMinutes: 60 })
	expect(reportThresholdCrossingSpy).toHaveBeenCalledTimes(1)
})
