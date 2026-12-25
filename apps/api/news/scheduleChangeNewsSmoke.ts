// the news smoke's Schedule Change checks, on their own people and Topic: a teammate's move, skip and move of them all
// each make one row for the Topic's editors on their home, their own profile and the Team's news, a follower and a
// reader of another person's profile get none, and an undone move leaves the news

import { SCAN_CALENDAR_PATH } from "@carlnotes/contracts/scanCalendar"
import { DAY_MS, toUtcDay } from "@carlnotes/contracts/time"
import type { NewsEvent } from "@carlnotes/contracts/topicUpdates"
import { db } from "@carlnotes/db"
import { scheduleChanges } from "@carlnotes/db/schema/scanCalendar"
import { teamMembers, teams } from "@carlnotes/db/schema/teams"
import { subscriptions, topics } from "@carlnotes/db/schema/topics"
import { users } from "@carlnotes/db/schema/users"
import type { TopicUpdatesTarget } from "@carlnotes/db/topicUpdatesScope"
import { inArray, like } from "drizzle-orm"
import { undoScheduleChange } from "../scanCalendar/scheduleChangeUndo"
import { readTopicUpdates } from "./readTopicUpdates"

type SmokeCheck = (label: string, passed: boolean, detail?: unknown) => void

// this section's rows, named for the run
const runId = `schedule-news-smoke-${Date.now()}-${Math.random().toString(36).slice(2)}`
const toRunId = (name: string): string => `${runId}-${name}`
const userIds = {
	owner: toRunId("owner"),
	maria: toRunId("maria"),
	follower: toRunId("follower"),
	stranger: toRunId("stranger"),
}
const teamId = toRunId("team")
const topicId = toRunId("ai-news")

// two days from now, as a slot date and as 2:00 PM Pacific on that date, which is 22:00 UTC in winter or 21:00 in
// summer
const scheduledSlotDate = toUtcDay(new Date(Date.now() + 2 * DAY_MS))
const movedTo = new Date(`${scheduledSlotDate}T22:00:00Z`)

// the day after, whose Scan maria skips
const nextScheduledSlotDate = toUtcDay(new Date(Date.parse(scheduledSlotDate) + DAY_MS))

/**
 * Seeds a Team's daily Topic with a follower, saves maria's three changes, checks who reads them, undoes the move,
 * and removes every row it seeded.
 */
export async function checkScheduleChangeNews(check: SmokeCheck): Promise<void> {
	try {
		const moveId = await seedScheduleChanges()

		// the owner's home, their own profile, and the Team's news each hold the three rows, which open the calendar
		const ownerRows = await readScheduleChangeRows({
			profileUserId: userIds.owner,
			userId: userIds.owner,
			place: "home",
		})
		const profileRows = await readScheduleChangeRows({ profileUserId: userIds.owner, userId: userIds.owner })
		const teamRows = await readScheduleChangeRows({ teamId, userId: userIds.owner })
		check("an editor's home holds a row for each Schedule Change", ownerRows.length === 3, ownerRows.length)
		check("an editor's own profile holds them", profileRows.length === 3, profileRows.length)
		check("the Team's news holds them", teamRows.length === 3, teamRows.length)
		check(
			"each row names maria and opens the calendar",
			ownerRows.every((row) => row.actor?.userId === userIds.maria && row.path === SCAN_CALENDAR_PATH),
		)

		// each row's change: the move's new start, the skip's date, and the schedule the move of them all set
		const changesByKind = new Map(ownerRows.map((row) => [row.scheduleChange?.kind, row.scheduleChange]))
		check("the move names its new start", changesByKind.get("move")?.movedTo === movedTo.toISOString())
		check("the skip names its slot's date", changesByKind.get("skip")?.scheduledSlotDate === nextScheduledSlotDate)
		const scheduleSentence = changesByKind.get("moveAll")?.scheduleSentence
		check(
			"the move of them all names its schedule",
			/^Daily at [12]:00 PM PT$/.test(scheduleSentence ?? ""),
			scheduleSentence,
		)

		// a follower, and a stranger reading the owner's profile, get none
		const followerRows = await readScheduleChangeRows({
			profileUserId: userIds.follower,
			userId: userIds.follower,
			place: "home",
		})
		const strangerRows = await readScheduleChangeRows({ profileUserId: userIds.owner, userId: userIds.stranger })
		check("a follower's home holds no Schedule Change", followerRows.length === 0, followerRows.length)
		check("another person's profile holds no Schedule Change", strangerRows.length === 0, strangerRows.length)

		// maria's Undo removes the move's row
		const undoResult = await undoScheduleChange({
			userId: userIds.maria,
			topicId,
			scheduleChangeId: moveId,
			scheduleVersion: 0,
		})
		const afterUndoRows = await readScheduleChangeRows({
			profileUserId: userIds.owner,
			userId: userIds.owner,
			place: "home",
		})
		check("the move is undone", undoResult.status === "undone", undoResult)
		check(
			"an undone change leaves the news",
			afterUndoRows.length === 2 && !afterUndoRows.some((row) => row.id === `scheduleChange:${moveId}`),
			afterUndoRows.length,
		)
	} finally {
		// the Topic's delete takes its changes and follow with it
		await db.delete(topics).where(inArray(topics.id, [topicId]))
		await db.delete(teams).where(inArray(teams.id, [teamId]))
		await db.delete(users).where(like(users.id, `${runId}-%`))
	}
}

