// the calendar read: the Scans and Inspections that started inside a range, the upcoming starts the sweeps will run
// there, the Topics they belong to, the Scans and Inspections left this UTC month, and the month's estimate on the
// Topics the user pays for

import { type TopicKind, topicKinds } from "@carlnotes/contracts/enums"
import { effectiveInspectionFrequency } from "@carlnotes/contracts/inspectionSchedule"
import { canScheduleWeeklyInspections, canStartInspectionsOnPush } from "@carlnotes/contracts/plans"
import {
	type ScanCalendarEntry,
	type ScanCalendarResponse,
	type ScanCalendarTopic,
	toScanCalendarEntryKind,
} from "@carlnotes/contracts/scanCalendar"
import { SCHEDULED_SLOT_LOOKAHEAD_MS, SCHEDULED_SLOT_LOOKBACK_MS } from "@carlnotes/contracts/scanSchedule"
import { toUtcDay } from "@carlnotes/contracts/time"
import { toTopicImageUrlsOrNull } from "@carlnotes/contracts/topicImages"
import { INSPECTION_TOPIC_KINDS, SCAN_TOPIC_KINDS } from "@carlnotes/contracts/topicKinds"
import { toMonthRemainingStartCount, type UpcomingStart } from "@carlnotes/contracts/upcomingScans"
import { db } from "@carlnotes/db"
import { toVisibleAuthorFilter } from "@carlnotes/db/contentFilters"
import { inspections } from "@carlnotes/db/schema/inspections"
import { scheduleChanges } from "@carlnotes/db/schema/scanCalendar"
import { scans } from "@carlnotes/db/schema/scans"
import { subscriptions, topics } from "@carlnotes/db/schema/topics"
import { users } from "@carlnotes/db/schema/users"
import { toOwningTeamEditFilter, toTopicViewFilter } from "@carlnotes/db/topicPermissions"
import { and, eq, gte, inArray, lt, ne, not, type SQL, sql } from "drizzle-orm"
import { toProfileIdentity } from "../avatars"
import { loadLatestPodcastEpisodeSummaries } from "../podcast/latestPodcastEpisodes"
import { toScheduledTimeWithoutSeconds } from "../topic/helpers"
import { loadScanCalendarEstimate } from "./scanCalendarEstimates"
import {
	loadTopicScheduledSlotSchedules,
	type TopicScheduledSlotSchedule,
	toPausedTopicScheduledSlotSchedule,
} from "./topicScheduledSlotSchedules"
import { loadUpcomingStarts } from "./upcomingStarts"

// a Topic on the calendar with whether the user may edit it
type CalendarTopicScheduledSlotSchedule = TopicScheduledSlotSchedule & { canEdit: boolean }

// an upcoming start, or a slot of a paused schedule, as an entry shows it
type CalendarEntryStart = Omit<UpcomingStart, "state"> & { state: ScanCalendarEntry["state"] }

/**
 * Returns the calendar of the Topics a user owns or may edit through their Team, and of the Topics they follow while
 * those are shown: the range's entries, past and upcoming, the Topics, and the Scans and Inspections left this UTC
 * month on the Topics the user may edit, with the month's estimate on the Topics they pay for.
 */
