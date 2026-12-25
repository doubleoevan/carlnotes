// the sweep's schedule read on a disposable database covers which Topics are new: a Topic with a completed Scan is not,
// and a Topic without one is
import { expect, test } from "bun:test"
import { db } from "@carlnotes/db"
import { scans } from "@carlnotes/db/schema/scans"
import { topics } from "@carlnotes/db/schema/topics"
import { users } from "@carlnotes/db/schema/users"
import { isIsolatedInspectionDatabase } from "@carlnotes/pipeline/inspections/inspectionRecoveryFixtures"
import { insertUser } from "@carlnotes/pipeline/topicMemorySmokeFixtures"
import { eq } from "drizzle-orm"
import { loadScheduledTopicSlots } from "./scheduledTopicPages"

test.skipIf(!isIsolatedInspectionDatabase)("only a Topic without a completed Scan is new to the sweep", async () => {
	// name each of one owner's Topics after its only Scan
	const now = new Date()
	const ownerId = await insertUser()
	const topicNames = ["succeeded", "failed", "never picked up", "running", "no Scan"]
	try {
		// save every schedule now, so no slot is due
		const topicRows = await db
			.insert(topics)
			.values(topicNames.map((name) => ({ ownerId, name, prompt: "Coffee", scheduleSetAt: now })))
			.returning({ id: topics.id, name: topics.name })
		const topicIdByName = new Map(topicRows.map((topicRow) => [topicRow.name, topicRow.id]))

		// save each Topic's Scan
		await db.insert(scans).values([
			{ ownerId, topicId: topicIdByName.get("succeeded"), status: "succeeded" },
			{ ownerId, topicId: topicIdByName.get("failed"), status: "failed", dispatchedAt: now, pickedUpAt: now },
			{ ownerId, topicId: topicIdByName.get("never picked up"), status: "failed", dispatchedAt: now },
			{ ownerId, topicId: topicIdByName.get("running"), status: "running" },
		])

		// read the Topics that the sweep starts a first Scan for, which records no slot
		const topicNameById = new Map(topicRows.map((topicRow) => [topicRow.id, topicRow.name]))
		const newTopicNames = (await loadScheduledTopicSlots(now))
			.filter((scheduledTopicSlot) => scheduledTopicSlot.scheduledSlotAt === null)
			.flatMap((scheduledTopicSlot) => topicNameById.get(scheduledTopicSlot.topicId) ?? [])

		// only the Topics without a completed Scan are new
		expect(newTopicNames.sort()).toEqual(["never picked up", "no Scan", "running"])
	} finally {
		await db.delete(users).where(eq(users.id, ownerId))
	}
})
