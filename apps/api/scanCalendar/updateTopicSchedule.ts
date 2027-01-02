// the calendar schedule card's save: the Topic edit's schedule fields and the pause, with the edit's checks

import type { TopicSchedulePayload } from "@carlnotes/contracts/scanCalendar"
import { db } from "@carlnotes/db"
import { topics } from "@carlnotes/db/schema/topics"
import { refreshChangedTopic } from "@carlnotes/pipeline/topicIndexing"
import { trackEvent } from "@carlnotes/server/analytics"
import { eq } from "drizzle-orm"
import { type FixedSettingRejection, toFixedSettingRejection } from "../topic/fixedTopicSettings"
import { authorizeNewDailyTopic, type DailyFrequencyRejection } from "../topic/saveHelpers"
import { saveEditedTopicScheduleAndPause } from "../topic/saveTopicSchedule"
import { authorizeScheduleEdit, type ScheduleEditRefusal, type ScheduleVersionConflict } from "./scheduleVersions"

// what the card's save did: saved at a version, a Topic the user may not see or edit, a fixed frequency, a daily
// frequency past the owner's limit, or a write from a stale read with the version stored now
export type UpdateTopicScheduleResult =
	| { status: "saved"; scheduleVersion: number }
	| ScheduleEditRefusal
	| FixedSettingRejection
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

	// refuse a new frequency on a Topic with a fixed frequency
	const fixedSettingRejection = toFixedSettingRejection(
		topic,
		payload.frequency === topic.frequency ? [] : ["frequency"],
	)
	if (fixedSettingRejection) {
		return fixedSettingRejection
	}

	// a move onto a daily frequency takes a daily Topic from the owner who funds its scans
	const dailyFrequency = await authorizeNewDailyTopic(topic.ownerId, payload, topic.frequency)
	if (dailyFrequency) {
		return dailyFrequency
	}

	// the schedule through its one writer, then the pause. a save that changes nothing keeps the version
	const scheduleSave = await db.transaction((transaction) =>
		saveEditedTopicScheduleAndPause(transaction, topic, payload),
	)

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
