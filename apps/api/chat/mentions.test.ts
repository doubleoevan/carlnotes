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

test("one read obtains the newest previews with the full unseen mention count per chat room", async () => {
	// only the four newest rows reach decryption
	const content = encryptChatText("a".repeat(150))
	const queries = stubConnectionPool(({ text, values }) => {
		expect(text).toContain("row_number() over (partition by")
		expect(values.at(-1)).toBe(4)
		return Array.from({ length: 4 }, (_, index) => [
			"topic",
			"team",
			1000 - index,
			"writer",
			content,
			index === 0 ? "user" : null,
			1000,
			index + 1,
			1,
		])
	})

	// the newest preview includes the unseen count beyond this window
	const mentions = (await loadTopicChatMentions("user", ["topic"])).get("topic")
	expect(queries).toHaveLength(1)
	expect(mentions).toHaveLength(4)
	expect(mentions?.[0]).toMatchObject({
		chatMessageId: 1000,
		isReply: true,
		additionalMentionCount: 996,
		firstUnseenChatMessageId: 1,
		excerpt: "a".repeat(120),
	})
	expect(mentions?.[1]?.additionalMentionCount).toBeUndefined()
})
