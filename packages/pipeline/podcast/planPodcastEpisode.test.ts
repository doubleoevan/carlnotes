// podcast episode plan tests: whether the podcast episode is short, the
// checks that stop a new podcast episode before it spends, one read of the month's spend for a plan's two checks, the
// empty speech model, and the pause on new podcast episodes
import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test"
import {
	PLUS_USER_ACCESS_ROW,
	restoreConnectionPool,
	stubConnectionPool,
	toStoredJson,
	toTableRow,
} from "@carlnotes/db/connectionPoolStub"
import * as dailySpendCutoffs from "@carlnotes/db/dailySpendCutoffs"
import { DEFAULT_SPEND_CONTROL_SETTINGS } from "@carlnotes/db/dailySpendCutoffTestFixtures"
import * as monthlyBudgetCutoffs from "@carlnotes/db/monthlyBudgetCutoffs"
import * as quotas from "@carlnotes/db/quotas"
import { restoreRedisClient, stubRedisClient } from "@carlnotes/db/redisClientStub"
import { topics } from "@carlnotes/db/schema/topics"
import * as statusReadCaches from "@carlnotes/db/statusReadCaches"
import { quietErrorReports } from "@carlnotes/server/monitoringTestFixtures"
import { saveEnvSettings } from "@carlnotes/server/savedEnvSettings"
import {
	isShortPodcastEpisodePlanned,
	loadPodcastEpisodeSpendSkipReason,
	planPodcastEpisode,
} from "./planPodcastEpisode"

// each test reads the spend control settings through an empty in-memory Redis
beforeEach(() => {
	stubRedisClient()
})

// put the spied checks, the connection pool's own query, the Redis client, and the speech model setting back after
// each test
const restoreEnvSettings = saveEnvSettings(["PODCAST_SPEECH_MODEL"])
afterEach(() => {
	mock.restore()
	restoreConnectionPool()
	restoreRedisClient()
	restoreEnvSettings()
})

// a paid owner gets a full podcast episode until the billed user's spend passes the full podcast episodes cutoff, a free
// owner always gets a short one, and a row an earlier attempt created keeps the length it was planned at
test("a podcast episode is short past the full podcast episodes cutoff, and a retry keeps its row's length", async () => {
	// a paid owner, and a billed user whose spend is past the cutoff
	const hasFullPodcastEpisodesSpy = spyOn(quotas, "hasFullPodcastEpisodes").mockResolvedValue(true)
	const isMonthlyBudgetCutoffPassedSpy = spyOn(monthlyBudgetCutoffs, "isMonthlyBudgetCutoffPassed").mockResolvedValue(
		true,
	)
	const planOptions = { ownerId: "owner-1", billedUserId: "owner-1" }

	// a first attempt is short, and the cutoff it read is the full podcast episodes one
	expect(await isShortPodcastEpisodePlanned({ existingPodcastEpisode: undefined, ...planOptions })).toBe(true)
	expect(isMonthlyBudgetCutoffPassedSpy).toHaveBeenCalledWith("owner-1", "fullPodcastEpisodes")

	// a retry of a row planned full stays full, whatever the spend did since
	expect(await isShortPodcastEpisodePlanned({ existingPodcastEpisode: { isShort: false }, ...planOptions })).toBe(false)

	// under the cutoff it is full, and a free owner's is short without reading the cutoff
	isMonthlyBudgetCutoffPassedSpy.mockResolvedValue(false)
	expect(await isShortPodcastEpisodePlanned({ existingPodcastEpisode: undefined, ...planOptions })).toBe(false)
	hasFullPodcastEpisodesSpy.mockResolvedValue(false)
	isMonthlyBudgetCutoffPassedSpy.mockClear()
	expect(await isShortPodcastEpisodePlanned({ existingPodcastEpisode: undefined, ...planOptions })).toBe(true)
	expect(isMonthlyBudgetCutoffPassedSpy).not.toHaveBeenCalled()
})

// a team member's scan bills the team member, so the podcast episodes cutoff is read for the billed user, never the
// topic owner
test("a new podcast episode stops if the billed user's spend is past the podcast episodes cutoff", async () => {
	// a billed team member whose spend is past the cutoff, on a topic whose owner's spend is under it
	const isMonthlyBudgetCutoffPassedSpy = spyOn(monthlyBudgetCutoffs, "isMonthlyBudgetCutoffPassed").mockImplementation(
		async (userId) => userId === "member-1",
	)
	spyOn(dailySpendCutoffs, "isUserPastDailySpendCutoff").mockResolvedValue(false)
	const skipOptions = { topicId: "topic-1", isShortPodcastEpisode: false }

	// the billed team member's cutoff stops the podcast episode, and the owner's spend never comes into it
	expect(await loadPodcastEpisodeSpendSkipReason({ ...skipOptions, billedUserId: "member-1" })).toBe(
		"the billed user's monthly spend is past the podcast episodes cutoff",
	)
	expect(isMonthlyBudgetCutoffPassedSpy).toHaveBeenCalledWith("member-1", "podcastEpisodes")
	expect(isMonthlyBudgetCutoffPassedSpy).not.toHaveBeenCalledWith("owner-1", expect.anything())

	// a billed user under the cutoff may record
	expect(await loadPodcastEpisodeSpendSkipReason({ ...skipOptions, billedUserId: "owner-1" })).toBeNull()
})

