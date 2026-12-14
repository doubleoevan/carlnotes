// spend control settings tests for the save through the admin route, and the console's read of the settings, the
// cutoffs, and the waiting scan count

import { afterEach, beforeEach, expect, spyOn, test } from "bun:test"
import { db } from "@carlnotes/db"
import {
	restoreConnectionPool,
	type SentQuery,
	stubConnectionPool,
	toAdminGateRows,
} from "@carlnotes/db/connectionPoolStub"
import { loadDailySpendCutoffState, toWaitingScanFilter } from "@carlnotes/db/dailySpendCutoffs"
import { toDailySpendCutoffState } from "@carlnotes/db/dailySpendCutoffTestFixtures"
import { restoreRedisClient, stubRedisClient } from "@carlnotes/db/redisClientStub"
import { scans } from "@carlnotes/db/schema/scans"
import { generatedChapterImageLimit } from "@carlnotes/server/podcastEpisodeSettings"
import { count } from "drizzle-orm"
import { adminRoute } from "./admin"
import { loadAdminDailySpendCutoffs } from "./spendControlSettings"
import { toSignedInApp } from "./testSession"
import * as homeOrder from "./topic/homeOrder"

// each test writes through an in-memory Redis
beforeEach(() => {
	stubRedisClient()
})

// put the connection pool and Redis back after each test
afterEach(() => {
	restoreConnectionPool()
	restoreRedisClient()
})

// the spend control settings body with every setting left to its default and the switch off
const DEFAULT_SPEND_CONTROL_PAYLOAD = {
	podcastEpisodesCutoffDollars: null,
	scheduledScansCutoffDollars: null,
	chatCutoffDollars: null,
	firstScanDispatchLimit: null,
	hourlySignupAlertCount: null,
	isUnverifiedFirstScanLimitOn: false,
}

// save the spend control settings as the given user, or as a signed-out visitor for null
async function saveSpendControlSettings(userId: string | null, spendControlPayload: unknown): Promise<Response> {
	const app = userId ? toSignedInApp(adminRoute, userId) : adminRoute
	return await app.request("/admin/spend-control-settings", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(spendControlPayload),
	})
}

// the inserts into the spend control settings table among the sent queries
function toSpendControlInserts(sentQueries: SentQuery[]): SentQuery[] {
	return sentQueries.filter(({ text }) => text.startsWith('insert into "spend_control_settings"'))
}

// the columns a spend control save sets on the stored row, in the order the update names them
function toUpdatedColumnNames(spendControlInsert: SentQuery | undefined): string[] {
	const updateSetText = spendControlInsert?.text.split("do update set")[1] ?? ""
	return [...updateSetText.matchAll(/"(\w+)" = \$/g)].map(([, columnName]) => columnName ?? "")
}

test("a visitor gets 401, a non-admin gets 403 on the console and the save, and neither reads or writes the settings", async () => {
	const sentQueries = stubConnectionPool(toAdminGateRows)
	expect((await saveSpendControlSettings(null, DEFAULT_SPEND_CONTROL_PAYLOAD)).status).toBe(401)
	expect((await saveSpendControlSettings("user-1", DEFAULT_SPEND_CONTROL_PAYLOAD)).status).toBe(403)
	expect((await toSignedInApp(adminRoute, "user-1").request("/admin/console")).status).toBe(403)
	expect(sentQueries.some(({ text }) => text.includes("spend_control_settings"))).toBe(false)
})

test("an admin's save writes the overrides in cents, and an empty value clears its override", async () => {
	const sentQueries = stubConnectionPool(toAdminGateRows)
	const spendControlPayload = {
		...DEFAULT_SPEND_CONTROL_PAYLOAD,
		scheduledScansCutoffDollars: 42.5,
		firstScanDispatchLimit: 0,
	}
	expect((await saveSpendControlSettings("admin-1", spendControlPayload)).status).toBe(200)

	// the scheduled scans cutoff in cents, a dispatch limit of zero, and a null for each setting left empty
	const spendControlInserts = toSpendControlInserts(sentQueries)
	expect(spendControlInserts).toHaveLength(1)
	expect(spendControlInserts[0]?.values.slice(0, 7)).toEqual([1, null, 4250, null, 0, null, false])
})

