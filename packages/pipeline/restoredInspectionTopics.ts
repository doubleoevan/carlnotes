import type { Visibility } from "@carlnotes/contracts/enums"
import { db } from "@carlnotes/db"
import { topics } from "@carlnotes/db/schema/topics"
import { runWithConcurrency } from "@carlnotes/server/concurrency"
import { reportErrorName } from "@carlnotes/server/monitoring"
import { and, eq } from "drizzle-orm"
import { refreshChangedTopic } from "./topicIndexing"

// Keep names and private repository details out of Temporal input and history.
export type RestoredInspectionTopic = {
	topicId: string
	ownerId: string
	teamId: string | null
	previousVisibility: Visibility
}

/** Refresh each restored Topic as it exists when the job runs, including on a retry. */
export async function refreshRestoredInspectionTopics(restoredTopics: RestoredInspectionTopic[]): Promise<void> {
	await runWithConcurrency(restoredTopics, 4, async ({ topicId, ownerId, teamId, previousVisibility }) => {
		try {
			// Skip removed and transferred Topics. A delayed callback cannot make a Topic public.
			const [topic] = await db
				.select({ id: topics.id, name: topics.name, visibility: topics.visibility })
				.from(topics)
				.where(and(eq(topics.id, topicId), eq(topics.ownerId, ownerId)))
			if (!topic) {
				return
			}

			// Purge stale copies even if the Topic went private again while the job waited.
			await refreshChangedTopic({
				savedTopic: topic,
				previousTopic: { ownerId, teamId, visibility: previousVisibility, name: topic.name },
				shouldPurgePublicCopies: topic.visibility !== "public",
			})
		} catch (error) {
			reportErrorName(error, "inspection", { topicId, step: "refreshChangedTopic" })
		}
	})
}