// past the podcast episodes daily spend cutoff a free billed user's topic records its first podcast episode, and no other
test("past the daily spend cutoff a repeat podcast episode stops, and a topic's first records", async () => {
	// a free billed user under the monthly cutoff and past the daily one
	spyOn(monthlyBudgetCutoffs, "isMonthlyBudgetCutoffPassed").mockResolvedValue(false)
	const isUserPastDailySpendCutoffSpy = spyOn(dailySpendCutoffs, "isUserPastDailySpendCutoff").mockResolvedValue(true)
	const skipOptions = { topicId: "topic-1", isShortPodcastEpisode: false, billedUserId: "owner-1" }

	// a topic with a published podcast episode, removed or not, stops the new one
	const sentQueries = stubConnectionPool(() => [["podcast-episode-1"]])
	expect(await loadPodcastEpisodeSpendSkipReason(skipOptions)).toBe(
		"the day's free-plan spend is past the podcast episodes cutoff",
	)
	expect(isUserPastDailySpendCutoffSpy).toHaveBeenCalledWith("owner-1", "podcastEpisodes")
	expect(sentQueries[0]?.text).toContain('"episodes"."published_at" is not null')

	// a topic with no published podcast episode, or only a failed one that never published, records
	restoreConnectionPool()
	stubConnectionPool(() => [])
	expect(await loadPodcastEpisodeSpendSkipReason(skipOptions)).toBeNull()
})

// a paid billed user, or a free one below the daily cutoff or with an unreadable cutoff state, records without the
// topic's podcast episodes being read
test("a billed user not past the daily spend cutoff records without reading the topic's podcast episodes", async () => {
	spyOn(monthlyBudgetCutoffs, "isMonthlyBudgetCutoffPassed").mockResolvedValue(false)
	spyOn(dailySpendCutoffs, "isUserPastDailySpendCutoff").mockResolvedValue(false)
	const sentQueries = stubConnectionPool(() => [["podcast-episode-1"]])
	expect(
		await loadPodcastEpisodeSpendSkipReason({
			topicId: "topic-1",
			isShortPodcastEpisode: false,
			billedUserId: "owner-1",
		}),
	).toBeNull()
	expect(sentQueries).toHaveLength(0)
})

// a topic records one short podcast episode at a time, so a short one waits without reading the cutoff
test("a new short podcast episode stops while the topic's short one is still recording", async () => {
	// the topic's short podcast episode that is still recording, and a billed user under the cutoff
	stubConnectionPool(({ text }) => (text.includes('from "episodes"') ? [["podcast-episode-1"]] : []))
	const isMonthlyBudgetCutoffPassedSpy = spyOn(monthlyBudgetCutoffs, "isMonthlyBudgetCutoffPassed").mockResolvedValue(
		false,
	)

	// the recording short podcast episode stops the new one before the cutoff is read
	expect(
		await loadPodcastEpisodeSpendSkipReason({
			topicId: "topic-1",
			isShortPodcastEpisode: true,
			billedUserId: "owner-1",
		}),
	).toBe("the topic's short podcast episode is still recording")
	expect(isMonthlyBudgetCutoffPassedSpy).not.toHaveBeenCalled()
})

// the rows a recordable plan reads, by the text part its query includes: a succeeded scan of a plus owner's topic with
// its podcast on, one new Finding, no spend, and no earlier row
const RECORDABLE_PLAN_QUERY_ROWS: [string, unknown[]][] = [
	["insert into", ["podcast-episode-1"]],
	["sum(", ["0"]],
	['from "users"', PLUS_USER_ACCESS_ROW],
	['from "topics"', toTableRow(topics, { id: "topic-1", ownerId: "owner-1", isPodcastEnabled: true })],
	[
		'from "findings" inner join "resources"',
		["finding-1", "resource-1", "https://a.com/1", "scan-1", 0.5, null, false],
	],
	['from "scans"', ["succeeded"]],
]

