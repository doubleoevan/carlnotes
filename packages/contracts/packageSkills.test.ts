import { expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { npmPackageName, toSkillSlug } from "./packageSkills"
import { topicCardsPageQuery, topicFeedQuery } from "./routeShapes"
import { SEARCH_RESULT_KINDS, type SearchRow, toSearchResultKind } from "./search"
import { toTopicKindDefinition } from "./topicKinds"
import { createTopicPayload, updateTopicPayload } from "./topicPayloads"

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

test("a feed keeps any of the four kinds of Topic, and an installed app's queries still parse", () => {
	// read every topicKind value that app version 0.1.0 can send
	const { routes } = JSON.parse(readFileSync("contracts/0.1.0.json", "utf8"))
	const installedAppFeedKindsQueries = routes["topicClient.fetchTopicFeed"].request.query.properties.topicKind.enum
	expect(installedAppFeedKindsQueries).toHaveLength(6)

	// Exercise the feed and paged cards with the same selectors.
	for (const topicFeedKindsQuery of [
		undefined,
		...installedAppFeedKindsQueries,
		"releases",
		"topics,inspections,skills",
	]) {
		expect(topicFeedQuery.parse({ topicKind: topicFeedKindsQuery }).topicKind).toBe(topicFeedKindsQuery)
		expect(topicCardsPageQuery.parse({ page: 1, topicKind: topicFeedKindsQuery }).topicKind).toBe(topicFeedKindsQuery)
	}
	for (const topicFeedKindsQuery of ["inspection,other", "", "topics,"]) {
		expect(topicFeedQuery.safeParse({ topicKind: topicFeedKindsQuery }).success).toBe(false)
	}
})
// Classify a Skill independently of the other feed kinds.
test("site and MCP search share the Skill order and classification", () => {
	const mark = { registry: "npm", name: "hono" }
	expect(SEARCH_RESULT_KINDS.slice(0, 4)).toEqual(["topics", "inspections", "skills", "releases"])
	expect(toTopicKindDefinition({ packageSkill: { registry: "npm", name: "hono" } }).topicFeedKind).toBe("skills")
	expect(toSearchResultKind({ kind: "topic", topic: { packageSkill: mark } } as SearchRow)).toBe("skills")
})
