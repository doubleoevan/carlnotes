import { expect, test } from "bun:test"
import { toTopicSourceSummary } from "./topicSourceSummary"

// the fields that every Source has
const TOPIC_SOURCE_FIELDS = { id: "source_1", config: {}, status: "ready", error: null } as const

test("the package registries Source reads as an unknown kind, and every other Source keeps its kind", () => {
	// an app from before this kind accepts an unknown kind, and refuses a response with a new name
	expect(toTopicSourceSummary({ ...TOPIC_SOURCE_FIELDS, kind: "package_registries" })).toMatchObject([
		{ id: "source_1", sourceKind: "unknown", summary: "package registries", status: "ready" },
	])

	// every other kind keeps its name, and a Personal source has no place here
	expect(toTopicSourceSummary({ ...TOPIC_SOURCE_FIELDS, kind: "search" })).toMatchObject([{ sourceKind: "search" }])
	expect(toTopicSourceSummary({ ...TOPIC_SOURCE_FIELDS, kind: "ai_agent" })).toEqual([])
})