export async function loadScanCalendar({
	userId,
	from,
	to,
	isFollowedShown,
	now = new Date(),
}: {
	userId: string
	from: Date
	to: Date
	isFollowedShown: boolean
	now?: Date
}): Promise<ScanCalendarResponse> {
	// the Topics the user may edit, then the followed Topics they may see but not edit
	const editableFilter = toOwningTeamEditFilter(userId)
	const editableTopics = (await loadTopicScheduledSlotSchedules(editableFilter, now)).map(
		(topicScheduledSlotSchedule) => ({
			...topicScheduledSlotSchedule,
			canEdit: true,
		}),
	)
	const followedTopics = isFollowedShown
		? (await loadTopicScheduledSlotSchedules(and(toFollowedTopicFilter(userId), not(editableFilter)), now)).map(
				(topicScheduledSlotSchedule) => ({ ...topicScheduledSlotSchedule, canEdit: false }),
			)
		: []
	const calendarTopics: CalendarTopicScheduledSlotSchedule[] = [...editableTopics, ...followedTopics]

	// each Topic's upcoming starts from the range's start, far enough ahead for its next, and the slots a paused
	// schedule would have, which show muted and count for nothing
	const projectionTo = new Date(Math.max(to.getTime(), now.getTime() + SCHEDULED_SLOT_LOOKAHEAD_MS))

	// a paused Topic projects the slots its schedule would have, in the same read as every other Topic
	const pausedTopicIds = new Set<string>()
	const projectedTopics = calendarTopics.map((calendarTopic) => {
		const pausedTopic = toPausedTopicScheduledSlotSchedule(calendarTopic)
		if (pausedTopic) {
			pausedTopicIds.add(calendarTopic.topic.id)
		}
		return pausedTopic ?? calendarTopic
	})

	// every Topic's starts in one read
	const startsByTopicId = await loadUpcomingStarts({ calendarTopics: projectedTopics, from, to: projectionTo, now })

	// a paused Topic's slots show muted with no retry, and every other Topic's starts are its upcoming starts
	const upcomingStartsByTopicId = new Map([...startsByTopicId].filter(([topicId]) => !pausedTopicIds.has(topicId)))
	const pausedStartsByTopicId = new Map([...startsByTopicId].filter(([topicId]) => pausedTopicIds.has(topicId)))

	// the range's past Scans and Inspections, the upcoming starts, who changed each slot, the month's estimate, and
	// each Topic's latest podcast episode the user may listen to
	const topicIds = calendarTopics.map(({ topic }) => topic.id)
	const [pastEntries, scheduleChangeAuthors, estimate, latestPodcastEpisodeByTopicId] = await Promise.all([
		loadPastEntries(topicIds, from, to),
		loadScheduleChangeAuthors({
			userId,
			topicIds,
			editableTopicIds: new Set(editableTopics.map(({ topic }) => topic.id)),
			from: new Date(Math.min(from.getTime(), now.getTime())),
			to: projectionTo,
		}),
		loadScanCalendarEstimate({ userId, topicScheduledSlotSchedules: editableTopics, upcomingStartsByTopicId, now }),
		loadLatestPodcastEpisodeSummaries(
			calendarTopics.map(({ topic }) => topic),
			userId,
		),
	])
	const upcomingEntries = calendarTopics.flatMap(({ topic }) =>
		[
			...(upcomingStartsByTopicId.get(topic.id) ?? []),
			...(pausedStartsByTopicId.get(topic.id) ?? []).filter(({ state }) => state !== "retry").map(toPausedStart),
		]
			.filter(({ startsAt }) => startsAt >= from && startsAt < to)
			.map((upcomingStart) => toUpcomingEntry(topic, upcomingStart, scheduleChangeAuthors)),
	)

	// the Topics as the calendar shows them, each with its counts, its latest podcast episode, its next start, and its
	// next slot's entry
	const responseTopics = calendarTopics.map(
		({ topic, slotFrequency, inspectionScheduledSlotSchedule, canEdit }): ScanCalendarTopic => ({
			id: topic.id,
			name: topic.name,
			topicKind: topic.topicKind,
			inspectionKind: topic.inspectionKind,
			packageSkill: topic.packageSkill,
			image: toTopicImageUrlsOrNull(topic.id, topic.imageHash),
			viewerCount: topic.viewerCount,
			subscriberCount: topic.subscriberCount,
			latestPodcastEpisode: latestPodcastEpisodeByTopicId.get(topic.id) ?? null,
			frequency: topic.frequency,
			scheduledTime: toScheduledTimeWithoutSeconds(topic.scheduledTime),
			scheduledDayOfWeek: topic.scheduledDayOfWeek,
			scheduledWeekOfMonth:
				inspectionScheduledSlotSchedule?.schedule.scheduledWeekOfMonth ?? topic.scheduledWeekOfMonth,
			scheduledTimeZone: topic.scheduledTimeZone,
			scheduledWeekStart: topic.scheduledWeekStart,
			scheduledFrequency: inspectionScheduledSlotSchedule
				? (effectiveInspectionFrequency(inspectionScheduledSlotSchedule) ?? null)
				: null,
			slotFrequency,
			canScheduleWeekly:
				canEdit &&
				!!inspectionScheduledSlotSchedule &&
				canScheduleWeeklyInspections(
					inspectionScheduledSlotSchedule.plan ?? "unknown",
					inspectionScheduledSlotSchedule.inspectionKind,
					!!inspectionScheduledSlotSchedule.hasInstallation,
				),
			canStartOnPush:
				canEdit &&
				!!inspectionScheduledSlotSchedule &&
				canStartInspectionsOnPush(
					inspectionScheduledSlotSchedule.plan ?? "unknown",
					!!inspectionScheduledSlotSchedule.hasInstallation,
					inspectionScheduledSlotSchedule.isOwnerAdmin,
				),
			scheduleVersion: topic.scheduleVersion,
			isSchedulePaused: topic.schedulePausedAt !== null,
			canEdit,
			nextStartsAt:
				upcomingStartsByTopicId
					.get(topic.id)
					?.find(({ state }) => state !== "skipped")
					?.startsAt.toISOString() ?? null,
			nextEntry: toNextScheduledSlotEntry(topic, upcomingStartsByTopicId.get(topic.id) ?? [], scheduleChangeAuthors),
		}),
	)

	// the Scans and Inspections still to start this UTC month on the Topics of some kinds that the user may edit,
	// whatever the range
	const toRemainingCount = (countedTopicKinds: TopicKind[]): number =>
		toMonthRemainingStartCount(
			editableTopics
				.filter(({ topic }) => countedTopicKinds.includes(topic.topicKind))
				.flatMap(({ topic }) => upcomingStartsByTopicId.get(topic.id) ?? []),
			now,
		)
	return {
		entries: [...pastEntries, ...upcomingEntries].sort((left, right) => left.startsAt.localeCompare(right.startsAt)),
		topics: responseTopics,
		scansLeftCount: toRemainingCount(SCAN_TOPIC_KINDS),
		skillsLeftCount: toRemainingCount(["skill"]),
		inspectionsLeftCount: toRemainingCount(INSPECTION_TOPIC_KINDS),
		remainingCountsByTopicKind: Object.fromEntries(
			topicKinds.map((topicKind) => [topicKind, toRemainingCount([topicKind])]),
		),
		estimate,
	}
}