// the recordable plan's Scan, Topic, and billed user, and the plan that records its podcast episode
const RECORDABLE_PLAN_OPTIONS = { scanId: "scan-1", topicId: "topic-1", billedUserId: "owner-1" }
const RECORDED_PODCAST_EPISODE_PLAN = {
	podcastEpisodeId: "podcast-episode-1",
	plannedFindings: [{ findingId: "finding-1", resourceId: "resource-1", sourceUrl: "https://a.com/1" }],
}

// the spend control settings with new podcast episodes paused
const PAUSED_SPEND_CONTROL_SETTINGS = { ...DEFAULT_SPEND_CONTROL_SETTINGS, isPodcastEpisodeRecordingPaused: true }

// the recordable plan's row of the first text part that the query includes, and no rows for any other query
function toRecordablePlanQueryRows(queryText: string): unknown[][] {
	const queryRow = RECORDABLE_PLAN_QUERY_ROWS.find(([queryTextPart]) => queryText.includes(queryTextPart))?.[1]
	return queryRow ? [queryRow] : []
}

// a plan reads the full podcast episodes cutoff and then the podcast episodes cutoff for the same billed user, and the
// two checks share one read of that user's month spend
test("one plan sums the billed user's month spend once", async () => {
	// a succeeded Scan that would record, with a speech model set
	Bun.env.PODCAST_SPEECH_MODEL = "speech-model"
	const sentQueries = stubConnectionPool(({ text }) => toRecordablePlanQueryRows(text))

	// the plan creates a full podcast episode's row, and its two cutoff checks sent one set of month sums, nine queries
	expect(await planPodcastEpisode(RECORDABLE_PLAN_OPTIONS)).toEqual(RECORDED_PODCAST_EPISODE_PLAN)
	expect(sentQueries.filter((sentQuery) => sentQuery.text.includes("sum("))).toHaveLength(9)

	// the Scan's own Findings are the ones it first found, so the read selects the found scan, never the latest review's
	const chapters = sentQueries.find((query) => query.text.includes('from "episode_chapters"'))
	expect(chapters?.text).toContain('"resource_id" in (select "resource_id" from "findings"')
	const findingsQuery = sentQueries.find((sentQuery) =>
		sentQuery.text.includes('from "findings" inner join "resources"'),
	)
	expect(findingsQuery?.text).toContain('"findings"."found_scan_id"')
	expect(findingsQuery?.text).not.toContain('"findings"."scan_id"')
})

// PODCAST_SPEECH_MODEL set empty stops the plan before it reads anything
test("an empty speech model records no podcast episode and writes no row", async () => {
	Bun.env.PODCAST_SPEECH_MODEL = ""
	const sentQueries = stubConnectionPool(({ text }) => toRecordablePlanQueryRows(text))
	expect(await planPodcastEpisode(RECORDABLE_PLAN_OPTIONS)).toBeNull()
	expect(sentQueries).toEqual([])
})

// the pause stops a paid owner's new podcast episode, which no daily spend cutoff stops, and the Scan and its Findings
// are left as they are
test("a paused Scan of a paid owner keeps its Findings and writes no podcast episode row", async () => {
	// new podcast episodes paused, for a succeeded Scan that would record, with a quiet console
	Bun.env.PODCAST_SPEECH_MODEL = "speech-model"
	spyOn(dailySpendCutoffs, "loadSpendControlSettings").mockResolvedValue(PAUSED_SPEND_CONTROL_SETTINGS)
	const consoleLogSpy = spyOn(console, "log").mockImplementation(() => {})
	const sentQueries = stubConnectionPool(({ text }) => toRecordablePlanQueryRows(text))

	// the plan records nothing because of the pause, and it sent reads alone
	expect(await planPodcastEpisode(RECORDABLE_PLAN_OPTIONS)).toBeNull()
	expect(consoleLogSpy.mock.calls.at(-1)?.[0]).toContain("new podcast episodes are paused")
	expect(sentQueries.length).toBeGreaterThan(0)
	// Include the ranked Journal read while rejecting writes inside any common table expression.
	for (const { text } of sentQueries) {
		expect(text).toMatch(/^(select |with "ranked_memories" )/)
		expect(text).not.toMatch(/\b(insert|update|delete|merge|truncate|alter|drop)\b/i)
	}
})

