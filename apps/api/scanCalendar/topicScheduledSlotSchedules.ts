// Topics' schedules as their Scheduled Slots read them, for the calendar's writes, its read, and its tools: a scan
// Topic's own schedule, or an inspection Topic's from its owner's plan and its repository

import { type Frequency, isAdminRole } from "@carlnotes/contracts/enums"
import { type InspectionScheduleOptions, toInspectionScanSchedule } from "@carlnotes/contracts/inspectionSchedule"
import { type ScanSchedule, type ScheduledSlotChange, toScanSchedule } from "@carlnotes/contracts/scanSchedule"
import { isInspectionTopic } from "@carlnotes/contracts/topicKinds"
import { db } from "@carlnotes/db"
import { isInspectionBlocked } from "@carlnotes/db/inspectionMetadata"
import { loadScheduleChanges, topicScheduleColumns } from "@carlnotes/db/scheduleChanges"
import { inspectionRepositories } from "@carlnotes/db/schema/inspectionRepositories"
import { topics } from "@carlnotes/db/schema/topics"
import { users } from "@carlnotes/db/schema/users"
import { and, eq, gt, inArray, type SQL } from "drizzle-orm"

// Limit each collection read, including the follow-up changes for its IDs.
export const SCHEDULE_PAGE_SIZE = 100
type ScheduleSelection = { filter: SQL; afterId?: string } | { topicIds: string[] }

// Select the identity and permission fields used by the calendar and schedule editor.
const scheduleTopic = {
	id: topics.id,
	ownerId: topics.ownerId,
	teamId: topics.teamId,
	name: topics.name,
	visibility: topics.visibility,
	topicKind: topics.topicKind,
	inspectionKind: topics.inspectionKind,
	packageSkill: topics.packageSkill,
	// Keep the card counts and image without the Topic's prompt or settings.
	viewerCount: topics.viewerCount,
	subscriberCount: topics.subscriberCount,
	imageHash: topics.imageHash,
	// Read the recurrence, its local clock and its version.
	...topicScheduleColumns,
	scheduledWeekStart: topics.scheduledWeekStart,
	// Distinguish a paused schedule from one that has never started.
	scheduleSetAt: topics.scheduleSetAt,
	schedulePausedAt: topics.schedulePausedAt,
	scheduleVersion: topics.scheduleVersion,
}

// an inspection Topic's schedule as the inspection schedule reads it, whether its repository or its schedule is
// paused, and whether its repository is
type InspectionScheduledSlotSchedule = Pick<
	InspectionScheduleOptions,
	"plan" | "isOwnerAdmin" | "hasInstallation" | "scheduleResumedAt" | "inspectionKind" | "schedule"
> & {
	isPaused: boolean
	isRepositoryPaused: boolean
}

// a Topic's row, its schedule, null for a paused schedule and for an inspection Topic that starts on a push or after
// its kind's days, the frequency its slots follow even while paused, the moves and skips of its slots, and an
// inspection Topic's inspection schedule
export type TopicScheduledSlotSchedule = {
	topic: Pick<typeof topics.$inferSelect, keyof typeof scheduleTopic>
	schedule: ScanSchedule | null
	slotFrequency: Frequency | null
	scheduleChanges: ScheduledSlotChange[]
	inspectionScheduledSlotSchedule: InspectionScheduledSlotSchedule | null
}

/**
 * Returns a Topic's row with its schedule and its moves and skips, or null if no Topic has the id.
 */
export async function loadTopicScheduledSlotSchedule(
	topicId: string,
	now: Date,
): Promise<TopicScheduledSlotSchedule | null> {
	const [topicScheduledSlotSchedule] = await loadTopicScheduledSlotSchedules({ topicIds: [topicId] }, now)
	return topicScheduledSlotSchedule ?? null
}

/**
 * Returns the rows of the Topics a filter names, each with its schedule and its moves and skips.
 */
