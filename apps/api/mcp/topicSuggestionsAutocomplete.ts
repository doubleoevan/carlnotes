import { toTopicPath } from "@carlnotes/contracts/seo"
import type { SuggestedTopic } from "@carlnotes/contracts/topicSuggestions"
import { TOPIC_SUGGESTIONS_PAGE_SIZE } from "@carlnotes/contracts/topicSuggestions"
import { db } from "@carlnotes/db"
import { topics } from "@carlnotes/db/schema/topics"
import { toPersonalSourcesTopicFilter } from "@carlnotes/db/topicPermissions"
import { appUrl } from "@carlnotes/server/appUrl"
import { and, ilike } from "drizzle-orm"
import { fromCursor, packPageFromWindow } from "./results"

/**
 * Returns literal editable Topic-name suggestions without a model call or a write.
 */
export async function suggestTopicNames({
	userId,
	query = "",
	cursor,
}: {
	userId: string
	query?: string
	cursor?: string
}): Promise<{ topics: SuggestedTopic[]; nextCursor: string | null }> {
	// the same edit authority as the other suggestions, from the cursor's offset
	const editable = toPersonalSourcesTopicFilter(userId)
	const offset = fromCursor(cursor ?? null)
	// one name past the page's five, so the page knows if more follow. Literal search characters are escaped
	const rows = await db
		.select({ id: topics.id, name: topics.name, topicKind: topics.topicKind })
		.from(topics)
		.where(and(editable, ilike(topics.name, `%${query.replace(/[\\%_]/g, "\\$&")}%`)))
		.orderBy(topics.name, topics.id)
		.offset(offset)
		.limit(TOPIC_SUGGESTIONS_PAGE_SIZE + 1)
	// each name as an editable suggestion with its url
	const page = packPageFromWindow(
		rows.map(
			(topic): SuggestedTopic => ({
				...topic,
				prompt: "",
				url: new URL(toTopicPath(topic), appUrl()).href,
				group: "editable",
				relevance: 0,
				isBestMatch: false,
			}),
		),
		{ offset, pageSize: TOPIC_SUGGESTIONS_PAGE_SIZE },
	)
	return { topics: page.items, nextCursor: page.nextCursor }
}