// a retried plan finds the row its earlier attempt created, and that recording goes on
test("a podcast episode that is already recording goes on while new podcast episodes are paused", async () => {
	// new podcast episodes paused, and the Scan's own row still recording
	Bun.env.PODCAST_SPEECH_MODEL = "speech-model"
	spyOn(dailySpendCutoffs, "loadSpendControlSettings").mockResolvedValue(PAUSED_SPEND_CONTROL_SETTINGS)
	const sentQueries = stubConnectionPool(({ text }) =>
		text.includes('from "episodes"')
			? [["podcast-episode-0", "recording", false, null]]
			: toRecordablePlanQueryRows(text),
	)

	// the plan returns the recording row, and creates no other
	expect(await planPodcastEpisode(RECORDABLE_PLAN_OPTIONS)).toEqual({
		...RECORDED_PODCAST_EPISODE_PLAN,
		podcastEpisodeId: "podcast-episode-0",
	})
	expect(sentQueries.some((sentQuery) => sentQuery.text.startsWith("insert"))).toBe(false)
})

// a recording that the reaper starts again plans from the script that its first run saved, whatever the Topic's
// Findings are by then, because its stored chapters were recorded from that script
test("a recording that saved its script plans the script's Findings in the script's order", async () => {
	// the Scan's row still recording, with a script of two chapters whose Findings the Topic lists in the other order
	Bun.env.PODCAST_SPEECH_MODEL = "speech-model"
	const toChapter = (findingId: string): unknown => ({ findingId, title: findingId, turns: [] })
	const script = {
		coldOpen: [],
		segments: [{ transition: [], chapters: [toChapter("finding-2"), toChapter("finding-1")] }],
		signOff: [],
	}
	const findingRows = [
		["finding-1", "resource-1", "https://a.com/1"],
		["finding-2", "resource-2", "https://a.com/2"],
	]
	const sentQueries = stubConnectionPool(({ text }) => {
		if (text.includes('from "episodes"')) {
			return [["podcast-episode-0", "recording", false, toStoredJson(script)]]
		}
		return text.includes('from "findings"') ? findingRows : toRecordablePlanQueryRows(text)
	})

	// the plan is the recording row with the script's two Findings, and no other Finding of the Topic is read
	expect(await planPodcastEpisode(RECORDABLE_PLAN_OPTIONS)).toEqual({
		podcastEpisodeId: "podcast-episode-0",
		plannedFindings: [
			{ findingId: "finding-2", resourceId: "resource-2", sourceUrl: "https://a.com/2" },
			{ findingId: "finding-1", resourceId: "resource-1", sourceUrl: "https://a.com/1" },
		],
	})
	const findingQueries = sentQueries.filter((sentQuery) => sentQuery.text.includes('from "findings"'))
	expect(findingQueries).toHaveLength(1)
	expect(findingQueries[0]?.values).toEqual(["finding-2", "finding-1"])
})

// the plan reads the pause on every Scan, so a pause turned off is off for the next Scan in the same process
test("turning the pause off records the next Scan's podcast episode", async () => {
	// a paused plan records nothing
	Bun.env.PODCAST_SPEECH_MODEL = "speech-model"
	spyOn(console, "log").mockImplementation(() => {})
	stubConnectionPool(({ text }) => toRecordablePlanQueryRows(text))
	const loadSpendControlSettingsSpy = spyOn(dailySpendCutoffs, "loadSpendControlSettings").mockResolvedValue(
		PAUSED_SPEND_CONTROL_SETTINGS,
	)
	expect(await planPodcastEpisode(RECORDABLE_PLAN_OPTIONS)).toBeNull()

	// the next plan after the pause is turned off records, and the Topic's scan status copy goes once its row exists
	const clearStatusReadsSpy = spyOn(statusReadCaches, "clearStatusReads").mockResolvedValue()
	loadSpendControlSettingsSpy.mockResolvedValue(DEFAULT_SPEND_CONTROL_SETTINGS)
	expect(await planPodcastEpisode(RECORDABLE_PLAN_OPTIONS)).toEqual(RECORDED_PODCAST_EPISODE_PLAN)
	expect(clearStatusReadsSpy).toHaveBeenCalledWith("scan", "topic-1")
})

// a settings read that fails reads every switch as off, so the podcast episode records and the failure is reported
test("a failed settings read pauses nothing, and the podcast episode records", async () => {
	// the spend control settings cannot be read, for a succeeded Scan that would record
	Bun.env.PODCAST_SPEECH_MODEL = "speech-model"
	const reportErrorSpy = quietErrorReports()
	stubConnectionPool(({ text }) => {
		if (text.includes('from "spend_control_settings"')) {
			throw new Error("database unreachable")
		}
		return toRecordablePlanQueryRows(text)
	})

	// the plan records, and the failed read is reported once
	expect(await planPodcastEpisode(RECORDABLE_PLAN_OPTIONS)).toEqual(RECORDED_PODCAST_EPISODE_PLAN)
	expect(reportErrorSpy.mock.calls.map((reportErrorCall) => reportErrorCall.slice(1))).toEqual([
		["database", { read: dailySpendCutoffs.SPEND_CONTROL_SETTINGS_KEY }],
	])
})
