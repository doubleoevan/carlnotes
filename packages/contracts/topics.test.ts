// topic contract tests: the addable topics response parses a topic list and rejects one with no name, and a client can
// save its own Sources alone
import { expect, test } from "bun:test"
import { addableTopicsResponse, updateTopicSource } from "./topics"

// the addable topics response parses each topic's id and name, and rejects a topic with no name
test("addableTopicsResponse parses a topic list and rejects a topic with no name", () => {
	const topics = [{ id: "topic-1", name: "Better coffee at home" }]
	expect(addableTopicsResponse.parse({ topics })).toEqual({ topics })
	expect(addableTopicsResponse.safeParse({ topics: [{ id: "topic-1" }] }).success).toBe(false)
})

test("a client can't save the Source that the server creates", () => {
	expect(updateTopicSource.safeParse({ sourceKind: "rss", config: { url: "https://acme.dev/feed" } }).success).toBe(
		true,
	)
	expect(updateTopicSource.safeParse({ sourceKind: "package_registries", config: {} }).success).toBe(false)
})
