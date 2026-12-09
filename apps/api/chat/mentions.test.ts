// chat mention tests: saving a chat room's chat mentions as seen deletes the user's cached unseen count
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { restoreConnectionPool, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import * as redis from "@carlnotes/db/redis"
import { encryptChatText } from "./encryption"
import { loadTopicChatMentions, saveSeenChatMentions, toUnseenChatMentionCountKey } from "./mentions"

// the connection pool's own query, put back after each test with the spied Redis functions
afterEach(() => {
	restoreConnectionPool()
	mock.restore()
})

// the delete names the same Redis key that the unseen count is cached under
test("saving a chat room's chat mentions as seen deletes the user's cached unseen count", async () => {
	// a connection pool that accepts the update, and a spy on the Redis key delete
	stubConnectionPool()
	const deleteRedisKeySpy = spyOn(redis, "deleteRedisKeys").mockResolvedValue(1)

	// save the chat room's chat mentions as seen and check that the delete names the user's unseen count key
	await saveSeenChatMentions("user-1", "topic-1", "team-1")
	expect(deleteRedisKeySpy).toHaveBeenCalledWith(toUnseenChatMentionCountKey("user-1"))
})

test("older mentions retain their order and reply flags across the encrypted preview page boundary", async () => {
	// One mention predates the newest page of 250.
	const content = encryptChatText("a".repeat(150))
	let page = 0
	const queries = stubConnectionPool(({ text, values }) => {
		expect(text).toContain("mention_excerpt")
		expect(values.at(-1)).toBe(250)
		if (page++ > 0) {
			expect(text).toContain('"room_mentions"."message_id" <')
			expect(values.at(-2)).toBe(2)
			return [["topic", "team", 1, "writer", content, "user"]]
		}
		return Array.from({ length: 250 }, (_, index) => ["topic", "team", 251 - index, "writer", content, null])
	})

	// Each mention is shown once, including the old reply.
	const mentions = (await loadTopicChatMentions("user", ["topic"])).get("topic")
	expect(queries).toHaveLength(2)
	expect(mentions).toHaveLength(251)
	expect(mentions?.at(-1)).toMatchObject({ chatMessageId: 1, isReply: true, excerpt: "a".repeat(120) })
})