export async function loadTopicScheduledSlotSchedules(
	selection: ScheduleSelection,
	now: Date,
): Promise<TopicScheduledSlotSchedule[]> {
	// A lookup names its exact IDs. A collection continues after the last Topic returned.
	const filter =
		"topicIds" in selection
			? inArray(topics.id, selection.topicIds)
			: and(selection.filter, selection.afterId ? gt(topics.id, selection.afterId) : undefined)
	const limit = "topicIds" in selection ? selection.topicIds.length : SCHEDULE_PAGE_SIZE

	// Read the Topics, their owners' plans, and each inspection Topic's repository.
	const topicRows = await db
		.select({
			topic: scheduleTopic,
			plan: users.plan,
			ownerRole: users.role,
			scheduledFrequency: inspectionRepositories.scheduledFrequency,
			inspectionWeekOfMonth: inspectionRepositories.scheduledWeekOfMonth,
			githubGrantId: inspectionRepositories.githubGrantId,
			pausedAt: inspectionRepositories.pausedAt,
			accessChange: inspectionRepositories.accessChange,
			scheduleResumedAt: inspectionRepositories.scheduleResumedAt,
		})
		.from(topics)
		.innerJoin(users, eq(users.id, topics.ownerId))
		.leftJoin(inspectionRepositories, eq(inspectionRepositories.topicId, topics.id))
		.where(filter)
		.orderBy(topics.id)
		.limit(limit)

	// each Topic's moves and skips, read at once
	const scheduleChangesByTopicId = await loadScheduleChanges({ now, topicIds: topicRows.map((row) => row.topic.id) })
	return topicRows.map((row) => {
		// a scan Topic's own schedule, null while it is paused
		const { topic } = row
		const isSchedulePaused = topic.schedulePausedAt !== null
		const scheduleChanges = scheduleChangesByTopicId.get(topic.id) ?? []
		if (!isInspectionTopic(topic)) {
			const scanSchedule = isSchedulePaused ? null : toScanSchedule(topic)
			return {
				topic,
				schedule: scanSchedule,
				slotFrequency: topic.frequency,
				scheduleChanges,
				inspectionScheduledSlotSchedule: null,
			}
		}

		// an inspection Topic's frequency and week come from its plan and its repository
		const inspectionScheduledSlotSchedule: InspectionScheduledSlotSchedule = {
			plan: row.plan,
			isOwnerAdmin: isAdminRole(row.ownerRole),
			hasInstallation: !!row.githubGrantId,
			scheduleResumedAt: row.scheduleResumedAt,
			inspectionKind: topic.inspectionKind,
			schedule: {
				...topic,
				scheduledFrequency: row.scheduledFrequency,
				scheduledWeekOfMonth: row.inspectionWeekOfMonth ?? topic.scheduledWeekOfMonth,
			},
			isPaused: isInspectionBlocked(row) || isSchedulePaused,
			isRepositoryPaused: isInspectionBlocked(row),
		}
		const scheduledSlotSchedule = toInspectionScanSchedule({
			...inspectionScheduledSlotSchedule,
			schedule: {
				...inspectionScheduledSlotSchedule.schedule,
				scheduleSetAt:
					row.scheduleResumedAt && row.scheduleResumedAt > topic.scheduleSetAt
						? row.scheduleResumedAt
						: topic.scheduleSetAt,
			},
		})
		const scanSchedule = inspectionScheduledSlotSchedule.isPaused ? null : scheduledSlotSchedule
		return {
			topic,
			schedule: scanSchedule,
			slotFrequency: scheduledSlotSchedule?.frequency ?? null,
			scheduleChanges,
			inspectionScheduledSlotSchedule,
		}
	})
}

/**
 * Returns a paused Topic's schedule with its Pause off, for the muted slots the calendar shows it, or null for a Topic
 * whose Pause is off and for an inspection Topic whose repository is paused.
 */
export function toPausedTopicScheduledSlotSchedule(
	topicScheduledSlotSchedule: TopicScheduledSlotSchedule,
): TopicScheduledSlotSchedule | null {
	// a Topic that is not paused, and a paused repository, which no Pause can turn on again
	const { topic, inspectionScheduledSlotSchedule } = topicScheduledSlotSchedule
	if (!topic.schedulePausedAt || inspectionScheduledSlotSchedule?.isRepositoryPaused) {
		return null
	}

	// an inspection Topic reads its inspection schedule, and a scan Topic its own
	return inspectionScheduledSlotSchedule
		? {
				...topicScheduledSlotSchedule,
				inspectionScheduledSlotSchedule: { ...inspectionScheduledSlotSchedule, isPaused: false },
			}
		: { ...topicScheduledSlotSchedule, schedule: toScanSchedule(topic) }
}
