// the calendar schedule card's save: the Topic edit's schedule fields and the pause, with the edit's checks

import type { TopicSchedulePayload } from "@carlnotes/contracts/scanCalendar"
import type { DbTransaction } from "@carlnotes/db"
import { db } from "@carlnotes/db"
import { topics } from "@carlnotes/db/schema/topics"
import { refreshChangedTopic } from "@carlnotes/pipeline/topicIndexing"
import { trackEvent } from "@carlnotes/server/analytics"
import { and, eq, sql } from "drizzle-orm"
import { authorizeNewDailyTopic, type DailyFrequencyRejection } from "../topic/saveHelpers"
import { saveEditedTopicSchedule } from "../topic/saveTopicSchedule"
import {
	authorizeScheduleEdit,
	markInspectionCheckDue,
	type ScheduleEditRefusal,
	type ScheduleVersionConflict,
} from "./scheduleVersions"

// what the card's save did: saved at a version, a Topic the user may not see or edit, a daily frequency past the
// owner's limit, or a write from a stale read with the version stored now
export type UpdateTopicScheduleResult =
	| { status: "saved"; scheduleVersion: number }
	| ScheduleEditRefusal
	| ScheduleVersionConflict
	| DailyFrequencyRejection

/**
 * Saves the schedule card's fields for a user who may edit the Topic, through the one schedule writer, with the daily
 * topic limit checked as the Topic's edit checks it, and then its pause.
 */
export async function updateTopicSchedule({
	userId,
	topicId,
	payload,
}: {
	userId: string
	topicId: string
	payload: TopicSchedulePayload
}): Promise<UpdateTopicScheduleResult> {
	// a Topic the user cannot see reads as a missing one, so a private Topic's existence stays hidden
	const [topic] = await db.select().from(topics).where(eq(topics.id, topicId))
	const scheduleEditRefusal = await authorizeScheduleEdit(userId, topic)
	if (!topic || scheduleEditRefusal) {
		return scheduleEditRefusal ?? { status: "missing" }
	}

	// a move onto a daily frequency takes a daily Topic from the owner who funds its scans
	const dailyFrequency = await authorizeNewDailyTopic(topic.ownerId, payload, topic.frequency)
	if (dailyFrequency) {
		return dailyFrequency
	}

	// the schedule through its one writer, then the pause. a save that changes nothing keeps the version
	const scheduleSave = await db.transaction(async (transaction) => {
		const savedSchedule = await saveEditedTopicSchedule(transaction, topic, payload)
		if (savedSchedule.status === "conflict") {
			return savedSchedule
		}

		// the pause, guarded by the version the schedule's save left
		const scheduleVersion = savedSchedule.status === "saved" ? savedSchedule.scheduleVersion : payload.scheduleVersion
		const pauseSave = await saveSchedulePause(transaction, {
			topic,
			isSchedulePaused: payload.isSchedulePaused,
			scheduleVersion,
		})
		return pauseSave.status === "unchanged" ? savedSchedule : pauseSave
	})

	// a conflict returns as it is, and a save that changed nothing returns the version
	if (scheduleSave.status === "conflict") {
		return scheduleSave
	}
	if (scheduleSave.status === "unchanged") {
		return { status: "saved", scheduleVersion: topic.scheduleVersion }
	}

	// the cached copies that show the schedule's sentence, and the save counted by its frequency and its pause
	await refreshChangedTopic({ savedTopic: topic, previousTopic: topic })
	trackEvent("topic_schedule_updated", userId, {
		topicId,
		kind: payload.frequency,
		isSchedulePaused: payload.isSchedulePaused ?? topic.schedulePausedAt !== null,
	})
	return { status: "saved", scheduleVersion: scheduleSave.scheduleVersion }
}

// a pause or a resume of a Topic's schedule at the next version, guarded by the version the card read or the schedule
// save stored, and nothing for a save that names no change to the pause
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

	// a resumed inspection Topic is checked again now
	await markInspectionCheckDue(transaction, topic.id)
	return { status: "saved", scheduleVersion: savedTopic.scheduleVersion }
}
