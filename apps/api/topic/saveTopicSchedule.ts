// the one writer of a Topic's schedule: the editor's save, the tools, and the calendar's writes all save the frequency,
// the time, the day, the week, and the time zone through it

import type { StoredScheduledSlotChange } from "@carlnotes/contracts/scanCalendar"
import { toSavedWeekStart } from "@carlnotes/contracts/scheduleSaves"
import { isInspectionTopic } from "@carlnotes/contracts/topicKinds"
import type { UpdateTopicPayload } from "@carlnotes/contracts/topicPayloads"
import type { DbTransaction } from "@carlnotes/db"
import { resolveScheduledInspectionFrequency } from "@carlnotes/db/inspectionPlan"
import { inspectionRepositories } from "@carlnotes/db/schema/inspectionRepositories"
import { scheduleChanges } from "@carlnotes/db/schema/scanCalendar"
import { topics } from "@carlnotes/db/schema/topics"
import { and, eq, gt, sql } from "drizzle-orm"
import { markInspectionCheckDue, type ScheduleVersionConflict } from "../scanCalendar/scheduleVersions"
import { toScheduledTimeWithoutSeconds } from "./helpers"

// the columns that make up a Topic's schedule
const SCHEDULE_FIELD_NAMES = [
	"frequency",
	"scheduledTime",
	"scheduledDayOfWeek",
	"scheduledWeekOfMonth",
	"scheduledTimeZone",
	"scheduledWeekStart",
] as const

// the schedule fields that a save names. a field left out keeps its stored value, and an inspection Topic's
// frequency is read only for an inspection Topic
export type TopicScheduleFields = Partial<Pick<typeof topics.$inferInsert, (typeof SCHEDULE_FIELD_NAMES)[number]>> &
	Partial<Pick<typeof inspectionRepositories.$inferInsert, "scheduledFrequency">>

// what a schedule save did: nothing to change, a new version saved, or a conflict with the version stored now
export type SaveTopicScheduleResult =
	| { status: "unchanged" }
	| { status: "saved"; scheduleVersion: number; clearedScheduleChanges: StoredScheduledSlotChange[] }
	| ScheduleVersionConflict

/**
 * Saves the schedule fields that differ from the Topic's row, and from its repository's for an inspection Topic, in the
 * save's transaction. A time zone is saved if the save names one, or else the saver's device time zone if the save
 * changes another schedule field. A biweekly save that names no week start runs from the week of its first slot, unless
 * it keeps its day. A changed schedule sets the save time, bumps the version, and deletes the Topic's moves whose new
 * time has yet to come, because they moved slots of the old schedule, and returns them. Skips stay. Given the version
 * the writer read, a Topic at another version is a conflict and nothing is written.
 */
