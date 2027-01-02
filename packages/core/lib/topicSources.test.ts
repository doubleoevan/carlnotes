import { expect, test } from "bun:test"
import {
	type TopicWithSources,
	toStagedTopicSourceSummary,
	toTopicSourceRows,
	toTopicSourcesHeading,
} from "./topicSources"

test("staged sources retain their resolved name and otherwise use the registry summary", () => {
	expect(
		toStagedTopicSourceSummary({ optionKey: "rss", value: "https://example.com/feed", name: "Reader's journal" }),
	).toBe("Reader's journal")
	expect(toStagedTopicSourceSummary({ optionKey: "rss", value: "https://example.com/feed" })).toBe("example.com")
	expect(toStagedTopicSourceSummary({ optionKey: "url", value: "https://example.com/articles" })).toBe(
		"https://example.com/articles",
	)
	expect(toStagedTopicSourceSummary({ optionKey: "rss", value: "unfinished address" })).toBe("unfinished address")
})

// returns a Topic with one ready Source
function toTopicWithSource(
	sourceKind: TopicWithSources["sources"][number]["sourceKind"],
	sourceSummary: string,
): TopicWithSources {
	return { sources: [{ id: "source-1", sourceKind, summary: sourceSummary, value: "", status: "ready", error: null }] }
}

test("an ordinary Topic lists the default Sources first and counts its Sources", () => {
	const topic = toTopicWithSource("rss", "example.com")
	expect(toTopicSourcesHeading(topic)).toBe("Sources · 1 of 10")
	expect(toTopicSourceRows(topic).map(({ sourceKind, summary }) => [sourceKind, summary])).toEqual([
		["web", "off"],
		["rss", "example.com"],
	])
})

test("a Releases Topic lists only the package registries and shows no count", () => {
	const releasesTopic = {
		...toTopicWithSource("unknown", "package registries"),
		topicKind: "releases" as const,
	}
	expect(toTopicSourcesHeading(releasesTopic)).toBe("Sources")
	expect(toTopicSourceRows(releasesTopic).map(({ sourceKind, summary }) => [sourceKind, summary])).toEqual([
		["package registries", ""],
	])
})
