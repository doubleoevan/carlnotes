import { describe, expect, test } from "bun:test"
import { toKeptTopicFeedKind, toShownCardSections, toShownTopicCards } from "./searchResultKindCards"

// a scan topic and an inspection Topic
const scanTopic = { id: "scan", inspectionKind: null }
const inspectionTopic = { id: "inspection", inspectionKind: "quality" as const }

describe("toShownTopicCards", () => {
	test("shows scan topics under topics and inspection Topics under inspections", () => {
		expect(toShownTopicCards([scanTopic, inspectionTopic], ["topics"])).toEqual([scanTopic])
		expect(toShownTopicCards([scanTopic, inspectionTopic], ["inspections"])).toEqual([inspectionTopic])
		expect(toShownTopicCards([scanTopic, inspectionTopic], ["teams"])).toEqual([])
	})
})

describe("toKeptTopicFeedKind", () => {
	test("names a kind of topic only while exactly one is kept", () => {
		expect(toKeptTopicFeedKind(["inspections", "teams"])).toBe("inspections")
		expect(toKeptTopicFeedKind(["topics"])).toBe("topics")
		expect(toKeptTopicFeedKind(["topics", "inspections"])).toBe("topics,inspections")
		expect(toKeptTopicFeedKind(["topics", "inspections", "skills"])).toBeUndefined()
		// Keep pairs distinct and canonical regardless of selection order.
		expect(toKeptTopicFeedKind(["skills", "inspections"])).toBe("inspections,skills")
		expect(toKeptTopicFeedKind(["skills", "topics"])).toBe("topics,skills")
		expect(toKeptTopicFeedKind(["skills"])).toBe("skills")
		expect(toKeptTopicFeedKind(["teams"])).toBeUndefined()
	})
})

describe("toShownCardSections", () => {
	test("shows topic cards if either topic kind is kept, and each other section under its own kind", () => {
		expect(toShownCardSections(["inspections"])).toEqual({
			isTopicCardsShown: true,
			isPodcastEpisodeCardsShown: false,
			isTopicPostCardsShown: false,
		})
		expect(toShownCardSections(["podcastEpisodes", "topicPosts", "teams"])).toEqual({
			isTopicCardsShown: false,
			isPodcastEpisodeCardsShown: true,
			isTopicPostCardsShown: true,
		})
	})
})
