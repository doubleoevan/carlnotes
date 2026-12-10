// admin tests for the contribution math that the totals summary reports, the self-demotion check, the route that
// lists a topic's subscribers, the mobile minimum version write, the spend control settings read and save, and the
// console's Inspections section

import { afterEach, beforeEach, expect, spyOn, test } from "bun:test"
import type { AdminConsoleResponse } from "@carlnotes/contracts/admin"
import { WEB_BILLING_PROVIDER } from "@carlnotes/contracts/enums"
import { db } from "@carlnotes/db"
import {
	ADMIN_USER_ACCESS_ROW,
	FREE_USER_ACCESS_ROW,
	restoreConnectionPool,
	type SentQuery,
	stubConnectionPool,
} from "@carlnotes/db/connectionPoolStub"
import { loadDailySpendCutoffState, toWaitingScanFilter } from "@carlnotes/db/dailySpendCutoffs"
import { toDailySpendCutoffState } from "@carlnotes/db/dailySpendCutoffTestFixtures"
import { restoreRedisClient, stubRedisClient } from "@carlnotes/db/redisClientStub"
import { scans } from "@carlnotes/db/schema/scans"
import * as litellm from "@carlnotes/models/litellm"
import { generatedChapterImageLimit } from "@carlnotes/server/podcastEpisodeSettings"
import { count } from "drizzle-orm"
import { adminRoute, isSelfDemotion } from "./admin"
import { computeContributionCents, loadAdminUsers } from "./adminConsole"
import * as billing from "./billing"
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

// contribution is net revenue minus tracked variable cost minus the optional fixed-cost constant
test("computeContributionCents nets revenue against tracked cost and the fixed constant", () => {
	// revenue over cost yields a positive contribution. the fixed constant lowers it further
	expect(computeContributionCents(10_000, 3_000, 0)).toBe(7_000)
	expect(computeContributionCents(10_000, 3_000, 2_000)).toBe(5_000)
	// a negative result is preserved, not floored. tracked cost can exceed revenue
	expect(computeContributionCents(1_000, 3_000, 0)).toBe(-2_000)
})

// contribution is unavailable when net web revenue could not be read
test("computeContributionCents is null when revenue is unavailable", () => {
	expect(computeContributionCents(null, 3_000, 0)).toBeNull()
})

// an admin removing their own admin role is rejected, so the platform can never be locked out of its last admin
test("isSelfDemotion rejects an admin demoting themselves, and nothing else", () => {
	expect(isSelfDemotion("u1", "u1", "user")).toBe(true)
	// promoting yourself and changing someone else's role are both fine
	expect(isSelfDemotion("u1", "u1", "admin")).toBe(false)
	expect(isSelfDemotion("u1", "u2", "user")).toBe(false)
	expect(isSelfDemotion("u1", "u2", "admin")).toBe(false)
})

// the rows the subscribers route reads: the user's access, the topic if it exists, and one subscriber
function toSubscribersRouteRows({ text, values }: SentQuery, { isTopicFound = true } = {}): unknown[][] {
	// the subscriber's account and subscription
	if (text.includes('from "subscriptions"')) {
		return [
			[
				"user-2",
				"reader",
				"generated",
				null,
				"reader@example.com",
				"plus",
				new Date("2026-08-01T12:00:00Z"),
				null,
				new Date("2026-10-01T12:00:00Z"),
				true,
				"3",
				"2026-10-20 09:00:00+00",
				101,
				85,
				303,
			],
		]
	}

	// the user's access row, and the topic's existence
	if (text.includes('from "users"')) {
		return values.includes("admin-1") ? [ADMIN_USER_ACCESS_ROW] : [FREE_USER_ACCESS_ROW]
	}
	return text.includes('from "topics"') && isTopicFound ? [["topic-1"]] : []
}