// the Topics the user follows and may still see
function toFollowedTopicFilter(userId: string): SQL | undefined {
	return and(
		sql`exists (select 1 from ${subscriptions} where ${subscriptions.topicId} = ${topics.id}
			and ${subscriptions.subscriberUserId} = ${userId} and ${subscriptions.isActive} = true)`,
		toTopicViewFilter(userId),
	)
}

// the range's Scans and Inspections, whatever started them
async function loadPastEntries(topicIds: string[], from: Date, to: Date): Promise<ScanCalendarEntry[]> {
	// no Topic reads nothing
	if (topicIds.length === 0) {
		return []
	}

	// the Scans and the Inspections that started inside the range
	const [scanRows, inspectionRows] = await Promise.all([
		db
			.select({ id: scans.id, topicId: scans.topicId, status: scans.status, startedAt: scans.startedAt })
			.from(scans)
			.where(and(inArray(scans.topicId, topicIds), gte(scans.startedAt, from), lt(scans.startedAt, to))),
		db
			.select({
				id: inspections.id,
				topicId: inspections.topicId,
				status: inspections.status,
				startedAt: inspections.startedAt,
			})
			.from(inspections)
			.where(
				and(inArray(inspections.topicId, topicIds), gte(inspections.startedAt, from), lt(inspections.startedAt, to)),
			),
	])

	// each Scan and Inspection as an entry. a past Scan opens its note by its id
	const toPastEntry = (
		kind: ScanCalendarEntry["kind"],
		{
			id,
			topicId,
			status,
			startedAt,
		}: { id: string; topicId: string | null; status: ScanCalendarEntry["state"]; startedAt: Date },
	): ScanCalendarEntry[] =>
		topicId
			? [
					{
						id,
						topicId,
						kind,
						state: status,
						startsAt: startedAt.toISOString(),
						scanId: kind === "scan" ? id : null,
						scheduledSlotDate: null,
						scheduleChange: null,
					},
				]
			: []
	return [
		...scanRows.flatMap((scanRow) => toPastEntry("scan", scanRow)),
		...inspectionRows.flatMap((inspectionRow) => toPastEntry("inspection", inspectionRow)),
	]
}