export async function saveTopicSchedule(
	transaction: DbTransaction,
	{
		topic,
		scheduleFields,
		scheduleVersion,
		deviceTimeZone,
		now = new Date(),
	}: {
		topic: Pick<typeof topics.$inferSelect, "id" | "topicKind" | (typeof SCHEDULE_FIELD_NAMES)[number]>
		scheduleFields: TopicScheduleFields
		scheduleVersion?: number
		deviceTimeZone?: string
		now?: Date
	},
): Promise<SaveTopicScheduleResult> {
	// an inspection Topic's frequency and week are read from its repository
	const [inspectionRepository] = isInspectionTopic(topic)
		? await transaction
				.select({
					scheduledFrequency: inspectionRepositories.scheduledFrequency,
					scheduledWeekOfMonth: inspectionRepositories.scheduledWeekOfMonth,
				})
				.from(inspectionRepositories)
				.where(eq(inspectionRepositories.topicId, topic.id))
		: []
	const storedFields: Record<string, string | null> = { ...topic, ...inspectionRepository }
	const fieldNames = inspectionRepository
		? [...SCHEDULE_FIELD_NAMES, "scheduledFrequency" as const]
		: SCHEDULE_FIELD_NAMES

	// the named fields that differ from the stored ones. the row's time has seconds that a save's time may leave out
	const changedFields = Object.fromEntries(
		fieldNames.flatMap((fieldName) => {
			const value = scheduleFields[fieldName]
			const isChanged =
				value !== undefined &&
				toComparableScheduleValue(value) !== toComparableScheduleValue(storedFields[fieldName] ?? null)
			return isChanged ? [[fieldName, value]] : []
		}),
	) as TopicScheduleFields
	if (Object.keys(changedFields).length === 0) {
		return { status: "unchanged" }
	}

	// a save that changes the schedule and names no time zone reads in the time zone of the device that saved it
	if (scheduleFields.scheduledTimeZone === undefined && deviceTimeZone && deviceTimeZone !== topic.scheduledTimeZone) {
		changedFields.scheduledTimeZone = deviceTimeZone
	}

	// a scan Topic's save that names no week start stores the one its biweekly schedule runs from, or none
	const isWeekStartSaved = !inspectionRepository && scheduleFields.scheduledWeekStart === undefined
	Object.assign(changedFields, isWeekStartSaved ? toChangedWeekStart({ topic, changedFields, now }) : {})

	// an inspection Topic's frequency and week go on its repository, and every other field on the Topic
	const { scheduledFrequency, scheduledWeekOfMonth, ...changedTopicFields } = changedFields
	const repositoryFields = inspectionRepository ? { scheduledFrequency, scheduledWeekOfMonth } : {}
	const topicFields = inspectionRepository ? changedTopicFields : { ...changedTopicFields, scheduledWeekOfMonth }

	// the new schedule at the next version, guarded by the version the writer read
	const [savedTopic] = await transaction
		.update(topics)
		.set({ ...topicFields, scheduleSetAt: now, scheduleVersion: sql`${topics.scheduleVersion} + 1` })
		.where(
			and(
				eq(topics.id, topic.id),
				scheduleVersion === undefined ? undefined : eq(topics.scheduleVersion, scheduleVersion),
			),
		)
		.returning({ scheduleVersion: topics.scheduleVersion })

	// a writer that read another version saves nothing
	if (!savedTopic) {
		return { status: "conflict" }
	}

	// an inspection Topic's repository takes its frequency and week, and its next check is due now, because a changed
	// schedule can make the next Inspection due earlier. a field left out keeps its stored value, and a new frequency
	// forgets the pushes that came before it
	if (inspectionRepository) {
		const pushWindowFields =
			repositoryFields.scheduledFrequency === undefined ? {} : { firstPushAt: null, latestPushAt: null }
		await transaction
			.update(inspectionRepositories)
			.set({ ...repositoryFields, ...pushWindowFields, nextInspectionCheckAt: now })
			.where(eq(inspectionRepositories.topicId, topic.id))
	}

	// the moves of the old schedule's slots that have yet to run go, and the skips stay
	const clearedRows = await transaction
		.delete(scheduleChanges)
		.where(
			and(eq(scheduleChanges.topicId, topic.id), eq(scheduleChanges.kind, "move"), gt(scheduleChanges.movedTo, now)),
		)
		.returning({ scheduledSlotDate: scheduleChanges.scheduledSlotDate, movedTo: scheduleChanges.movedTo })
	const clearedScheduleChanges = clearedRows.flatMap(({ scheduledSlotDate, movedTo }) =>
		scheduledSlotDate ? [{ kind: "move" as const, scheduledSlotDate, movedTo: movedTo?.toISOString() ?? null }] : [],
	)
	return { status: "saved", scheduleVersion: savedTopic.scheduleVersion, clearedScheduleChanges }
}

/**
 * Saves the schedule an editor sent: the Topic edit's fields or the schedule card's. An inspection Topic's frequency is
 * the one its owner's plan allows.
 */
export async function saveEditedTopicSchedule(
	transaction: DbTransaction,
	topic: typeof topics.$inferSelect,
	payload: Pick<
		UpdateTopicPayload,
		| "frequency"
		| "scheduledTime"
		| "scheduledDayOfWeek"
		| "scheduledFrequency"
		| "scheduledWeekOfMonth"
		| "scheduledTimeZone"
		| "scheduleVersion"
	>,
): Promise<SaveTopicScheduleResult> {
	// the frequency the plan allows for an inspection Topic. a field left out keeps its stored value
	const scheduledFrequency =
		isInspectionTopic(topic) && payload.scheduledFrequency
			? await resolveScheduledInspectionFrequency(
					topic.ownerId,
					topic.inspectionKind,
					payload.scheduledFrequency,
					transaction,
				)
			: undefined
	return saveTopicSchedule(transaction, {
		topic,
		scheduleFields: {
			frequency: payload.frequency,
			scheduledTime: payload.scheduledTime,
			scheduledDayOfWeek: payload.scheduledDayOfWeek,
			scheduledFrequency,
			scheduledWeekOfMonth: payload.scheduledWeekOfMonth,
			scheduledTimeZone: payload.scheduledTimeZone,
		},
		scheduleVersion: payload.scheduleVersion,
	})
}