// the people, the Team and its Topic, the follow, and maria's move, skip and move of them all, returning the move's id
async function seedScheduleChanges(): Promise<string> {
	// the people, and a Team of the owner and maria
	await db.insert(users).values(
		Object.values(userIds).map((userId) => ({
			id: userId,
			name: userId,
			email: `${userId}@carlnotes.test`,
			username: userId,
			usernameNormalized: userId.replaceAll("-", "").toLowerCase(),
		})),
	)
	await db.insert(teams).values({ id: teamId, name: toRunId("team"), isPublic: true })
	await db.insert(teamMembers).values([
		{ teamId, userId: userIds.owner, role: "leader" },
		{ teamId, userId: userIds.maria, role: "member" },
	])

	// the Team's public daily Topic at 9:00 AM Pacific, which the follower follows
	await db.insert(topics).values({
		id: topicId,
		ownerId: userIds.owner,
		teamId,
		name: "AI News",
		visibility: "public",
		frequency: "daily",
		scheduledTime: "09:00",
		scheduledTimeZone: "America/Los_Angeles",
	})
	await db.insert(subscriptions).values({ topicId, subscriberUserId: userIds.follower })

	// maria moves one Scan, skips the next day's, and moves them all to 2:00 PM, a minute ago by this machine's clock,
	// which the window's end reads
	const savedAt = new Date(Date.now() - 60_000)
	const savedRows = await db
		.insert(scheduleChanges)
		.values([
			{
				topicId,
				userId: userIds.maria,
				createdAt: savedAt,
				kind: "move",
				scheduledSlotDate,
				movedTo,
				previous: { replacedScheduleChange: null },
			},
			{
				topicId,
				userId: userIds.maria,
				createdAt: savedAt,
				kind: "skip",
				scheduledSlotDate: nextScheduledSlotDate,
				previous: { replacedScheduleChange: null },
			},
			{
				topicId,
				userId: userIds.maria,
				createdAt: savedAt,
				kind: "moveAll",
				movedTo: new Date(movedTo.getTime() + 2 * DAY_MS),
				previous: {
					schedule: {
						scheduledTime: "09:00",
						scheduledDayOfWeek: "monday",
						scheduledWeekOfMonth: "first",
						scheduledTimeZone: "America/Los_Angeles",
					},
					clearedScheduleChanges: [],
				},
			},
		])
		.returning({ id: scheduleChanges.id, kind: scheduleChanges.kind })
	return savedRows.find((row) => row.kind === "move")?.id ?? ""
}

// a reader's first page of a week's news, the Schedule Change rows alone
async function readScheduleChangeRows(target: TopicUpdatesTarget & { userId: string }): Promise<NewsEvent[]> {
	const newsPage = await readTopicUpdates({ ...target, window: "week", page: 1, pageSize: 20 })
	return (newsPage?.newsEvents ?? []).filter((newsEvent) => newsEvent.kind === "scheduleChange")
}
