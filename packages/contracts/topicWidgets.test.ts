import { expect, test } from "bun:test"
import { isEmbedPath, toTopicWidgetPath } from "./topicWidgets"

test("each forced theme writes its path and auto writes none", () => {
	expect(toTopicWidgetPath("topic-1", "Auto")).toBe("/embed/topics/topic-1")
	expect(toTopicWidgetPath("topic-1", "Light")).toBe("/embed/topics/topic-1?theme=light")
	expect(toTopicWidgetPath("topic-1", "Dark")).toBe("/embed/topics/topic-1?theme=dark")
})

test("only /embed and the paths after it are embed paths", () => {
	// the embed paths
	expect(isEmbedPath("/embed")).toBe(true)
	expect(isEmbedPath("/embed/topics/topic-1")).toBe(true)

	// paths that only share a prefix or are other pages
	expect(isEmbedPath("/")).toBe(false)
	expect(isEmbedPath("/embedded")).toBe(false)
	expect(isEmbedPath("/topics/topic-1/coffee")).toBe(false)
})