// read topic-1's subscribers as the given user, or as a signed-out visitor for null
async function readTopicSubscribers(userId: string | null): Promise<Response> {
	const app = userId ? toSignedInApp(adminRoute, userId) : adminRoute
	return await app.request("/admin/topics/topic-1/subscribers")
}

test("a signed-out visitor gets 401 and a non-admin gets 403, and neither reads a subscriber", async () => {
	const sentQueries = stubConnectionPool((sentQuery) => toSubscribersRouteRows(sentQuery))
	expect((await readTopicSubscribers(null)).status).toBe(401)
	expect((await readTopicSubscribers("user-1")).status).toBe(403)
	expect(sentQueries.some(({ text }) => text.includes('from "subscriptions"'))).toBe(false)
})

test("an admin gets 404 for a missing topic", async () => {
	stubConnectionPool((sentQuery) => toSubscribersRouteRows(sentQuery, { isTopicFound: false }))
	expect((await readTopicSubscribers("admin-1")).status).toBe(404)
})

// the list uses the subscriber count's rule. active, and never the owner's own subscription
test("an admin reads a topic's subscribers by the subscriber count's rule", async () => {
	const sentQueries = stubConnectionPool((sentQuery) => toSubscribersRouteRows(sentQuery))
	const response = await readTopicSubscribers("admin-1")
	expect(response.status).toBe(200)
	expect(await response.json()).toEqual({
		rowCount: 101,
		emailOnCount: 85,
		totalEmailCount: 303,
		subscribers: [
			{
				userId: "user-2",
				username: "reader",
				avatarVersion: null,
				email: "reader@example.com",
				plan: "plus",
				signedUpAt: "2026-08-01T12:00:00.000Z",
				lastLoginAt: null,
				subscribedAt: "2026-10-01T12:00:00.000Z",
				isEmailEnabled: true,
				emailCount: 3,
				lastEmailedAt: "2026-10-20T09:00:00.000Z",
			},
		],
	})

	// the subscribers query filters by the active non-owner rule, and counts the topic's emails to each subscriber
	const subscribersQuery = sentQueries.find(({ text }) => text.includes('from "subscriptions"'))
	expect(subscribersQuery?.text).toContain('"subscriptions"."is_active" = $')
	expect(subscribersQuery?.text).toContain('is distinct from "topics"."owner_id"')
	expect(subscribersQuery?.text).toContain('from "topic_email_sends"')
	expect(subscribersQuery?.values.at(-1)).toBe(100)
})

// the mobile minimum version write: the access row for the gate, and nothing else
function toMinimumVersionRouteRows({ text, values }: SentQuery): unknown[][] {
	if (text.includes('from "users"')) {
		return values.includes("admin-1") ? [ADMIN_USER_ACCESS_ROW] : [FREE_USER_ACCESS_ROW]
	}
	return []
}

// save a minimum as the given user, or as a signed-out visitor for null
async function saveMinimumVersion(userId: string | null, platform: string, minimumVersion: unknown): Promise<Response> {
	const app = userId ? toSignedInApp(adminRoute, userId) : adminRoute
	return await app.request(`/admin/mobile-minimum-versions/${platform}`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ minimumVersion }),
	})
}

test("a visitor gets 401, a non-admin gets 403, and neither writes a minimum version", async () => {
	const sentQueries = stubConnectionPool(toMinimumVersionRouteRows)
	expect((await saveMinimumVersion(null, "ios", "1.2.0")).status).toBe(401)
	expect((await saveMinimumVersion("user-1", "ios", "1.2.0")).status).toBe(403)
	expect(sentQueries.some(({ text }) => text.includes("mobile_minimum_versions"))).toBe(false)
})