test("an admin's save writes each pause, the featured-only home, and the image limit", async () => {
	const sentQueries = stubConnectionPool(toAdminGateRows)
	const spendControlPayload = {
		...DEFAULT_SPEND_CONTROL_PAYLOAD,
		generatedChapterImageLimit: 0,
		isPodcastEpisodeRecordingPaused: true,
		isTopicVideoRenderingPaused: true,
		isHomeFeaturedOnly: true,
	}
	expect((await saveSpendControlSettings("admin-1", spendControlPayload)).status).toBe(200)

	// the insert names each new column, and the row holds both pauses, an image limit of zero, and the featured-only home
	const [spendControlInsert] = toSpendControlInserts(sentQueries)
	expect(spendControlInsert?.text).toContain('"is_podcast_episode_recording_paused" = $')
	expect(spendControlInsert?.text).toContain('"is_topic_podcast_episode_video_rendering_paused" = $')
	expect(spendControlInsert?.text).toContain('"generated_chapter_image_limit" = $')
	expect(spendControlInsert?.text).toContain('"is_home_pinned_only" = $')
	expect(spendControlInsert?.values.slice(7, 11)).toEqual([true, true, 0, true])
})

// the home's cached sections and its visitor copy read the featured-only setting
test("a save that turns the featured-only home on clears the home's caches, and a save that leaves it alone does not", async () => {
	const clearHomeCachesSpy = spyOn(homeOrder, "clearHomeCaches").mockResolvedValue(undefined)

	// the stored row reads as off, so turning it on is a change
	stubConnectionPool(toAdminGateRows)
	expect((await saveSpendControlSettings("admin-1", { isHomeFeaturedOnly: true })).status).toBe(200)
	expect(clearHomeCachesSpy).toHaveBeenCalledTimes(1)

	// a save that names it off over a row that is off, and a save that leaves it out, change nothing on the home
	expect((await saveSpendControlSettings("admin-1", { isHomeFeaturedOnly: false })).status).toBe(200)
	expect((await saveSpendControlSettings("admin-1", { isPodcastEpisodeRecordingPaused: true })).status).toBe(200)
	expect(clearHomeCachesSpy).toHaveBeenCalledTimes(1)
	clearHomeCachesSpy.mockRestore()
})

test("a save from a page loaded before the newer settings existed leaves each of them as stored", async () => {
	const sentQueries = stubConnectionPool(toAdminGateRows)
	const spendControlPayload = { ...DEFAULT_SPEND_CONTROL_PAYLOAD, firstScanDispatchLimit: 8 }
	expect((await saveSpendControlSettings("admin-1", spendControlPayload)).status).toBe(200)

	// the update sets the dispatch limit and none of the settings the payload left out
	const updatedColumnNames = toUpdatedColumnNames(toSpendControlInserts(sentQueries)[0])
	expect(updatedColumnNames).toContain("first_scan_dispatch_limit")
	expect(updatedColumnNames).not.toContain("is_podcast_episode_recording_paused")
	expect(updatedColumnNames).not.toContain("is_topic_podcast_episode_video_rendering_paused")
	expect(updatedColumnNames).not.toContain("generated_chapter_image_limit")
	expect(updatedColumnNames).not.toContain("is_home_pinned_only")
})

