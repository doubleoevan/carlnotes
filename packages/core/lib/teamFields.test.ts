import { expect, test } from "bun:test"
import { toAddTopicOptions } from "./teamFields"

test("only an empty Add Topic list bypasses the picker", () => {
	// Keep a failed search distinct from an empty list.
	const addableTopics = [
		{ id: "1", name: "Dark roast" },
		{ id: "2", name: "Espresso" },
	]
	expect(toAddTopicOptions([], "")).toBeNull()
	expect(toAddTopicOptions(addableTopics, "decaf")).toEqual([])
	expect(toAddTopicOptions(addableTopics, "   ROast ")).toEqual(addableTopics.slice(0, 1))
	expect(toAddTopicOptions(addableTopics, "")).toEqual(addableTopics)
})