test("an admin saves a platform's minimum, and clears it with null", async () => {
	const sentQueries = stubConnectionPool(toMinimumVersionRouteRows)
	expect((await saveMinimumVersion("admin-1", "ios", "1.2.0")).status).toBe(200)
	expect(sentQueries.some(({ text }) => text.includes('insert into "mobile_minimum_versions"'))).toBe(true)
	expect((await saveMinimumVersion("admin-1", "android", null)).status).toBe(200)
	expect(sentQueries.some(({ text }) => text.includes('delete from "mobile_minimum_versions"'))).toBe(true)
})

test("an unknown platform and a version that is not dotted integers are rejected", async () => {
	stubConnectionPool(toMinimumVersionRouteRows)
	expect((await saveMinimumVersion("admin-1", "web", "1.2.0")).status).toBe(400)
	expect((await saveMinimumVersion("admin-1", "ios", "soon")).status).toBe(400)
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
async function saveSpendControlSettings(userId: string | null, payload: unknown): Promise<Response> {
	const app = userId ? toSignedInApp(adminRoute, userId) : adminRoute
	return await app.request("/admin/spend-control-settings", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(payload),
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
	const sentQueries = stubConnectionPool(toMinimumVersionRouteRows)
	expect((await saveSpendControlSettings(null, DEFAULT_SPEND_CONTROL_PAYLOAD)).status).toBe(401)
	expect((await saveSpendControlSettings("user-1", DEFAULT_SPEND_CONTROL_PAYLOAD)).status).toBe(403)
	expect((await toSignedInApp(adminRoute, "user-1").request("/admin/console")).status).toBe(403)
	expect(sentQueries.some(({ text }) => text.includes("spend_control_settings"))).toBe(false)
})

test("an admin's save writes the overrides in cents, and an empty value clears its override", async () => {
	const sentQueries = stubConnectionPool(toMinimumVersionRouteRows)
	const payload = { ...DEFAULT_SPEND_CONTROL_PAYLOAD, scheduledScansCutoffDollars: 42.5, firstScanDispatchLimit: 0 }
	expect((await saveSpendControlSettings("admin-1", payload)).status).toBe(200)

	// the scheduled scans cutoff in cents, a dispatch limit of zero, and a null for each setting left empty
	const spendControlInserts = toSpendControlInserts(sentQueries)
	expect(spendControlInserts).toHaveLength(1)
	expect(spendControlInserts[0]?.values.slice(0, 7)).toEqual([1, null, 4250, null, 0, null, false])
})

test("an admin's save writes each pause, the featured-only home, and the image limit", async () => {
	const sentQueries = stubConnectionPool(toMinimumVersionRouteRows)
	const payload = {
		...DEFAULT_SPEND_CONTROL_PAYLOAD,
		generatedChapterImageLimit: 0,
		isPodcastEpisodeRecordingPaused: true,
		isTopicVideoRenderingPaused: true,
		isHomeFeaturedOnly: true,
	}
	expect((await saveSpendControlSettings("admin-1", payload)).status).toBe(200)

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
	stubConnectionPool(toMinimumVersionRouteRows)
	expect((await saveSpendControlSettings("admin-1", { isHomeFeaturedOnly: true })).status).toBe(200)
	expect(clearHomeCachesSpy).toHaveBeenCalledTimes(1)

	// a save that names it off over a row that is off, and a save that leaves it out, change nothing on the home
	expect((await saveSpendControlSettings("admin-1", { isHomeFeaturedOnly: false })).status).toBe(200)
	expect((await saveSpendControlSettings("admin-1", { isPodcastEpisodeRecordingPaused: true })).status).toBe(200)
	expect(clearHomeCachesSpy).toHaveBeenCalledTimes(1)
	clearHomeCachesSpy.mockRestore()
})

test("a save from a page loaded before the newer settings existed leaves each of them as stored", async () => {
	const sentQueries = stubConnectionPool(toMinimumVersionRouteRows)
	const payload = { ...DEFAULT_SPEND_CONTROL_PAYLOAD, firstScanDispatchLimit: 8 }
	expect((await saveSpendControlSettings("admin-1", payload)).status).toBe(200)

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
	const sentQueries = stubConnectionPool(toMinimumVersionRouteRows)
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
	const sentQueries = stubConnectionPool(toMinimumVersionRouteRows)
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
	const sentQueries = stubConnectionPool(toMinimumVersionRouteRows)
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
		return toMinimumVersionRouteRows(sentQuery)
	})

	// the first read passes the cutoff and is cached
	const firstCutoffState = await loadDailySpendCutoffState()
	expect(firstCutoffState).toMatchObject({ status: "loaded", settings: { scheduledScansCutoffCents: 5_000 } })

	// a save of 100 dollars, then a read that uses it
	storedScheduledScansCutoffCents = 10_000
	const payload = { ...DEFAULT_SPEND_CONTROL_PAYLOAD, scheduledScansCutoffDollars: 100 }
	expect((await saveSpendControlSettings("admin-1", payload)).status).toBe(200)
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

// a user row as the users table's read selects it: no avatar upload, no block, no override, and no LiteLLM key
function toAdminUserDatabaseRow(userId: string, plan: string): unknown[] {
	const [avatarSource, role, signedUpAt] = ["generated", "user", "2026-11-01 00:00:00+00"]
	return [userId, `${userId}@example.com`, userId, avatarSource, null, role, null, plan, null, signedUpAt, null, null]
}

// an owner's Inspections bill the owner whoever started them, so the users table puts them in the owner's row, and a
// row whose Topic is gone still sums because the read never joins the Topic
test("the users table sums each owner's Inspections into the owner's Inspections column", async () => {
	// two users without a LiteLLM key, the owner's month of Inspections, and nothing else
	const sentQueries = stubConnectionPool(({ text }) => {
		if (text.includes('from "inspections"')) {
			return [["owner", "3.5"]]
		}
		// the users read, and an empty result for every other read
		if (text.startsWith('select "id", "email"')) {
			return [toAdminUserDatabaseRow("owner", "enterprise"), toAdminUserDatabaseRow("member", "free")]
		}
		return []
	})

	// read the users table
	const userRows = await loadAdminUsers()

	// the owner's column holds the sum, the member's holds none, and the sum does not read the topics table
	expect(userRows.map((userRow) => [userRow.id, userRow.inspectionSpendCents])).toEqual([
		["owner", 350],
		["member", 0],
	])
	const inspectionSumQueries = sentQueries.filter(({ text }) => text.includes('from "inspections"'))
	expect(inspectionSumQueries).toHaveLength(1)
	expect(inspectionSumQueries[0]?.text).not.toContain('"topics"')
})

// the console's reads: the admin's and the user's access rows, a spend sum of nothing, a count of nothing, and no other
// row
function toConsoleRouteRows({ text, values }: SentQuery): unknown[][] {
	// the caller's access row, and no user in the users table
	if (text.includes('from "users"')) {
		return values.includes("admin-1") ? [ADMIN_USER_ACCESS_ROW] : toNonAdminAccessRows(values)
	}

	// the sums and the counts of the spend control settings, and nothing else
	if (text.startsWith("select count(*)")) {
		return [[0]]
	}
	return text.includes("coalesce(sum(") ? [["0"]] : []
}

// user-1's access row, and none for the users table's own read
function toNonAdminAccessRows(values: unknown[]): unknown[][] {
	return values.includes("user-1") ? [FREE_USER_ACCESS_ROW] : []
}

// whether a query reads the Inspections or the Inspection Finding Events
function isInspectionRead({ text }: SentQuery): boolean {
	return ['from "inspections"', 'from "inspection_finding_events"'].some((fromClause) => text.includes(fromClause))
}

test("a visitor gets 401 and a non-admin gets 403 on the console, and neither reads an Inspection or a finding event", async () => {
	const sentQueries = stubConnectionPool(toConsoleRouteRows)
	expect((await adminRoute.request("/admin/console")).status).toBe(401)
	expect((await toSignedInApp(adminRoute, "user-1").request("/admin/console")).status).toBe(403)
	expect(sentQueries.some(isInspectionRead)).toBe(false)
})

test("an admin's console holds the Inspections section's 12 weeks of each inspection kind", async () => {
	// no web billing revenue, and a console with nothing in it
	const readWebBillingTotalRevenueCentsSpy = spyOn(billing, "readWebBillingTotalRevenueCents").mockResolvedValue(null)
	const sentQueries = stubConnectionPool(toConsoleRouteRows)
	const response = await toSignedInApp(adminRoute, "admin-1").request("/admin/console")
	readWebBillingTotalRevenueCentsSpy.mockRestore()

	// twelve empty weeks, read from the Inspections, the Fix Prompts, and the finding events
	expect(response.status).toBe(200)
	const { inspectionWeeks } = (await response.json()) as AdminConsoleResponse
	expect(inspectionWeeks.filter((week) => week.inspectionKind === "upgrades")).toHaveLength(12)
	expect(inspectionWeeks.filter((week) => week.inspectionKind === "quality")).toHaveLength(12)
	expect(inspectionWeeks.filter((week) => week.inspectionKind === "performance")).toHaveLength(12)
	expect(inspectionWeeks.every((inspectionWeek) => inspectionWeek.falsePositiveShare === null)).toBe(true)
	expect(sentQueries.filter(isInspectionRead).length).toBeGreaterThan(0)
})

// the access rows, and the web billing row of the user whose plan changes
function toPlanChangeRouteRows({ text, values }: SentQuery): unknown[] {
	// the caller's access row, and user-2's row, which the admin plan change reads to check that the user exists
	if (text.includes('from "users"')) {
		return values.includes("admin-1") ? [ADMIN_USER_ACCESS_ROW] : [FREE_USER_ACCESS_ROW]
	}
	return text.startsWith('select "provider", "plan", "stripe_subscription_id" from "billing_subscriptions"')
		? [[WEB_BILLING_PROVIDER, "plus", "sub_1"]]
		: []
}

// change user-2's plan as the given user, or as a signed-out visitor for null
async function changePlan(userId: string | null, adminPlanChange: Record<string, unknown>): Promise<Response> {
	const app = userId ? toSignedInApp(adminRoute, userId) : adminRoute
	return await app.request("/admin/users/user-2/plan", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(adminPlanChange),
	})
}

test("a visitor gets 401 and a non-admin gets 403 for an admin plan change, and an unknown plan is rejected", async () => {
	stubConnectionPool(toPlanChangeRouteRows)
	expect((await changePlan(null, { plan: "premium" })).status).toBe(401)
	expect((await changePlan("user-1", { plan: "premium" })).status).toBe(403)
	expect((await changePlan("admin-1", { plan: "gold" })).status).toBe(400)
})

// the plan change schema takes every plan, Enterprise among them, and the change writes the plan
test("an admin sets a user to enterprise", async () => {
	// the key reissue succeeds, and the users read returns each caller's access row
	const replaceUserLiteLLMKeySpy = spyOn(litellm, "replaceUserLiteLLMKey").mockResolvedValue(true)
	const sentQueries = stubConnectionPool(({ text, values }) => {
		if (text.includes('from "users"')) {
			return values.includes("admin-1") ? [ADMIN_USER_ACCESS_ROW] : [FREE_USER_ACCESS_ROW]
		}
		return []
	})

	// the change succeeds and writes the plan
	const response = await changePlan("admin-1", { plan: "enterprise" })
	replaceUserLiteLLMKeySpy.mockRestore()
	expect(response.status).toBe(200)
	expect(
		sentQueries.some(
			({ text, values }) => text.startsWith('update "users" set "plan"') && values.includes("enterprise"),
		),
	).toBe(true)
})

test("an admin plan change for a user with an active web subscription responds 409 with its reason, and writes nothing", async () => {
	const sentQueries = stubConnectionPool(toPlanChangeRouteRows)
	const response = await changePlan("admin-1", { plan: "premium" })
	expect(response.status).toBe(409)
	expect(((await response.json()) as { error: string }).error).toContain("active paid subscription")
	expect(sentQueries.some(({ text }) => /^(insert|update|delete)/.test(text))).toBe(false)
})

test("only administrators may discover or recommend execution models", async () => {
	const path = "/admin/inspection-models"
	stubConnectionPool(() => [FREE_USER_ACCESS_ROW])
	for (const action of [
		{ action: "list" },
		{ action: "refresh" },
		{ action: "recommend", executionId: crypto.randomUUID() },
		{ action: "list", inspectionKind: "quality" },
		{ action: "recommend", inspectionKind: "quality", executionId: crypto.randomUUID() },
	]) {
		const request = { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(action) }
		expect((await adminRoute.request(path, request)).status).toBe(401)
		expect((await toSignedInApp(adminRoute, "user-1").request(path, request)).status).toBe(403)
	}
})

test("inspection costs and model calls both require an admin", async () => {
	// The inspection list must enforce the same access rule as the model ledger.
	stubConnectionPool(() => [FREE_USER_ACCESS_ROW])
	for (const route of ["inspections", "inspection-calls", "inspections/one/context"]) {
		const path = `/admin/${route}?week=2026-12-07&kind=performance`
		expect((await adminRoute.request(path)).status).toBe(401)
		expect((await toSignedInApp(adminRoute, "user-1").request(path)).status).toBe(403)
	}
})

test("a deleted topic or revoked installation hides the inspection tooltip before any decryption", async () => {
	// A historical cost row is not authority to read a repository.
	const queries = stubConnectionPool((query) => {
		if (query.text.includes('inner join "topics"')) {
			return query.values.includes("deleted") ? [] : [["topic", "owner", "private", null, "performance"]]
		}
		if (query.text.includes('from "topic_repositories"')) {
			return [["topic"]]
		}
		return toConsoleRouteRows(query)
	})
	const app = toSignedInApp(adminRoute, "admin-1")
	for (const id of ["deleted", "revoked"]) {
		const response = await app.request(`/admin/inspections/${id}/context`)
		expect(response.status).toBe(200)
		expect(response.headers.get("cache-control")).toContain("no-store")
		expect(await response.json()).toEqual({ details: null })
	}
	expect(queries.some(({ text }) => text.includes('"commit_subject"'))).toBe(false)
})

test("an inspection tooltip reads the modules pinned at inspection time", async () => {
	// Later workspace selection changes do not rewrite this run.
	const queries = stubConnectionPool((query) => {
		if (!query.text.includes('"commit_subject"') && query.text.includes('inner join "topics"')) {
			return [["topic", "owner", "public", null, "performance"]]
		}
		if (query.text.includes('"commit_subject"')) {
			return [["acme", "shop", ["apps/web"], "60d5ef1", null]]
		}
		return toConsoleRouteRows(query)
	})
	const response = await toSignedInApp(adminRoute, "admin-1").request("/admin/inspections/run/context")
	expect(response.status).toBe(200)
	expect(await response.json()).toEqual({
		details: {
			githubOwner: "acme",
			githubName: "shop",
			modulePaths: ["apps/web"],
			commitSha: "60d5ef1",
			commitSubject: null,
		},
	})
	const query = queries.find(({ text }) => text.includes('"commit_subject"'))
	expect(query?.text).toContain('"inspections"."module_paths"')
	expect(query?.text).not.toContain('"topic_repositories"."module_paths"')
})

test("weekly costs show authorized repository titles, preserve custom names and hide inaccessible ones", async () => {
	// Repeated starts share one authorized title lookup.
	const queries = stubConnectionPool((query) => {
		if (query.text.includes('from "inspections"')) {
			return ["map", "map", "custom", "revoked"].map((id, index) => [
				String(index),
				null,
				"2026-12-07T01:00:00.000Z",
				"manual",
				"full",
				"succeeded",
				null,
				"1",
				id,
			])
		}
		if (query.text.includes('from "topic_repositories" inner join "topics"')) {
			return [
				["map", "mapstore", "performance", "Private performance inspection"],
				["custom", "store", "performance", "Checkout latency"],
			]
		}
		return toConsoleRouteRows(query)
	})
	const response = await toSignedInApp(adminRoute, "admin-1").request(
		"/admin/inspections?week=2026-12-07&kind=performance",
	)
	const body = (await response.json()) as { inspections: { topicName: string | null }[] }
	expect(body.inspections.map((row) => row.topicName)).toEqual([
		"Mapstore Performance inspection",
		"Mapstore Performance inspection",
		"Checkout latency",
		null,
	])
	expect(body.inspections[0]).not.toHaveProperty("topicId")
	const reads = queries.filter((query) => query.text.includes('from "topic_repositories" inner join "topics"'))
	expect(reads).toHaveLength(1)
	expect(reads[0]?.values).toContain("admin-1")
	expect(reads[0]?.text).toContain('"revoked_at" is null')
})

test("weekly details retain stopped and historical inspections without joining model calls", async () => {
	// The public name can be absent. An admin can still reconcile every start with the weekly total.
	const queries = stubConnectionPool((query) =>
		query.text.includes('from "inspections"')
			? [
					[
						"older",
						"Public inspection",
						"2026-12-03T12:30:00.000Z",
						"scheduled",
						"full",
						"succeeded",
						null,
						"306.5499",
					],
					["closed", null, "2026-11-30T00:00:00.000Z", "manual", "incremental", "failed", "stopped", "0"],
				]
			: toConsoleRouteRows(query),
	)
	const response = await toSignedInApp(adminRoute, "admin-1").request(
		"/admin/inspections?week=2026-11-30&kind=performance",
	)
	expect(response.status).toBe(200)
	expect(await response.json()).toEqual({
		inspections: [
			{
				id: "older",
				topicName: "Public inspection",
				startedAt: "2026-12-03T12:30:00.000Z",
				trigger: "scheduled",
				readMode: "full",
				status: "succeeded",
				costCents: 30655,
			},
			{
				id: "closed",
				topicName: null,
				startedAt: "2026-11-30T00:00:00.000Z",
				trigger: "manual",
				readMode: "incremental",
				status: "stopped",
				costCents: 0,
			},
		],
	})

	// The caller’s access gates names. No call history is required.
	const read = queries.find((query) => query.text.includes('from "inspections"'))
	expect(read?.text).toContain('left join "topics"')
	expect(read?.values).toContain("admin-1")
	expect(read?.text).toContain('"revoked_at"')
	expect(read?.text).not.toContain("inspection_model_calls")
	expect(read?.values).toContain("2026-11-30T00:00:00.000Z")
	expect(read?.values).toContain("2026-12-07T00:00:00.000Z")
})

test("the individual model call query filters by inspection before paging", async () => {
	// Keep the week and kind constraints even when the caller supplies an inspection id.
	const queries = stubConnectionPool(toConsoleRouteRows)
	const path = "/admin/inspection-calls?week=2026-11-30&kind=performance&inspectionId=selected&offset=50"
	const response = await toSignedInApp(adminRoute, "admin-1").request(path)
	expect(response.status).toBe(200)
	expect(await response.json()).toEqual({ calls: [], hasMore: false })
	const read = queries.find((query) => query.text.includes('from "inspection_model_calls"'))
	expect(read?.text).toContain('where ("inspections"."id" =')
	expect(read?.values).toContain("selected")
	expect(read?.values).toContain("performance")
	expect(read?.values).toContain(50)
})
