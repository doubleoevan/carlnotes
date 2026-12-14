// the stored objects behind chat attachments: every one a user kept on any topic, or every one kept on a topic

import type { DbHandle } from "@carlnotes/db"
import { chatAttachments } from "@carlnotes/db/schema/chat"
import { toStoredObjectKeys } from "@carlnotes/db/store"
import { eq } from "drizzle-orm"

// the chat attachments to read the stored object keys of: every one of a user's, on every topic, or every one of a topic's
export type LoadChatAttachmentObjectKeysOptions = { userId: string } | { topicId: string }

/**
 * Returns the keys of the stored objects behind a user's chat attachments on every topic, or behind a topic's.
 */
export async function loadChatAttachmentObjectKeys(
	options: LoadChatAttachmentObjectKeysOptions,
	handle: DbHandle,
): Promise<string[]> {
	// read the rows and keep the keys among them
	const chatAttachmentRows = await handle
		.select({ objectKey: chatAttachments.objectKey })
		.from(chatAttachments)
		.where(
			"userId" in options ? eq(chatAttachments.userId, options.userId) : eq(chatAttachments.topicId, options.topicId),
		)
	return toStoredObjectKeys(chatAttachmentRows)
}
