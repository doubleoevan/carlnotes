// the calendar read: the Scans and Inspections that started inside a range, the upcoming starts the sweeps will run
// there, the Topics they belong to, the Scans and Inspections left this UTC month, and the month's estimate on the
// Topics the user pays for

import { effectiveInspectionFrequency } from "@carlnotes/contracts/inspectionSchedule"
import { canScheduleWeeklyInspections, canStartInspectionsOnPush } from "@carlnotes/contracts/plans"
import {
	type CalendarStatusEntry,
	type ScanCalendarEntry,
	type ScanCalendarQuery,
	type ScanCalendarResponse,
	type ScanCalendarTopic,
	type ScanCalendarTopicPage,
	toScanCalendarEntryKind,
} from "@carlnotes/contracts/scanCalendar"
import { SCHEDULED_SLOT_LOOKAHEAD_MS, SCHEDULED_SLOT_LOOKBACK_MS } from "@carlnotes/contracts/scanSchedule"
import { toUtcDay } from "@carlnotes/contracts/time"
import { toTopicImageUrlsOrNull } from "@carlnotes/contracts/topicImages"
import type { UpcomingStart } from "@carlnotes/contracts/upcomingScans"
import { db } from "@carlnotes/db"
import { toVisibleAuthorFilter } from "@carlnotes/db/contentFilters"
import { inspections } from "@carlnotes/db/schema/inspections"
import { scheduleChanges } from "@carlnotes/db/schema/scanCalendar"
import { scans } from "@carlnotes/db/schema/scans"
import { subscriptions, topics } from "@carlnotes/db/schema/topics"
import { users } from "@carlnotes/db/schema/users"
import { toOwningTeamEditFilter, toTopicViewFilter } from "@carlnotes/db/topicPermissions"
import { and, desc, eq, gte, inArray, lt, ne, not, or, type SQL, type SQLWrapper, sql } from "drizzle-orm"
import { toProfileIdentity } from "../avatars"
import { loadLatestPodcastEpisodeSummaries } from "../podcast/latestPodcastEpisodes"
import { toScheduledTimeWithoutSeconds } from "../topic/helpers"
import { type HistoryCursor, loadPastEntries } from "./calendarHistory"
import { loadCalendarMonth } from "./scanCalendarEstimates"
import {
	loadTopicScheduledSlotSchedules,
	SCHEDULE_PAGE_SIZE,
	type TopicScheduledSlotSchedule,
	toPausedTopicScheduledSlotSchedule,
} from "./topicScheduledSlotSchedules"
import { loadUpcomingStarts } from "./upcomingStarts"

// a Topic on the calendar with whether the user may edit it
type CalendarTopicScheduledSlotSchedule = TopicScheduledSlotSchedule & { canEdit: boolean }

// an upcoming start, or a slot of a paused schedule, as an entry shows it
type CalendarEntryStart = Omit<UpcomingStart, "state"> & { state: ScanCalendarEntry["state"] }

type CalendarRead = {
	userId: string
	from: Date
	to: Date
	isFollowedShown: boolean
	cursor?: HistoryCursor
	topicCursor?: string
	routeTopicId?: string
	// Scope tool history to the Topics its response can name.
	isToolRead?: boolean
	now?: Date
}

type ProjectedPage = ScanCalendarTopicPage & {
	editableTopics: TopicScheduledSlotSchedule[]
	upcomingStartsByTopicId: Map<string, UpcomingStart[]>
}

// Start with editable Topics, then fill any remaining room with followed Topics.
async function loadTopicPage(
	{ userId, topicCursor, routeTopicId, isFollowedShown }: CalendarRead,
	now: Date,
): Promise<{
	calendarTopics: CalendarTopicScheduledSlotSchedule[]
	nextTopicCursor: string | null
}> {
	const editableFilter = toOwningTeamEditFilter(userId)
	const scope = routeTopicId ? eq(topics.id, routeTopicId) : undefined
	const afterId = topicCursor?.slice(topicCursor.indexOf(":") + 1)
	const isFollowedCursor = topicCursor?.startsWith("followed:")
	// Resume the editable list unless a prior page reached followed Topics.
	const editableSchedules = isFollowedCursor
		? []
		: await loadTopicScheduledSlotSchedules(
				{
					filter: and(editableFilter, scope) ?? sql`false`,
					afterId,
				},
				now,
			)

	// Fill spare Topic slots with followed schedules the reader cannot edit.
	const remainingTopicSlots = SCHEDULE_PAGE_SIZE - editableSchedules.length
	const followedSchedules =
		remainingTopicSlots && isFollowedShown
			? await loadTopicScheduledSlotSchedules(
					{
						filter: and(toFollowedTopicFilter(userId), not(editableFilter), scope) ?? sql`false`,
						afterId: isFollowedCursor ? afterId : undefined,
					},
					now,
				)
			: []
	// Leave unused followed rows for the next page.
	const calendarTopics = [
		...editableSchedules.map((schedule) => ({ ...schedule, canEdit: true })),
		...followedSchedules.slice(0, remainingTopicSlots).map((schedule) => ({ ...schedule, canEdit: false })),
	]

	// Keep the two lists disjoint even when the first followed Topic shares a page with editable ones.
	const lastCalendarTopic = calendarTopics.at(-1)
	const nextTopicCursor =
		lastCalendarTopic && calendarTopics.length === SCHEDULE_PAGE_SIZE
			? `${lastCalendarTopic.canEdit ? "editable" : "followed"}:${lastCalendarTopic.topic.id}`
			: null
	return { calendarTopics, nextTopicCursor }
}

