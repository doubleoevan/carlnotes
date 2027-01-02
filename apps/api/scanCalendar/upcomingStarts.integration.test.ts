// the calendar's upcoming starts on a disposable database cover the two facts read from each Topic's own Scans: a
// running Scan and the last success
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { toTestScanSchedule } from "@carlnotes/contracts/scanCalendarTestFixtures"
import { db } from "@carlnotes/db"
import * as scheduledScanReads from "@carlnotes/db/scheduledScanReads"
import { scans } from "@carlnotes/db/schema/scans"
import { topics } from "@carlnotes/db/schema/topics"
import { users } from "@carlnotes/db/schema/users"
import { isIsolatedInspectionDatabase } from "@carlnotes/pipeline/inspections/inspectionRecoveryFixtures"
import { insertUser } from "@carlnotes/pipeline/topicMemorySmokeFixtures"
import { eq } from "drizzle-orm"
import { loadTopicScheduledSlotSchedules } from "./topicScheduledSlotSchedules"
import { loadUpcomingStarts } from "./upcomingStarts"

// the stubs go back after each test
afterEach(() => {
	mock.restore()
})

test.skipIf(!isIsolatedInspectionDatabase)("the upcoming starts follow each Topic's own Scans", async () => {
	// now is five minutes past the slot on Monday December 14, 2026
	const now = new Date("2026-12-14T09:05:00Z")
	const ownerId = await insertUser()
	try {
		// a weekly and a daily Topic at 9:00 AM UTC, both due now
		const topicRows = await db
			.insert(topics)
			.values(
				(["weekly", "daily"] as const).map((frequency) => ({
					ownerId,
					name: frequency,
					prompt: "Coffee",
					...toTestScanSchedule({ frequency, scheduledTimeZone: "UTC" }),
				})),
			)
			.returning({ id: topics.id, name: topics.name })
		const topicIdByName = new Map(topicRows.map((topicRow) => [topicRow.name, topicRow.id]))

		// the weekly Topic's Scan is running, and the daily Topic last succeeded a day ago. the owner is past the daily
		// Scans cutoff
		await db.insert(scans).values([
			{ ownerId, topicId: topicIdByName.get("weekly"), status: "running", startedAt: now },
			{
				ownerId,
				topicId: topicIdByName.get("daily"),
				status: "succeeded",
				startedAt: new Date("2026-12-13T09:00:00Z"),
			},
		])
		spyOn(scheduledScanReads, "loadDailyScansCutoffOwnerIds").mockResolvedValue(new Set([ownerId]))

		// read two weeks of starts
		const upcomingStartsByTopicId = await loadUpcomingStarts({
			calendarTopics: await loadTopicScheduledSlotSchedules({ filter: eq(topics.ownerId, ownerId) }, now),
			from: now,
			to: new Date("2026-12-28T00:00:00Z"),
			now,
		})
		const toStartTimes = (topicName: string): string[] | undefined =>
			upcomingStartsByTopicId.get(topicIdByName.get(topicName) ?? "")?.map(({ startsAt }) => startsAt.toISOString())

		// the running Scan takes the weekly slot due now, and the daily Topic waits seven days after its last success
		expect(toStartTimes("weekly")).toEqual(["2026-12-21T09:00:00.000Z"])
		expect(toStartTimes("daily")).toEqual(["2026-12-20T09:00:00.000Z", "2026-12-27T09:00:00.000Z"])
	} finally {
		await db.delete(users).where(eq(users.id, ownerId))
	}
})
