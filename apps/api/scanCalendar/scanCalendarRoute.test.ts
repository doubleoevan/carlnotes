// scan calendar route tests: a move of one, a skip, a move of them all that clears the moves and keeps the skips,
// Undo of each and "Put it back", a move into the past and off the quarter hour, who may change a schedule, two saves
// from one version, and the Topic's new estimate each write returns to its payer alone
import { afterEach, beforeEach, expect, mock, setSystemTime, spyOn, test } from "bun:test"
import type { ScheduleChangePrevious } from "@carlnotes/contracts/scanCalendar"
import { toTestScanSchedule } from "@carlnotes/contracts/scanCalendarTestFixtures"
import type { ScheduledSlotChange } from "@carlnotes/contracts/scanSchedule"
import { restoreConnectionPool, type SentQuery, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import type { topics } from "@carlnotes/db/schema/topics"
import * as topicIndexing from "@carlnotes/pipeline/topicIndexing"
import { toJsonRequest, toSignedInApp } from "../testSession"
import * as scanCalendarEstimates from "./scanCalendarEstimates"
import { scanCalendarRoute } from "./scanCalendarRoute"
import * as topicScheduledSlotSchedules from "./topicScheduledSlotSchedules"
import * as updateTopicSchedules from "./updateTopicSchedule"

// Wednesday December 9, 2026 at 3:00 PM in Los Angeles
const NOW = new Date("2026-12-09T23:00:00Z")

// a public Team Topic that scans daily at 5:00 PM in Los Angeles, at schedule version 3
const TOPIC = {
	id: "topic-1",
	ownerId: "owner-1",
	teamId: "team-1",
	name: "AI News",
	visibility: "public",
	inspectionKind: null,
	frequency: "daily",
	scheduledTime: "17:00:00",
	scheduledDayOfWeek: "monday",
	scheduledWeekOfMonth: "first",
	scheduledTimeZone: "America/Los_Angeles",
	scheduledWeekStart: null,
	scheduleVersion: 3,
} as unknown as typeof topics.$inferSelect
const SCHEDULE = toTestScanSchedule({ scheduledTime: "17:00:00", scheduleSetAt: new Date("2026-11-01T00:00:00Z") })

// Friday's slot, at 5:00 PM in Los Angeles, and 2:00 PM and 11:00 AM that Friday
const FRIDAY = "2026-12-11"
const FRIDAY_2_PM = "2026-12-11T22:00:00.000Z"
const FRIDAY_11_AM = "2026-12-11T19:00:00.000Z"

// the clock, the Topic's schedule and its moves and skips, and the cached copies, put back after each test
beforeEach(() => {
	setSystemTime(NOW)
	spyOn(topicIndexing, "refreshChangedTopic").mockResolvedValue(undefined)
	spyOn(scanCalendarEstimates, "loadTopicEstimate").mockResolvedValue(TOPIC_ESTIMATE)
})

// the clock and the stubs go back after each test
afterEach(() => {
	setSystemTime()
	mock.restore()
	restoreConnectionPool()
})

test("limit status checks to 100 pairs and read the latest visible run once per kind", async () => {
	// Return one matched pair per query.
	const entries = [
		{ topicId: "coffee", kind: "scan" },
		{ topicId: "books", kind: "inspection" },
	]
	const sent = stubConnectionPool(({ text }) => (text.includes('from "scans"') ? [["coffee"]] : [["books"]]))
	const app = toSignedInApp(scanCalendarRoute, "owner")
	const request = (pairs: typeof entries) => app.request("/scan-calendar/status", toJsonRequest({ entries: pairs }))
	expect((await request(Array(101).fill(entries[0]))).status).toBe(400)
	expect(sent).toHaveLength(0)
	// Both branches must check calendar access and send private results.
	const response = await request(entries)
	expect(response.status).toBe(200)
	expect(response.headers.get("Cache-Control")).toContain("no-store")
	expect(await response.json()).toEqual({ running: entries })
	expect(sent).toHaveLength(2)
	// Check both kinds against the signed-in account.
	for (const { text, values } of sent) {
		expect(text).toContain("lateral")
		expect(text).toContain("subscriptions")
		expect(values).toContain("owner")
	}
})

// the Topic's estimate after a write, for its owner
const TOPIC_ESTIMATE = {
	topicId: "topic-1",
	monthCostCents: 420,
	scheduledLeftCount: 18,
	monthEstimateCents: 1050,
}

// the Topic's schedule with the given moves and skips
function stubTopicScheduledSlotSchedule(scheduleChanges: ScheduledSlotChange[] = []): void {
	spyOn(topicScheduledSlotSchedules, "loadTopicScheduledSlotSchedule").mockResolvedValue({
		topic: TOPIC,
		schedule: SCHEDULE,
		scheduleChanges,
		inspectionScheduledSlotSchedule: null,
		slotFrequency: SCHEDULE.frequency,
	})
}

// a database where the user is an active member of the Topic's Team, or not, the locked version reads each of the
// given versions in turn, and a stored change, a replaced one, and a schedule save return the given rows
function stubScheduleDatabase({
	memberUserId = "owner-1",
	lockedVersions = [3],
	storedScheduleChange = null,
	clearedMoves = [],
}: {
	memberUserId?: string | null
	lockedVersions?: number[]
	storedScheduleChange?: unknown[] | null
	clearedMoves?: unknown[][]
} = {}): SentQuery[] {
	// the versions the lock reads in turn, and the Team's members
	const versions = [...lockedVersions]
	const teamMemberRows = memberUserId
		? [
				["owner-1", "leader"],
				[memberUserId, "member"],
			]
		: [["owner-1", "leader"]]

	// each read's rows, by the first match on its text
	const answers: [(text: string) => boolean, () => unknown[][]][] = [
		// the Team's active members among the user and the owner
		[(text) => text.includes('from "team_members"'), () => teamMemberRows],
		// the locked version, the bumped one, and a schedule save's bumped one
		[(text) => text.startsWith('select "schedule_version" from "topics"'), () => [[versions.shift() ?? 3]]],
		[(text) => text.startsWith('update "topics"'), () => [[4]]],
		// the change an Undo names
		[(text) => text.startsWith('select "id", "topic_id"'), () => (storedScheduleChange ? [storedScheduleChange] : [])],
		// the moves a schedule save clears, and a new change's id
		[(text) => text.startsWith('delete from "schedule_changes"') && text.includes('"moved_to" >'), () => clearedMoves],
		[(text) => text.startsWith('insert into "schedule_changes"'), () => [["change-1"]]],
	]
	return stubConnectionPool(({ text }) => answers.find(([isMatch]) => isMatch(text))?.[1]() ?? [])
}

// a request from the given user to the Topic's schedule changes
function requestScheduleChange(body: unknown, userId = "owner-1"): Promise<Response> {
	return Promise.resolve(
		toSignedInApp(scanCalendarRoute, userId).request("/topics/topic-1/schedule-changes", toJsonRequest(body)),
	)
}

// the insert of a change, and the values it sent
function findInsert(sentQueries: SentQuery[]): SentQuery | undefined {
	return sentQueries.find(({ text }) => text.startsWith('insert into "schedule_changes"'))
}

test("a move of one saves the slot's new time, and a skip saves the slot as skipped", async () => {
	// Friday's Scan moves to 2:00 PM, at the next version
	stubTopicScheduledSlotSchedule()
	const moveQueries = stubScheduleDatabase()
	const moveResponse = await requestScheduleChange({
		kind: "move",
		scheduledSlotDate: FRIDAY,
		movedTo: FRIDAY_2_PM,
		scheduleVersion: 3,
	})
	expect(moveResponse.status).toBe(200)
	expect(await moveResponse.json()).toEqual({
		scheduleChangeId: "change-1",
		scheduleVersion: 4,
		topicEstimate: TOPIC_ESTIMATE,
	})
	expect(scanCalendarEstimates.loadTopicEstimate).toHaveBeenCalledWith({ userId: "owner-1", topicId: "topic-1" })
	expect(findInsert(moveQueries)?.values).toEqual(
		expect.arrayContaining(["topic-1", "owner-1", "move", FRIDAY, FRIDAY_2_PM]),
	)

	// Friday's Scan is skipped, and nothing else of the schedule changes
	restoreConnectionPool()
	const skipQueries = stubScheduleDatabase()
	const skipResponse = await requestScheduleChange({ kind: "skip", scheduledSlotDate: FRIDAY, scheduleVersion: 3 })
	expect(skipResponse.status).toBe(200)
	expect(findInsert(skipQueries)?.values).toEqual(expect.arrayContaining(["skip", FRIDAY]))
	expect(skipQueries.some(({ text }) => text.includes('"scheduled_time" ='))).toBe(false)
})

test("a move of them all rewrites the schedule, clears the moves, keeps the skips, and records them for Undo", async () => {
	// a Topic whose Saturday Scan was skipped and whose Monday Scan was moved
	stubTopicScheduledSlotSchedule([
		{ kind: "skip", scheduledSlotDate: "2026-12-12", movedTo: null },
		{ kind: "move", scheduledSlotDate: "2026-12-14", movedTo: new Date("2026-12-14T23:00:00Z") },
	])
	const sentQueries = stubScheduleDatabase({ clearedMoves: [["2026-12-14", "2026-12-14T23:00:00.000Z"]] })
	const response = await requestScheduleChange({
		kind: "moveAll",
		scheduledSlotDate: FRIDAY,
		movedTo: FRIDAY_11_AM,
		timeZone: "America/Los_Angeles",
		scheduleVersion: 3,
	})
	expect(response.status).toBe(200)

	// the Topic scans daily at 11:00 AM, the moves still to come go, and the skips stay
	const scheduleUpdate = sentQueries.find(({ text }) => text.startsWith('update "topics" set "scheduled_time"'))
	expect(scheduleUpdate?.values).toContain("11:00")
	const clearing = sentQueries.find(({ text }) => text.includes('"moved_to" >'))
	expect(clearing?.values).toContain("move")
	expect(clearing?.values).not.toContain("skip")

	// the record keeps the schedule before and the cleared move, which Undo puts back
	const insert = findInsert(sentQueries)
	expect(insert?.values).toContain("moveAll")
	const previous: ScheduleChangePrevious = {
		schedule: {
			scheduledTime: "17:00:00",
			scheduledDayOfWeek: "monday",
			scheduledWeekOfMonth: "first",
			scheduledTimeZone: "America/Los_Angeles",
			scheduledWeekStart: null,
		},
		clearedScheduleChanges: [{ kind: "move", scheduledSlotDate: "2026-12-14", movedTo: "2026-12-14T23:00:00.000Z" }],
	}
	expect(insert?.values).toContain(JSON.stringify(previous))
	expect(topicIndexing.refreshChangedTopic).toHaveBeenCalledTimes(1)
})

test("Undo of a move puts back the change it replaced, and Put it back undoes a skip", async () => {
	// a move of Friday's Scan that replaced a skip of it
	stubTopicScheduledSlotSchedule([{ kind: "move", scheduledSlotDate: FRIDAY, movedTo: new Date(FRIDAY_2_PM) }])
	const replacedSkip = { kind: "skip", scheduledSlotDate: FRIDAY, movedTo: null }
	const movedRow = [
		"change-1",
		"topic-1",
		"owner-1",
		"move",
		FRIDAY,
		FRIDAY_2_PM,
		{ replacedScheduleChange: replacedSkip },
	]
	const undoQueries = stubScheduleDatabase({ storedScheduleChange: [...movedRow, NOW.toISOString()] })
	const undoResponse = await toSignedInApp(scanCalendarRoute, "owner-1").request(
		"/topics/topic-1/schedule-changes/change-1",
		toJsonRequest({ scheduleVersion: 3 }, "DELETE"),
	)
	expect(undoResponse.status).toBe(200)
	expect(await undoResponse.json()).toEqual({ scheduleVersion: 4, topicEstimate: TOPIC_ESTIMATE })

	// the move goes, and the skip it replaced comes back
	expect(
		undoQueries.some(({ text }) => text.startsWith('delete from "schedule_changes" where "schedule_changes"."id"')),
	).toBe(true)
	expect(findInsert(undoQueries)?.values).toEqual(expect.arrayContaining(["skip", FRIDAY]))

	// Put it back deletes a skip that replaced nothing, and inserts nothing
	restoreConnectionPool()
	const skipRow = ["change-2", "topic-1", "owner-1", "skip", FRIDAY, null, { replacedScheduleChange: null }]
	const putBackQueries = stubScheduleDatabase({ storedScheduleChange: [...skipRow, NOW.toISOString()] })
	const putBackResponse = await toSignedInApp(scanCalendarRoute, "owner-1").request(
		"/topics/topic-1/schedule-changes/change-2",
		toJsonRequest({ scheduleVersion: 3 }, "DELETE"),
	)
	expect(putBackResponse.status).toBe(200)
	expect(findInsert(putBackQueries)).toBeUndefined()
})

test("Undo of a move of them all restores the schedule before it and the moves it cleared", async () => {
	// the record of a move to 11:00 AM that cleared Monday's move
	stubTopicScheduledSlotSchedule()
	const previous: ScheduleChangePrevious = {
		schedule: {
			scheduledTime: "17:00",
			scheduledDayOfWeek: "monday",
			scheduledWeekOfMonth: "first",
			scheduledTimeZone: "America/Los_Angeles",
		},
		clearedScheduleChanges: [{ kind: "move", scheduledSlotDate: "2026-12-14", movedTo: "2026-12-14T23:00:00.000Z" }],
	}
	const moveAllRow = ["change-3", "topic-1", "owner-1", "moveAll", null, FRIDAY_11_AM, previous, NOW.toISOString()]
	spyOn(topicScheduledSlotSchedules, "loadTopicScheduledSlotSchedule").mockResolvedValue({
		topic: { ...TOPIC, scheduledTime: "11:00:00" },
		schedule: { ...SCHEDULE, scheduledTime: "11:00:00" },
		scheduleChanges: [],
		inspectionScheduledSlotSchedule: null,
		slotFrequency: SCHEDULE.frequency,
	})
	const sentQueries = stubScheduleDatabase({ storedScheduleChange: moveAllRow })
	const response = await toSignedInApp(scanCalendarRoute, "owner-1").request(
		"/topics/topic-1/schedule-changes/change-3",
		toJsonRequest({ scheduleVersion: 3 }, "DELETE"),
	)
	expect(response.status).toBe(200)

	// the Topic scans at 5:00 PM again, and Monday's move comes back
	const scheduleUpdate = sentQueries.find(({ text }) => text.startsWith('update "topics" set "scheduled_time"'))
	expect(scheduleUpdate?.values).toContain("17:00")
	expect(findInsert(sentQueries)?.values).toEqual(expect.arrayContaining(["move", "2026-12-14"]))
})

test("a move into the past and a move off the quarter hour are refused and change nothing", async () => {
	// today's 5:00 PM Scan dragged to 1:00 PM today, at 3:00 PM
	stubTopicScheduledSlotSchedule()
	const sentQueries = stubScheduleDatabase()
	const pastResponse = await requestScheduleChange({
		kind: "move",
		scheduledSlotDate: "2026-12-09",
		movedTo: "2026-12-09T21:00:00.000Z",
		scheduleVersion: 3,
	})
	expect(pastResponse.status).toBe(422)
	expect(await pastResponse.json()).toEqual({ error: "refused", reason: "past" })

	// Friday's Scan asked to move to 2:07 PM
	const offQuarterHourResponse = await requestScheduleChange({
		kind: "move",
		scheduledSlotDate: FRIDAY,
		movedTo: "2026-12-11T22:07:00.000Z",
		scheduleVersion: 3,
	})
	expect(await offQuarterHourResponse.json()).toEqual({ error: "refused", reason: "offQuarterHour" })
	expect(findInsert(sentQueries)).toBeUndefined()
})

test("a member of the Topic's Team may move its brew, and a follower and a share-only Team's member may not", async () => {
	// a member of the Team that holds the Topic, who gets no dollars for a Topic the owner pays for
	stubTopicScheduledSlotSchedule()
	spyOn(scanCalendarEstimates, "loadTopicEstimate").mockRestore()
	spyOn(topicScheduledSlotSchedules, "loadTopicScheduledSlotSchedules").mockResolvedValue([
		{
			topic: TOPIC,
			schedule: SCHEDULE,
			scheduleChanges: [],
			inspectionScheduledSlotSchedule: null,
			slotFrequency: SCHEDULE.frequency,
		},
	])
	const move = { kind: "move", scheduledSlotDate: FRIDAY, movedTo: FRIDAY_2_PM, scheduleVersion: 3 }
	stubScheduleDatabase({ memberUserId: "member-1" })
	const memberResponse = await requestScheduleChange(move, "member-1")
	expect(memberResponse.status).toBe(200)
	expect(await memberResponse.json()).toMatchObject({ topicEstimate: null })

	// a follower and a member of a Team the Topic is only shared with are not members of the Team that holds it
	for (const userId of ["follower-1", "shared-team-member-1"]) {
		restoreConnectionPool()
		const sentQueries = stubScheduleDatabase({ memberUserId: null })
		const response = await requestScheduleChange(move, userId)
		expect(response.status).toBe(403)
		expect(findInsert(sentQueries)).toBeUndefined()
	}
})

test("two saves from one version save the first, and the second is a conflict that changes nothing", async () => {
	// both editors read version 3, and the first save moves the Topic to version 4
	stubTopicScheduledSlotSchedule()
	const sentQueries = stubScheduleDatabase({ lockedVersions: [3, 4] })
	const firstResponse = await requestScheduleChange({
		kind: "move",
		scheduledSlotDate: FRIDAY,
		movedTo: FRIDAY_2_PM,
		scheduleVersion: 3,
	})
	expect(firstResponse.status).toBe(200)

	// the second, to 4:00 PM, from the stale read is a conflict that writes nothing
	const secondResponse = await requestScheduleChange({
		kind: "move",
		scheduledSlotDate: FRIDAY,
		movedTo: "2026-12-12T00:00:00.000Z",
		scheduleVersion: 3,
	})
	expect(secondResponse.status).toBe(409)
	expect(await secondResponse.json()).toEqual({ error: "conflict" })
	expect(sentQueries.filter(({ text }) => text.startsWith('insert into "schedule_changes"'))).toHaveLength(1)
})

test("a frequency change from the popup returns the Topic's new version and estimate", async () => {
	// the schedule card saves the Topic as weekly
	const updateTopicSchedule = spyOn(updateTopicSchedules, "updateTopicSchedule").mockResolvedValue({
		status: "saved",
		scheduleVersion: 5,
	})
	const body = {
		frequency: "weekly",
		scheduledTime: "09:00",
		scheduledDayOfWeek: "wednesday",
		scheduledTimeZone: "America/Los_Angeles",
		scheduleVersion: 4,
	}
	const response = await toSignedInApp(scanCalendarRoute, "owner-1").request(
		"/topics/topic-1/schedule",
		toJsonRequest(body, "PATCH"),
	)
	expect(response.status).toBe(200)
	expect(await response.json()).toEqual({ scheduleVersion: 5, topicEstimate: TOPIC_ESTIMATE })
	expect(updateTopicSchedule).toHaveBeenCalledWith({
		userId: "owner-1",
		topicId: "topic-1",
		payload: expect.objectContaining(body),
	})
})