/** Read a full month's counts alongside one page of Topic cards and past entries. */
export async function loadScanCalendar(options: CalendarRead): Promise<ScanCalendarResponse> {
	const { userId, from, to, isFollowedShown, cursor, isToolRead, now = new Date() } = options
	const page = await projectCalendarTopics(options, now)
	const historyTopics =
		!isToolRead && page.nextTopicCursor
			? selectVisibleCalendarTopicIds(userId, isFollowedShown)
			: page.topics.map((topic) => topic.id)
	// Price editable Topics independently of the displayed page.
	const [history, month] = await Promise.all([
		loadPastEntries(historyTopics, from, to, cursor),
		loadCalendarMonth(options, page, now),
	])

	// Send upcoming entries once and keep past entries in date order.
	return {
		...month,
		nextCursor: history.nextCursor,
		nextTopicCursor: page.nextTopicCursor,
		entries: [...history.entries, ...(cursor ? [] : page.entries)].sort((a, b) => a.startsAt.localeCompare(b.startsAt)),
		topics: page.topics,
	}
}

/** Load later Topic cards and upcoming slots without pricing the month or reading history again. */
export async function loadCalendarTopicPage(options: CalendarRead): Promise<ScanCalendarTopicPage> {
	const { topics, entries, nextTopicCursor } = await projectCalendarTopics(options, options.now ?? new Date())
	return { topics, entries, nextTopicCursor }
}

async function projectCalendarTopics(options: CalendarRead, now: Date): Promise<ProjectedPage> {
	const { userId, from, to } = options
	const { calendarTopics, nextTopicCursor } = await loadTopicPage(options, now)
	const editableTopics = calendarTopics.filter(({ canEdit }) => canEdit)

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

	// Only the selected page needs change authors, player details and projected slots.
	const topicIds = calendarTopics.map(({ topic }) => topic.id)
	const [scheduleChangeAuthors, latestPodcastEpisodeByTopicId] = await Promise.all([
		loadScheduleChangeAuthors({
			userId,
			topicIds,
			editableTopicIds: new Set(editableTopics.map(({ topic }) => topic.id)),
			from: new Date(Math.min(from.getTime(), now.getTime())),
			to: projectionTo,
		}),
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

	return { topics: responseTopics, entries: upcomingEntries, nextTopicCursor, editableTopics, upcomingStartsByTopicId }
}

/** Recheck visibility on each continuation without rebuilding the month's forecasts. */
export function loadCalendarHistory(
	userId: string,
	{ from, to, followed }: ScanCalendarQuery,
	cursor: HistoryCursor,
): ReturnType<typeof loadPastEntries> {
	return loadPastEntries(
		selectVisibleCalendarTopicIds(userId, followed === "true"),
		new Date(from),
		new Date(to),
		cursor,
	)
}

function selectVisibleCalendarTopicIds(userId: string, isFollowedShown: boolean): SQLWrapper {
	return db
		.select({ id: topics.id })
		.from(topics)
		.where(or(toOwningTeamEditFilter(userId), isFollowedShown ? toFollowedTopicFilter(userId) : undefined))
}

/** Check only the latest run of each requested kind on the caller's visible calendar. */
export async function loadRunningCalendarEntries(
	userId: string,
	entries: CalendarStatusEntry[],
): Promise<CalendarStatusEntry[]> {
	// Use the same permission checks as the calendar history, including active follows.
	const visibleTopicIds = selectVisibleCalendarTopicIds(userId, true)
	async function running(kind: CalendarStatusEntry["kind"]): Promise<CalendarStatusEntry[]> {
		const requestedTopicIds = entries.filter((entry) => entry.kind === kind).map((entry) => entry.topicId)
		if (!requestedTopicIds.length) {
			return []
		}

		// Probe one status per Topic using the same ordering as the Topic page.
		const table = kind === "scan" ? scans : inspections
		const latestRun = db
			.select({ status: table.status })
			.from(table)
			.where(eq(table.topicId, topics.id))
			.orderBy(desc(table.startedAt), table.id)
			.limit(1)
			.as("latest")
		// Restrict both the selected IDs and the reader before returning active pairs.
		const rows = await db
			.select({ topicId: topics.id })
			.from(topics)
			.innerJoinLateral(latestRun, sql`true`)
			.where(
				and(
					inArray(topics.id, requestedTopicIds),
					inArray(topics.id, visibleTopicIds),
					eq(latestRun.status, "running"),
				),
			)
		return rows.map(({ topicId }) => ({ topicId, kind }))
	}
	// Issue at most one query for each kind.
	const [runningScans, runningInspections] = await Promise.all([running("scan"), running("inspection")])
	return [...runningScans, ...runningInspections]
}

// the Topics the user follows and may still see
function toFollowedTopicFilter(userId: string): SQL | undefined {
	return and(
		sql`exists (select 1 from ${subscriptions} where ${subscriptions.topicId} = ${topics.id}
			and ${subscriptions.subscriberUserId} = ${userId} and ${subscriptions.isActive} = true)`,
		toTopicViewFilter(userId),
	)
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
