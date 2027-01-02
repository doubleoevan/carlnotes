// serialize received context and the writes that can broaden its topic's access
import { eq, inArray } from "drizzle-orm"
import type { DbHandle, DbTransaction } from "./index"
import { hasUnconvertedPersonalSources } from "./personalSourcesAuthority"
import { topics } from "./schema/topics"
import { users } from "./schema/users"

// expected conflicts use content-free messages safe to return through API and MCP adapters
export class PersonalSourcesConversionError extends Error {
	constructor() {
		super("Personal sources are being upgraded. Try again after migration finishes.")
	}
}

// the Topic got another owner after the person's rights were checked
export class TopicOwnerChangedError extends Error {
	constructor() {
		super("This Topic has a new owner or is gone. Load the page again.")
	}
}

/**
 * Serializes a sender's confirmations and entitlement changes while allowing Scans to reference the account.
 */
export async function lockPersonalSourcesSender(transaction: DbTransaction, userId: string): Promise<boolean> {
	const [sender] = await transaction
		.select({ id: users.id })
		.from(users)
		.where(eq(users.id, userId))
		.for("no key update")
	return sender !== undefined
}

/**
 * Locks the Topic used by confirmation, Source reconciliation, and access-changing writes.
 */
export async function lockPersonalSourcesTopic(
	transaction: DbTransaction,
	topicId: string,
): Promise<typeof topics.$inferSelect | undefined> {
	// competing Topic writes must wait, but a Scan may hold a foreign-key reference to this Topic
	const [topic] = await transaction.select().from(topics).where(eq(topics.id, topicId)).for("no key update")
	return topic
}

/**
 * Locks a Topic before a write that a person was allowed to make.
 * Throws an error if the Topic is gone or has another owner than at the check.
 */
export async function lockTopicWithSameOwner(
	transaction: DbTransaction,
	checkedTopic: Pick<typeof topics.$inferSelect, "id" | "ownerId">,
): Promise<void> {
	const lockedTopic = await lockPersonalSourcesTopic(transaction, checkedTopic.id)
	if (lockedTopic?.ownerId !== checkedTopic.ownerId) {
		throw new TopicOwnerChangedError()
	}
}

/**
 * Locks Topics in the order of their ids, because two writers with different orders could deadlock.
 */
export async function lockTopics(handle: DbHandle, topicIds: string[]): Promise<void> {
	if (topicIds.length > 0) {
		const topicQuery = handle.select({ id: topics.id }).from(topics).where(inArray(topics.id, topicIds))
		await topicQuery.orderBy(topics.id).for("no key update")
	}
}

/**
 * Locks a send's destinations in a consistent order after the sender lock.
 */
export async function lockPersonalSourcesTopics(
	transaction: DbTransaction,
	topicIds: string[],
): Promise<Map<string, typeof topics.$inferSelect>> {
	// acquire every existing destination lock in one statement
	const lockedTopics = await transaction
		.select()
		.from(topics)
		.where(inArray(topics.id, topicIds))
		.orderBy(topics.id)
		.for("no key update")
	return new Map(lockedTopics.map((topic) => [topic.id, topic]))
}

/**
 * Keeps legacy generated text private until its migration completes.
 */
export async function assertPersonalSourcesConverted(
	transaction: DbTransaction,
	topicId: string | string[],
): Promise<void> {
	if (await hasUnconvertedPersonalSources(topicId, transaction)) {
		throw new PersonalSourcesConversionError()
	}
}