/**
 * Saves the schedule an editor sent, then its pause at the version the schedule's save left, so a save over another
 * writer's schedule writes nothing.
 */
export async function saveEditedTopicScheduleAndPause(
	transaction: DbTransaction,
	topic: typeof topics.$inferSelect,
	payload: Parameters<typeof saveEditedTopicSchedule>[2] & Pick<UpdateTopicPayload, "isSchedulePaused">,
): Promise<
	| Exclude<SaveTopicScheduleResult, { status: "conflict" }>
	| ScheduleVersionConflict
	| { status: "saved"; scheduleVersion: number }
> {
	// the schedule first, and a conflict stops the save
	const savedSchedule = await saveEditedTopicSchedule(transaction, topic, payload)
	if (savedSchedule.status === "conflict") {
		return savedSchedule
	}

	// the pause, guarded by the version the schedule's save left
	const scheduleVersion =
		savedSchedule.status === "saved"
			? savedSchedule.scheduleVersion
			: (payload.scheduleVersion ?? topic.scheduleVersion)
	const pauseSave = await saveSchedulePause(transaction, {
		topic,
		isSchedulePaused: payload.isSchedulePaused,
		scheduleVersion,
	})
	return pauseSave.status === "unchanged" ? savedSchedule : pauseSave
}

// a schedule value as a save and a row both write it: a time to the minute, and every other value as it is
function toComparableScheduleValue(value: string | null): string | null {
	return value && /^\d\d:\d\d(:\d\d)?$/.test(value) ? toScheduledTimeWithoutSeconds(value) : value
}

// the week start a scan Topic's save stores, if it differs from the stored one
function toChangedWeekStart({
	topic,
	changedFields,
	now,
}: {
	topic: Pick<typeof topics.$inferSelect, (typeof SCHEDULE_FIELD_NAMES)[number]>
	changedFields: TopicScheduleFields
	now: Date
}): TopicScheduleFields {
	const scheduledWeekStart = toSavedWeekStart({ topic, schedule: { ...topic, ...changedFields }, now })
	return scheduledWeekStart === topic.scheduledWeekStart ? {} : { scheduledWeekStart }
}

/**
 * Pauses or resumes a Topic's schedule at the next version, guarded by the version the editor read or the schedule
 * save stored, and changes nothing for a save that names no change to the pause.
 */
async function saveSchedulePause(
	transaction: DbTransaction,
	{
		topic,
		isSchedulePaused,
		scheduleVersion,
	}: { topic: typeof topics.$inferSelect; isSchedulePaused: boolean | undefined; scheduleVersion: number },
): Promise<{ status: "unchanged" } | { status: "saved"; scheduleVersion: number } | ScheduleVersionConflict> {
	// a save that keeps the pause as it is
	if (isSchedulePaused === undefined || isSchedulePaused === (topic.schedulePausedAt !== null)) {
		return { status: "unchanged" }
	}

	// the pause at the next version, or a conflict with a write from a stale read
	const [savedTopic] = await transaction
		.update(topics)
		.set({
			schedulePausedAt: isSchedulePaused ? new Date() : null,
			scheduleVersion: sql`${topics.scheduleVersion} + 1`,
		})
		.where(and(eq(topics.id, topic.id), eq(topics.scheduleVersion, scheduleVersion)))
		.returning({ scheduleVersion: topics.scheduleVersion })
	if (!savedTopic) {
		return { status: "conflict" }
	}

	// a paused inspection Topic is not checked again until it resumes
	if (isSchedulePaused) {
		await transaction
			.update(inspectionRepositories)
			.set({ nextInspectionCheckAt: sql`'infinity'::timestamptz` })
			.where(eq(inspectionRepositories.topicId, topic.id))
	} else {
		// a resumed one is checked now
		await markInspectionCheckDue(transaction, topic.id)
	}
	return { status: "saved", scheduleVersion: savedTopic.scheduleVersion }
}
