// the one check for an Inspection on a Topic that is not public. only a reader whose access was just checked may open
// the Inspection's page, its files, and its podcast episodes
import { isInspectionTopic } from "@carlnotes/contracts/topicKinds"
import type { topics } from "@carlnotes/db/schema/topics"

/**
 * Returns whether a Topic runs Inspections and is not public.
 */
export function isRestrictedInspection(topic: Pick<typeof topics.$inferSelect, "topicKind" | "visibility">): boolean {
	return isInspectionTopic(topic) && topic.visibility !== "public"
}
