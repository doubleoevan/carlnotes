// deleting a topic from its page or the admin console, once the access gate allows it

import { db } from "@carlnotes/db"
import { topics } from "@carlnotes/db/schema/topics"
import { deleteAllowedTopic } from "@carlnotes/pipeline/topicDeletion"
import { eq } from "drizzle-orm"
import { isAllowed } from "../authorization"
import type { AnalyticsProperties } from "../currentUser"

/**
 * Deletes a topic and everything it includes. Only allowed by an owner or admin.
 */
export async function deleteTopic(
	userId: string,
	topicId: string,
	analyticsProperties: AnalyticsProperties,
): Promise<boolean> {
	// authorize the delete through the access gate: owner, or admin
	const [topic] = await db.select().from(topics).where(eq(topics.id, topicId))
	if (!topic || !(await isAllowed(userId, "topic:delete", topic))) {
		return false
	}

	// delete the topic, run its cleanup, and rebuild its Dashboards
	await deleteAllowedTopic({ topic, actingUserId: userId, analyticsProperties })
	return true
}
