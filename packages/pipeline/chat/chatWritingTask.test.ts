import { expect, test } from "bun:test"
import type { ChatTurnInput } from "./chatMessages"
import { chatWritingTask } from "./chatWritingTask"

test("price each chat on the same writer as the reply, with Inspection and podcast first", () => {
	const team = { teamId: "team" }
	expect(chatWritingTask({})).toBe("topicChat")
	expect(chatWritingTask(team)).toBe("teamChat")
	expect(chatWritingTask({ newTopic: true })).toBe("newTopicChat")
	expect(chatWritingTask({ topicPost: {} as ChatTurnInput["topicPost"] })).toBe("topicPostChat")
	// Keep Inspection and podcast turns separate even with a second context.
	expect(chatWritingTask(team, { topicKind: "inspection" })).toBe("topicChat")
	expect(chatWritingTask(team, { topicKind: "releases" })).toBe("teamChat")
	expect(chatWritingTask({ ...team, podcastEpisodeChapter: {} as ChatTurnInput["podcastEpisodeChapter"] })).toBe(
		"topicChat",
	)
})