// the move or the skip of each slot the range can show, with who made it, keyed by the Topic and the slot's date
async function loadScheduleChangeAuthors({
	userId,
	topicIds,
	editableTopicIds,
	from,
	to,
}: {
	userId: string
	topicIds: string[]
	editableTopicIds: Set<string>
	from: Date
	to: Date
}): Promise<Map<string, NonNullable<ScanCalendarEntry["scheduleChange"]>>> {
	// no Topic reads nothing
	const scheduleChangeAuthors = new Map<string, NonNullable<ScanCalendarEntry["scheduleChange"]>>()
	if (topicIds.length === 0) {
		return scheduleChangeAuthors
	}

	// the slot dates a move can bring into the range: a month either side
	const changeRows = await db
		.select({
			id: scheduleChanges.id,
			topicId: scheduleChanges.topicId,
			kind: scheduleChanges.kind,
			scheduledSlotDate: scheduleChanges.scheduledSlotDate,
			author: {
				userId: users.id,
				username: users.username,
				avatarSource: users.avatarSource,
				avatarKey: users.avatarKey,
			},
		})
		.from(scheduleChanges)
		.leftJoin(users, and(eq(users.id, scheduleChanges.userId), toVisibleAuthorFilter(userId, scheduleChanges.userId)))
		.where(
			and(
				inArray(scheduleChanges.topicId, topicIds),
				ne(scheduleChanges.kind, "moveAll"),
				gte(scheduleChanges.scheduledSlotDate, toUtcDay(new Date(from.getTime() - SCHEDULED_SLOT_LOOKBACK_MS))),
				lt(scheduleChanges.scheduledSlotDate, toUtcDay(new Date(to.getTime() + SCHEDULED_SLOT_LOOKBACK_MS))),
			),
		)

	// keyed for the entries. a move or a skip always names its slot's date, and only an editor sees who made it
	for (const { id, topicId, kind, scheduledSlotDate, author } of changeRows) {
		if (kind !== "moveAll" && scheduledSlotDate) {
			const authorIdentity = editableTopicIds.has(topicId) ? toProfileIdentity(author) : null
			scheduleChangeAuthors.set(`${topicId}:${scheduledSlotDate}`, {
				id,
				kind,
				username: authorIdentity?.username ?? null,
				author: authorIdentity,
			})
		}
	}
	return scheduleChangeAuthors
}

// a slot of a paused schedule, which keeps its skip
function toPausedStart(upcomingStart: UpcomingStart): CalendarEntryStart {
	return { ...upcomingStart, state: upcomingStart.state === "skipped" ? "skipped" : "paused" }
}

// an upcoming start as an entry. a slot names its change, if it has one
function toUpcomingEntry(
	topic: CalendarTopicScheduledSlotSchedule["topic"],
	{ scheduledSlotDate, startsAt, state }: CalendarEntryStart,
	scheduleChangeAuthors: Map<string, NonNullable<ScanCalendarEntry["scheduleChange"]>>,
): ScanCalendarEntry {
	return {
		id: `${topic.id}:${scheduledSlotDate ?? startsAt.toISOString()}`,
		topicId: topic.id,
		kind: toScanCalendarEntryKind(topic),
		state,
		startsAt: startsAt.toISOString(),
		scanId: null,
		scheduledSlotDate,
		scheduleChange: scheduledSlotDate ? (scheduleChangeAuthors.get(`${topic.id}:${scheduledSlotDate}`) ?? null) : null,
	}
}

// a Topic's next Scheduled Slot as an entry, skipped or not, and never a retry, which has no slot to change
function toNextScheduledSlotEntry(
	topic: CalendarTopicScheduledSlotSchedule["topic"],
	upcomingStarts: UpcomingStart[],
	scheduleChangeAuthors: Map<string, NonNullable<ScanCalendarEntry["scheduleChange"]>>,
): ScanCalendarEntry | null {
	const nextStart = upcomingStarts.find(({ scheduledSlotDate, state }) => scheduledSlotDate && state !== "retry")
	return nextStart ? toUpcomingEntry(topic, nextStart, scheduleChangeAuthors) : null
}