// a tab that changed one switch sends that switch alone, and the stored row keeps what another tab saved since
test("a save that leaves out the cutoffs, the first scan limit, the signup alert, and the unverified accounts switch keeps each stored value", async () => {
	const sentQueries = stubConnectionPool(toAdminGateRows)
	expect((await saveSpendControlSettings("admin-1", { isPodcastEpisodeRecordingPaused: true })).status).toBe(200)

	// the update sets the pause, when it was saved, and who saved it, and no other setting
	const [spendControlInsert] = toSpendControlInserts(sentQueries)
	expect(toUpdatedColumnNames(spendControlInsert)).toEqual([
		"is_podcast_episode_recording_paused",
		"updated_at",
		"updated_by_user_id",
	])
})

// a first save has no stored row to keep, so each setting it leaves out takes its column's default: no override for a
// cutoff, a limit, or the alert, and off for a switch
test("a save of one setting on an empty table writes that setting and the default of every other setting", async () => {
	const sentQueries = stubConnectionPool(toAdminGateRows)
	expect((await saveSpendControlSettings("admin-1", { firstScanDispatchLimit: 8 })).status).toBe(200)

	// the inserted row in column order: the id, the three cutoffs, the dispatch limit, the signup alert, the four
	// switches with the image limit among them, then when it was saved and who saved it
	const [spendControlInsert] = toSpendControlInserts(sentQueries)
	const [, insertedValuesText] = spendControlInsert?.text.match(/ values \((.*?)\) on conflict/) ?? []
	expect(insertedValuesText).toBe(
		"$1, default, default, default, $2, default, default, default, default, default, default, $3, $4",
	)
	expect(spendControlInsert?.values.slice(0, 2)).toEqual([1, 8])
})

test("invalid values are rejected and leave the row unchanged", async () => {
	const sentQueries = stubConnectionPool(toAdminGateRows)
	const invalidPayloads = [
		{ ...DEFAULT_SPEND_CONTROL_PAYLOAD, podcastEpisodesCutoffDollars: 0 },
		{ ...DEFAULT_SPEND_CONTROL_PAYLOAD, scheduledScansCutoffDollars: -5 },
		{ ...DEFAULT_SPEND_CONTROL_PAYLOAD, chatCutoffDollars: 0 },
		{ ...DEFAULT_SPEND_CONTROL_PAYLOAD, firstScanDispatchLimit: -1 },
		{ ...DEFAULT_SPEND_CONTROL_PAYLOAD, firstScanDispatchLimit: 2.5 },
		{ ...DEFAULT_SPEND_CONTROL_PAYLOAD, hourlySignupAlertCount: 0 },
		{ ...DEFAULT_SPEND_CONTROL_PAYLOAD, isUnverifiedFirstScanLimitOn: "yes" },
		{ ...DEFAULT_SPEND_CONTROL_PAYLOAD, generatedChapterImageLimit: -1 },
		{ ...DEFAULT_SPEND_CONTROL_PAYLOAD, generatedChapterImageLimit: 1.5 },
		{ ...DEFAULT_SPEND_CONTROL_PAYLOAD, isPodcastEpisodeRecordingPaused: "yes" },
	]
	for (const invalidPayload of invalidPayloads) {
		expect((await saveSpendControlSettings("admin-1", invalidPayload)).status).toBe(400)
	}
	expect(toSpendControlInserts(sentQueries)).toHaveLength(0)
})

test("a save clears the cached cutoff state, so the next read uses the saved settings", async () => {
	// the stored scheduled scans cutoff starts at 50 dollars, and the day's free-plan spend is 60
	let storedScheduledScansCutoffCents = 5_000
	stubConnectionPool((sentQuery) => {
		// the stored overrides row
		if (sentQuery.text.includes('from "spend_control_settings"')) {
			return [[null, storedScheduledScansCutoffCents, null, null, null, false]]
		}

		// the spend sums, with the day's spend in the scans sum
		if (sentQuery.text.includes("coalesce(sum(")) {
			return [[sentQuery.text.includes('from "scans"') ? "60" : "0"]]
		}
		return toAdminGateRows(sentQuery)
	})

	// the first read passes the cutoff and is cached
	const firstCutoffState = await loadDailySpendCutoffState()
	expect(firstCutoffState).toMatchObject({ status: "loaded", settings: { scheduledScansCutoffCents: 5_000 } })

	// a save of 100 dollars, then a read that uses it
	storedScheduledScansCutoffCents = 10_000
	const spendControlPayload = { ...DEFAULT_SPEND_CONTROL_PAYLOAD, scheduledScansCutoffDollars: 100 }
	expect((await saveSpendControlSettings("admin-1", spendControlPayload)).status).toBe(200)
	const savedCutoffState = await loadDailySpendCutoffState()
	expect(savedCutoffState).toMatchObject({ status: "loaded", settings: { scheduledScansCutoffCents: 10_000 } })
})

