// schedule save tests: a rename writes no schedule, a time saved from Los Angeles stores its time zone, a changed
// schedule clears the pending moves and keeps the skips, a stale version is a conflict, monthly takes no daily Topic,
// and the edit form's Pause saves after the schedule at the version the schedule's save left
import { afterEach, expect, spyOn, test } from "bun:test"
import { db } from "@carlnotes/db"
import { restoreConnectionPool, type SentQuery, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import type { topics } from "@carlnotes/db/schema/topics"
import * as topicScanAuthorization from "@carlnotes/db/topicScanAuthorization"
import { authorizeNewDailyTopic } from "./saveHelpers"
import { saveEditedTopicScheduleAndPause, saveTopicSchedule, type TopicScheduleFields } from "./saveTopicSchedule"

// the connection pool's own query and the spies, put back after each test
afterEach(() => {
	restoreConnectionPool()
})

// a UTC Topic that has scanned daily at 9:00 since before time zones were stored
const UTC_TOPIC = {
	id: "topic-1",
	topicKind: "topic",
	frequency: "daily",
	scheduledTime: "09:00:00",
	scheduledDayOfWeek: "monday",
	scheduledWeekOfMonth: "first",
	scheduledTimeZone: "UTC",
	scheduledWeekStart: null,
} as const

// the moment each save runs at
const NOW = new Date("2026-12-10T18:00:00Z")

// save the given fields over the UTC Topic, answering the update with the given stored version, or none for a conflict
async function saveScheduleCardFields(
	scheduleFields: TopicScheduleFields,
	{ savedVersion = 4, scheduleVersion }: { savedVersion?: number | null; scheduleVersion?: number } = {},
): Promise<{ result: Awaited<ReturnType<typeof saveTopicSchedule>>; sentQueries: SentQuery[] }> {
	// the update returns the next version, or no row if the version guard fails
	const sentQueries = stubConnectionPool(({ text }) =>
		text.startsWith('update "topics"') && savedVersion !== null ? [[savedVersion]] : [],
	)
	const result = await db.transaction((transaction) =>
		saveTopicSchedule(transaction, { topic: UTC_TOPIC, scheduleFields, scheduleVersion, now: NOW }),
	)
	return { result, sentQueries }
}

test("a rename from Los Angeles names no schedule field and writes nothing", async () => {
	// the editor sends the fields as they stand, and no time zone, because no schedule field changed
	const { result, sentQueries } = await saveScheduleCardFields({ frequency: "daily", scheduledTime: "09:00" })
	expect(result).toEqual({ status: "unchanged" })
	expect(sentQueries).toEqual([])
})

test("a time saved from a device in Los Angeles stores the zone, bumps the version, and clears the pending moves", async () => {
	const { result, sentQueries } = await saveScheduleCardFields({
		scheduledTime: "10:00",
		scheduledTimeZone: "America/Los_Angeles",
	})
	expect(result).toEqual({ status: "saved", scheduleVersion: 4, clearedScheduleChanges: [] })

	// the update names the time, the time zone, the save time, the next version, and the row's update time, and nothing
	// it was not sent
	const [update, deletion] = sentQueries
	expect(update?.text).toStartWith(
		'update "topics" set "scheduled_time" = $1, "scheduled_time_zone" = $2, "schedule_set_at" = $3, "schedule_version" = "topics"."schedule_version" + 1',
	)
	expect(update?.values).toEqual(["10:00", "America/Los_Angeles", NOW.toISOString(), expect.any(String), "topic-1"])

	// the moves that have yet to run go, and the skips stay because only a move is deleted
	expect(deletion?.text).toStartWith('delete from "schedule_changes"')
	expect(deletion?.text).toContain('"schedule_changes"."moved_to" >')
	expect(deletion?.values).toEqual(["topic-1", "move", NOW.toISOString()])
})

test("a zone pressed alone on the zone button is a schedule change", async () => {
	const { result, sentQueries } = await saveScheduleCardFields({ scheduledTimeZone: "America/New_York" })
	expect(result).toEqual({ status: "saved", scheduleVersion: 4, clearedScheduleChanges: [] })
	expect(sentQueries[0]?.values).toContain("America/New_York")
})

test("a save at a version that another writer moved past is a conflict that writes nothing else", async () => {
	// the version guard matches no row, so the save deletes no move
	const { result, sentQueries } = await saveScheduleCardFields(
		{ frequency: "monthly", scheduledWeekOfMonth: "second" },
		{ savedVersion: null, scheduleVersion: 3 },
	)
	expect(result).toEqual({ status: "conflict" })
	expect(sentQueries[0]?.text).toContain('"topics"."schedule_version" = $')
	expect(sentQueries.some(({ text }) => text.startsWith('delete from "schedule_changes"'))).toBe(false)
})

test("a monthly Topic takes no daily Topic, and a daily one past the limit is refused as before", async () => {
	// moving onto monthly reads no allowance at all
	const loadDailyFrequencyAuthorizationSpy = spyOn(topicScanAuthorization, "loadDailyFrequencyAuthorization")
	expect(await authorizeNewDailyTopic("owner-1", { frequency: "monthly" }, "weekly")).toBeNull()
	expect(loadDailyFrequencyAuthorizationSpy).not.toHaveBeenCalled()

	// moving onto daily past the plan's limit is refused with the limit
	loadDailyFrequencyAuthorizationSpy.mockResolvedValue({ status: "quota", limit: 1 })
	expect(await authorizeNewDailyTopic("owner-1", { frequency: "daily" }, "monthly")).toEqual({
		status: "dailyFrequency",
		limit: 1,
	})
	loadDailyFrequencyAuthorizationSpy.mockRestore()
})

test("a save that sets biweekly runs from the week of its first slot, and a time-only save keeps its weeks", async () => {
	// on Thursday December 10, 2026 a Monday slot has passed, so the weeks start on Sunday December 13
	const { result, sentQueries } = await saveScheduleCardFields({ frequency: "biweekly", scheduledDayOfWeek: "monday" })
	expect(result.status).toBe("saved")
	expect(sentQueries[0]?.text).toContain('"scheduled_week_start" = $')
	expect(sentQueries[0]?.values).toContain("2026-12-13")

	// a biweekly Topic whose time alone changes keeps the week it runs from
	const biweeklyTopic = { ...UTC_TOPIC, frequency: "biweekly", scheduledWeekStart: "2026-11-29" } as const
	const keptQueries = stubConnectionPool(({ text }) => (text.startsWith('update "topics"') ? [[5]] : []))
	await db.transaction((transaction) =>
		saveTopicSchedule(transaction, { topic: biweeklyTopic, scheduleFields: { scheduledTime: "10:00" }, now: NOW }),
	)
	expect(keptQueries[0]?.text).not.toContain("scheduled_week_start")
})

// an inspection Topic's week is on its repository: a change of it alone is a schedule change, and its cleared moves
// return for Undo
test("an inspection Topic's week saves on its repository, bumps the version, and returns the moves it cleared", async () => {
	// the repository's monthly schedule, the next version, and one move the save clears
	const movedTo = new Date("2026-12-21T20:00:00Z")
	const sentQueries = stubConnectionPool(({ text }) => {
		if (text.startsWith('select "scheduled_frequency"')) {
			return [["monthly", "first"]]
		}

		// the Topic's write at version 5, and the move its delete returns
		if (text.startsWith('update "topics"')) {
			return [[5]]
		}
		return text.startsWith('delete from "schedule_changes"') ? [["2026-12-07", movedTo.toISOString()]] : []
	})
	const inspectionTopic = { ...UTC_TOPIC, frequency: "weekly", topicKind: "inspection" } as const
	const result = await db.transaction((transaction) =>
		saveTopicSchedule(transaction, {
			topic: inspectionTopic,
			scheduleFields: { scheduledWeekOfMonth: "third", scheduledTimeZone: "UTC" },
			now: NOW,
		}),
	)
	expect(result).toEqual({
		status: "saved",
		scheduleVersion: 5,
		clearedScheduleChanges: [{ kind: "move", scheduledSlotDate: "2026-12-07", movedTo: movedTo.toISOString() }],
	})

	// the Topic takes the save time and the version, and the repository takes the week and a next check due now
	const topicUpdate = sentQueries.find(({ text }) => text.startsWith('update "topics"'))
	expect(topicUpdate?.text).not.toContain('"scheduled_week_of_month"')
	const repositoryUpdate = sentQueries.find(({ text }) => text.startsWith('update "topic_repositories"'))
	expect(repositoryUpdate?.text).toStartWith(
		'update "topic_repositories" set "next_inspection_check_at" = $1, "scheduled_week_of_month" = $2',
	)
	expect(repositoryUpdate?.values).toContain("third")
	expect(repositoryUpdate?.values).toContain(NOW.toISOString())
})

test("a time change that turns the Pause off saves the time, then the resume at the version the time's save left", async () => {
	// a paused Topic at version 3, whose time's save returns version 4 and whose resume returns version 5
	const pausedTopic = {
		...UTC_TOPIC,
		ownerId: "owner-1",
		inspectionKind: null,
		scheduleVersion: 3,
		schedulePausedAt: new Date("2026-12-01T00:00:00Z"),
	} as typeof topics.$inferSelect

	// each Topic update returns the next version
	let savedVersion = 3
	const sentQueries = stubConnectionPool(({ text }) => {
		if (!text.startsWith('update "topics"')) {
			return []
		}
		savedVersion += 1
		return [[savedVersion]]
	})

	// a new time from Los Angeles with the Pause off
	const result = await db.transaction((transaction) =>
		saveEditedTopicScheduleAndPause(transaction, pausedTopic, {
			frequency: "daily",
			scheduledTime: "10:00",
			scheduledDayOfWeek: "monday",
			scheduledTimeZone: "America/Los_Angeles",
			scheduleVersion: 3,
			isSchedulePaused: false,
		}),
	)

	// the resume names the version the time's save stored
	expect(result).toEqual({ status: "saved", scheduleVersion: 5 })
	const updates = sentQueries.filter(({ text }) => text.startsWith('update "topics"'))
	expect(updates).toHaveLength(2)
	expect(updates[1]?.text).toContain('"schedule_paused_at" = $1')
	expect(updates[1]?.values?.[0]).toBeNull()
	expect(updates[1]?.values?.at(-1)).toBe(4)
})

test("a Pause saved alone changes no schedule field and guards the Topic's own version", async () => {
	// a running Topic at version 3, paused from the edit form with no field changed
	const runningTopic = {
		...UTC_TOPIC,
		ownerId: "owner-1",
		inspectionKind: null,
		scheduleVersion: 3,
		schedulePausedAt: null,
	} as typeof topics.$inferSelect
	const sentQueries = stubConnectionPool(({ text }) => (text.startsWith('update "topics"') ? [[4]] : []))
	const result = await db.transaction((transaction) =>
		saveEditedTopicScheduleAndPause(transaction, runningTopic, {
			frequency: "daily",
			scheduledTime: "09:00",
			scheduledDayOfWeek: "monday",
			isSchedulePaused: true,
		}),
	)
	expect(result).toEqual({ status: "saved", scheduleVersion: 4 })
	const topicUpdates = sentQueries.filter(({ text }) => text.startsWith('update "topics"'))
	expect(topicUpdates).toHaveLength(1)
	expect(topicUpdates[0]?.text).toContain('"schedule_paused_at" = $1')
	expect(topicUpdates[0]?.values?.at(-1)).toBe(3)

	// an inspection Topic's repository is not checked again until the Pause is turned off
	const repositoryUpdate = sentQueries.find(({ text }) => text.startsWith('update "topic_repositories"'))
	expect(repositoryUpdate?.text).toContain(`"next_inspection_check_at" = 'infinity'::timestamptz`)
})

test("a new inspection frequency forgets the pushes that came before it, and a new week keeps them", async () => {
	// the repository's monthly schedule, and the Topic's write at version 5
	const sentQueries = stubConnectionPool(({ text }) => {
		if (text.startsWith('select "scheduled_frequency"')) {
			return [["monthly", "first"]]
		}
		return text.startsWith('update "topics"') ? [[5]] : []
	})

	// a save of the given fields that returns its repository update
	const inspectionTopic = { ...UTC_TOPIC, frequency: "weekly", topicKind: "inspection" } as const
	const saveRepositoryFields = async (scheduleFields: Parameters<typeof saveTopicSchedule>[1]["scheduleFields"]) => {
		sentQueries.length = 0
		await db.transaction((transaction) =>
			saveTopicSchedule(transaction, { topic: inspectionTopic, scheduleFields, now: NOW }),
		)
		return sentQueries.find(({ text }) => text.startsWith('update "topic_repositories"'))?.text
	}

	// a switch to On push clears the window, and a week change leaves it
	expect(await saveRepositoryFields({ scheduledFrequency: "push", scheduledTimeZone: "UTC" })).toContain(
		'"first_push_at" = $',
	)
	expect(await saveRepositoryFields({ scheduledWeekOfMonth: "third", scheduledTimeZone: "UTC" })).not.toContain(
		"first_push_at",
	)
})
