import { expect, test } from "bun:test"
import { npmPackageName, toSkillSlug } from "./packageSkills"
import { topicCardsPageQuery, topicFeedQuery } from "./routeShapes"
import { SEARCH_RESULT_KINDS, type SearchRow, toSearchResultKind } from "./search"
import { createTopicPayload, updateTopicPayload } from "./topicPayloads"
import { TOPIC_FEED_SELECTIONS, toTopicFeedKind } from "./topics"

// Keep editor fields out of the MCP creation contract.
test("only manual saves accept npm package assignments", () => {
	expect(createTopicPayload.shape).not.toHaveProperty("packageSkill")
	expect(updateTopicPayload.shape.packageSkill.parse(undefined)).toBeUndefined()
	expect(updateTopicPayload.shape.packageSkill.parse(null)).toBeNull()
	expect(npmPackageName.parse("@scope/core")).toBe("@scope/core")
	expect(npmPackageName.parse("@scope/_core")).toBe("@scope/_core")
	expect(npmPackageName.parse("@scope/-core")).toBe("@scope/-core")
	// Keep scoped and unscoped selectors distinct.
	expect(toSkillSlug("hono")).toBe("hono")
	expect(toSkillSlug("@scope/core")).not.toBe(toSkillSlug("scope-core"))
})

// Reject aliases, path traversal and version requests.
test("npm names are exact identities", () => {
	for (const name of ["hono@5", "../hono", "@a/../b", "https://example.org", "HONO", ""]) {
		expect(npmPackageName.safeParse(name).success).toBe(false)
	}
})

test("all seven nonempty subsets have a feed representation", () => {
	expect(TOPIC_FEED_SELECTIONS).toEqual([
		"topics",
		"inspections",
		"skills",
		"topics,inspections",
		"topics,skills",
		"inspections,skills",
	])
	// Exercise the feed and paged cards with the same selectors.
	for (const topicKind of [undefined, ...TOPIC_FEED_SELECTIONS]) {
		expect(topicFeedQuery.parse({ topicKind }).topicKind).toBe(topicKind)
		expect(topicCardsPageQuery.parse({ page: 1, topicKind }).topicKind).toBe(topicKind)
	}
	expect(topicFeedQuery.safeParse({ topicKind: "inspection,other" }).success).toBe(false)
})
// Classify a Skill independently of the other feed kinds.
test("site and MCP search share the Skill order and classification", () => {
	const mark = { registry: "npm", name: "hono" }
	expect(SEARCH_RESULT_KINDS.slice(0, 3)).toEqual(["topics", "inspections", "skills"])
	expect(toTopicFeedKind(undefined, mark)).toBe("skills")
	expect(toTopicFeedKind(null, null)).toBe("topics")
	expect(toSearchResultKind({ kind: "topic", topic: { packageSkill: mark } } as SearchRow)).toBe("skills")
})
