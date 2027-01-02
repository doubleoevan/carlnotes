// the guard every schedule write shares: who may edit a Topic's schedule, the conflict a write from a stale read
// returns, and the lock and bump of the Topic's schedule version inside a write

import type { DbTransaction } from "@carlnotes/db"
import { inspectionRepositories } from "@carlnotes/db/schema/inspectionRepositories"
import { topics } from "@carlnotes/db/schema/topics"
import { eq, sql } from "drizzle-orm"
import { isAllowed } from "../authorization"

// a write from a stale read
export type ScheduleVersionConflict = { status: "conflict" }

// a Topic the user may not see, which reads as missing so a private Topic's existence stays hidden, or one they may
// see but not edit
export type ScheduleEditRefusal = { status: "missing" } | { status: "forbidden" }

/**
 * Returns null if the user may edit the Topic's schedule, or why not: missing if the user may not see the Topic, and
 * forbidden if they may see it but not edit it.
 */
export async function authorizeScheduleEdit(
	userId: string,
	topic: Parameters<typeof isAllowed>[2],
): Promise<ScheduleEditRefusal | null> {
	// a Topic the user may not see reads as missing, then one they may not edit is forbidden
	if (!topic || !(await isAllowed(userId, "topic:view", topic))) {
		return { status: "missing" }
	}
	return (await isAllowed(userId, "topic:edit", topic)) ? null : { status: "forbidden" }
}

/**
 * Locks the Topic's row until the write ends and returns a conflict if its schedule is at another version than the
 * writer read.
 */
export async function lockScheduleVersion(
	transaction: DbTransaction,
	topicId: string,
	scheduleVersion: number,
): Promise<ScheduleVersionConflict | null> {
	// the Topic's row, locked until the write ends
	const [lockedTopic] = await transaction
		.select({ scheduleVersion: topics.scheduleVersion })
		.from(topics)
		.where(eq(topics.id, topicId))
		.for("update")
	return lockedTopic?.scheduleVersion === scheduleVersion ? null : { status: "conflict" }
}

/**
 * Bumps the Topic's schedule version and returns the new one.
 */
export async function bumpScheduleVersion(transaction: DbTransaction, topicId: string): Promise<number> {
	// the next version, with an inspection Topic's next check due now
	const [savedTopic] = await transaction
		.update(topics)
		.set({ scheduleVersion: sql`${topics.scheduleVersion} + 1` })
		.where(eq(topics.id, topicId))
		.returning({ scheduleVersion: topics.scheduleVersion })
	await markInspectionCheckDue(transaction, topicId)
	return savedTopic?.scheduleVersion ?? 0
}

/**
 * Makes an inspection Topic's next check due now, because a moved, skipped, resumed or restored slot can make its next
 * Inspection due earlier than the stored check. A scan Topic has no repository row, so nothing changes.
 */
export async function markInspectionCheckDue(transaction: DbTransaction, topicId: string): Promise<void> {
	await transaction
		.update(inspectionRepositories)
		.set({ nextInspectionCheckAt: new Date() })
		.where(eq(inspectionRepositories.topicId, topicId))
}
