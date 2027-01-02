import { describe, expect, test } from "bun:test"
import { toShownCardSections, toShownTopicCards, toTopicFeedKindsQuery } from "./searchResultKindCards"

// a Topic of each kind
const scanTopic = { id: "scan", inspectionKind: null }
const inspectionTopic = { id: "inspection", inspectionKind: "quality" as const }
const skillTopic = { id: "skill", packageSkill: { registry: "npm" as const, name: "zod" } }
const releasesTopic = { id: "releases", topicKind: "releases" as const }
const topicsOfEachKind = [scanTopic, inspectionTopic, skillTopic, releasesTopic]

describe("toShownTopicCards", () => {
	test("shows each kind of Topic under its own kind", () => {
		// an ordinary Topic and an inspection Topic
		expect(toShownTopicCards(topicsOfEachKind, ["topics"])).toEqual([scanTopic])
		expect(toShownTopicCards(topicsOfEachKind, ["inspections"])).toEqual([inspectionTopic])

		// a Skill, the Releases Topic, and no kept kind of Topic
		expect(toShownTopicCards(topicsOfEachKind, ["skills"])).toEqual([skillTopic])
		expect(toShownTopicCards(topicsOfEachKind, ["releases"])).toEqual([releasesTopic])
		expect(toShownTopicCards(topicsOfEachKind, ["teams"])).toEqual([])
	})
})

describe("toTopicFeedKindsQuery", () => {
	test("names the kept kinds of Topic only if some but not all are kept", () => {
		expect(toTopicFeedKindsQuery(["inspections", "teams"])).toBe("inspections")
		expect(toTopicFeedKindsQuery(["topics"])).toBe("topics")
		expect(toTopicFeedKindsQuery(["topics", "inspections"])).toBe("topics,inspections")
		expect(toTopicFeedKindsQuery(["topics", "inspections", "skills"])).toBe("topics,inspections,skills")
		expect(toTopicFeedKindsQuery(["topics", "inspections", "skills", "releases"])).toBeUndefined()
		// Keep pairs distinct and canonical regardless of selection order.
		expect(toTopicFeedKindsQuery(["skills", "inspections"])).toBe("inspections,skills")
		expect(toTopicFeedKindsQuery(["skills", "topics"])).toBe("topics,skills")
		expect(toTopicFeedKindsQuery(["skills"])).toBe("skills")
		expect(toTopicFeedKindsQuery(["teams"])).toBeUndefined()
	})
})

describe("toShownCardSections", () => {
	test("shows topic cards if any topic kind is kept, and each other section under its own kind", () => {
		expect(toShownCardSections(["inspections"])).toEqual({
			isTopicCardsShown: true,
			isPodcastEpisodeCardsShown: false,
			isTopicPostCardsShown: false,
		})
		expect(toShownCardSections(["releases"]).isTopicCardsShown).toBe(true)
		expect(toShownCardSections(["podcastEpisodes", "topicPosts", "teams"])).toEqual({
			isTopicCardsShown: false,
			isPodcastEpisodeCardsShown: true,
			isTopicPostCardsShown: true,
		})
	})
})