test("the console's waiting scan count reads the waiting scan filter of the settings in effect", async () => {
	// an empty settings table, a day's free-plan spend of 150 dollars past the default cutoff, and three waiting scans
	const sentQueries = stubConnectionPool(({ text }) => {
		if (text.includes("coalesce(sum(")) {
			return [[text.includes('from "scans"') ? "150" : "0"]]
		}
		return text.startsWith("select count(*)") ? [[3]] : []
	})
	const dailySpendCutoffs = await loadAdminDailySpendCutoffs()

	// the spend, the count, and every cutoff passed, the chat cutoff at its amount
	expect(dailySpendCutoffs).toMatchObject({ freePlanSpendCents: 15_000, waitingScanCount: 3 })
	expect(dailySpendCutoffs.cutoffs.map((cutoff) => [cutoff.kind, cutoff.isPassed])).toEqual([
		["podcastEpisodes", true],
		["scheduledScans", true],
		["chat", true],
	])

	// the count's filter is the waiting scan filter for the loaded state at the default settings
	const readState = toDailySpendCutoffState(15_000)
	const waitingScanCountQuery = sentQueries.find(({ text }) => text.startsWith('select count(*) from "scans"'))
	const expectedCountSql = db.select({ count: count() }).from(scans).where(toWaitingScanFilter(readState)).toSQL().sql
	expect(waitingScanCountQuery?.text).toBe(expectedCountSql)
})

// the image limit an admin typed reads back as an override beside its default, each switch reads back as it was saved,
// and an emptied image limit reads back as its default
test("the console reads back a stored image limit override, each pause, and the featured-only home", async () => {
	// the stored row in the read's column order: five numeric overrides, the unverified accounts switch, the image
	// limit, the two pauses, the featured-only home, when it was saved, and the saver's username
	const savedAt = new Date("2026-11-12T09:00:00Z")
	let storedRow = [null, null, null, null, null, false, 10, true, true, true, savedAt, "vienna"]
	stubConnectionPool(({ text }) => (text.includes('from "spend_control_settings"') ? [storedRow] : []))

	// an image limit of 10 over its default, both pauses on, and the featured-only home on
	const defaultImageLimit = generatedChapterImageLimit()
	expect(await loadAdminDailySpendCutoffs()).toMatchObject({
		generatedChapterImageLimit: { value: 10, defaultValue: defaultImageLimit, isOverridden: true },
		isPodcastEpisodeRecordingPaused: true,
		isTopicVideoRenderingPaused: true,
		isHomeFeaturedOnly: true,
		updatedAt: "2026-11-12T09:00:00.000Z",
		updatedByUsername: "vienna",
	})

	// the image limit emptied and each switch turned off
	storedRow = [null, null, null, null, null, false, null, false, false, false, savedAt, "vienna"]
	expect(await loadAdminDailySpendCutoffs()).toMatchObject({
		generatedChapterImageLimit: { value: defaultImageLimit, defaultValue: defaultImageLimit, isOverridden: false },
		isPodcastEpisodeRecordingPaused: false,
		isTopicVideoRenderingPaused: false,
		isHomeFeaturedOnly: false,
	})
})
