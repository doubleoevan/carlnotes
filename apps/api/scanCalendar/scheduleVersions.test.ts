// a schedule version bump: the Topic's next version, and an inspection Topic's next check made due at once

import { expect, test } from "bun:test"
import type { DbTransaction } from "@carlnotes/db"
import { inspectionRepositories } from "@carlnotes/db/schema/inspectionRepositories"
import { topics } from "@carlnotes/db/schema/topics"
import { bumpScheduleVersion } from "./scheduleVersions"

// a transaction that records each table an update writes and the values it sets
function toRecordingTransaction(): { transaction: DbTransaction; updates: { table: unknown; values: unknown }[] } {
	const updates: { table: unknown; values: unknown }[] = []
	const transaction = {
		update: (table: unknown) => ({
			set: (values: unknown) => {
				updates.push({ table, values })
				const where = () => Object.assign(Promise.resolve([]), { returning: async () => [{ scheduleVersion: 4 }] })
				return { where }
			},
		}),
	}
	return { transaction: transaction as unknown as DbTransaction, updates }
}

test("a bump returns the next version and makes the Topic's next Inspection check due now", async () => {
	// bump the version through the recording transaction
	const { transaction, updates } = toRecordingTransaction()
	const before = Date.now()
	const scheduleVersion = await bumpScheduleVersion(transaction, "topic-1")

	// the Topic takes the next version and its repository's next check is due at once
	expect(scheduleVersion).toBe(4)
	expect(updates.map(({ table }) => table)).toEqual([topics, inspectionRepositories])
	const repositoryValues = updates[1]?.values as { nextInspectionCheckAt: Date } | undefined
	expect(repositoryValues?.nextInspectionCheckAt.getTime()).toBeGreaterThanOrEqual(before)
})
