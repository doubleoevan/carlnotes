// the read_updates tool: a visitor, a user, a bound route, a Topic the user may not read, and the text a host without an
// MCP view reads
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { MCP_VIEW_META_KEY, type McpViewData } from "@carlnotes/contracts/mcpViews"
import { SITE_URL } from "@carlnotes/contracts/site"
import { EMPTY_UPDATES_TEXT, type Updates, type UpdatesFinding } from "@carlnotes/contracts/updates"
import { restoreConnectionPool, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import { UNTRUSTED_DATA_TAG } from "@carlnotes/models/prompts/write"
import type { BuiltUpdates } from "../topic/updates"
import * as updates from "../topic/updates"
import { type McpUpdatesFinding, toMcpUpdatesFinding } from "./findingResults"
import { CONNECT_ACCOUNT_TEXT } from "./results"
import { type RegisteredToolHandler, toRegisteredTools, toResultText, USER, VISITOR } from "./toolTestFixtures"
import { toUpdatesText } from "./updatesTool"

// put the connection pool and the spies back after each test
afterEach(() => {
	restoreConnectionPool()
	mock.restore()
})

// a Finding of the list
const FINDING = {
	findingId: "finding-1",
	title: "Dialing in",
	url: "https://example.com/dialing-in",
	topicName: "Espresso",
	relevanceExplanation: "It settles the grind question.",
} as UpdatesFinding

// a list with one Finding and more behind it
const UPDATES_RESULT: BuiltUpdates = {
	recap: "Carl's line.",
	findings: [FINDING],
	moreCount: 12,
	morePath: "/topics",
	topics: [
		{ id: "topic-1", name: "Espresso", prompt: "Grinders", visibility: "public", canRate: true, canBookmark: true },
	],
	podcastEpisodes: [],
}

// the same list in the shape that the model reads
const MCP_UPDATES = { ...UPDATES_RESULT, findings: [toMcpUpdatesFinding(FINDING)] }

// the read_updates handler a caller gets
function toUpdatesHandler(...registeredToolOptions: Parameters<typeof toRegisteredTools>): RegisteredToolHandler {
	const handler = toRegisteredTools(...registeredToolOptions).get("read_updates")?.handler
	if (!handler) {
		throw new Error("read_updates is not registered")
	}
	return handler
}

test("a visitor reads that an account is needed, and nothing is built", async () => {
	const buildSpy = spyOn(updates, "buildUpdates").mockResolvedValue(UPDATES_RESULT)
	const toolResult = await toUpdatesHandler(VISITOR)({})
	expect(toResultText(toolResult)).toBe(CONNECT_ACCOUNT_TEXT)
	expect(buildSpy).not.toHaveBeenCalled()
})

test("a user's call with no arguments builds a 15 minute list across Topics", async () => {
	stubConnectionPool()
	const buildSpy = spyOn(updates, "buildUpdates").mockResolvedValue(UPDATES_RESULT)
	const toolResult = await toUpdatesHandler(USER)({})
	expect(buildSpy.mock.calls[0]?.[0]).toMatchObject({ userId: "user-1", minutes: 15, topicId: null })
	expect(toResultText(toolResult)).toContain("It settles the grind question.")
})

test("the model reads a fenced list, and the plain list and the rows' Topics go to the MCP view", async () => {
	stubConnectionPool()
	spyOn(updates, "buildUpdates").mockResolvedValue(UPDATES_RESULT)
	const toolResult = await toUpdatesHandler(USER)({})
	const { topics, podcastEpisodes, ...updatesList } = UPDATES_RESULT

	// each text a page or a model wrote sits inside a fence, in the structured copy and in the text
	const { recap, findings } = toolResult.structuredContent as Updates
	const { title, url, topicName, relevanceExplanation } = findings[0] as UpdatesFinding
	for (const fencedText of [recap, title, url, topicName, relevanceExplanation]) {
		expect(fencedText).toStartWith(`<${UNTRUSTED_DATA_TAG}-`)
	}
	expect(toResultText(toolResult)).toContain(`Topic: <${UNTRUSTED_DATA_TAG}-`)

	// the MCP view reads the list as written
	const mcpViewData = toolResult._meta?.[MCP_VIEW_META_KEY] as McpViewData
	expect(mcpViewData.updates).toEqual(updatesList)
	expect(mcpViewData.updatesTopics).toEqual(topics)
	expect(mcpViewData.podcastEpisodes).toEqual(podcastEpisodes)
})

test("the model reads the title, url and package of a Finding's Skill, and the MCP view reads the whole Skill", async () => {
	stubConnectionPool()
	const findingSkill = {
		id: "skill-1",
		name: "Vite: Releases & Upgrades",
		topicKind: "skill" as const,
		packageSkill: { registry: "npm" as const, name: "vite" },
		image: null,
		latestPodcastEpisode: null,
		latestTopicVideoPodcastEpisode: null,
	}
	const findingWithSkill = { ...FINDING, skill: findingSkill, canMakeSkill: true }
	spyOn(updates, "buildUpdates").mockResolvedValue({ ...UPDATES_RESULT, findings: [findingWithSkill, FINDING] })
	const toolResult = await toUpdatesHandler(USER)({})

	// the title was written by a person, so it sits inside a fence. only the site offers to make a Skill
	const { findings } = toolResult.structuredContent as { findings: McpUpdatesFinding[] }
	expect(findings[0]?.skill).toEqual({
		title: expect.stringContaining("Vite: Releases & Upgrades"),
		url: `${SITE_URL}/topics/skill-1/vite-releases-upgrades`,
		package: { registry: "npm", name: "vite" },
	})
	expect(findings[0]?.skill?.title).toStartWith(`<${UNTRUSTED_DATA_TAG}-`)
	expect(findings[0]).not.toHaveProperty("canMakeSkill")
	expect(findings[1]?.skill).toBeUndefined()
	expect(toResultText(toolResult).match(/CarlNotes Skill: /g)).toHaveLength(1)

	// the MCP view shows the same Skill row as the site
	const mcpViewData = toolResult._meta?.[MCP_VIEW_META_KEY] as McpViewData
	expect(mcpViewData.updates?.findings).toEqual([findingWithSkill, FINDING])
})

test("a user's call passes its length and its Topic", async () => {
	stubConnectionPool()
	const buildSpy = spyOn(updates, "buildUpdates").mockResolvedValue(UPDATES_RESULT)
	await toUpdatesHandler(USER)({ minutes: 5, topic_id: "topic-1" })
	expect(buildSpy.mock.calls[0]?.[0]).toMatchObject({ minutes: 5, topicId: "topic-1" })
})

test("a bound route's call covers the bound Topic", async () => {
	stubConnectionPool()
	const buildSpy = spyOn(updates, "buildUpdates").mockResolvedValue(UPDATES_RESULT)
	await toUpdatesHandler(USER, "topic-1")({})
	expect(buildSpy.mock.calls[0]?.[0]).toMatchObject({ topicId: "topic-1" })
})

test("a bound route rejects another Topic without reading it", async () => {
	const sentQueries = stubConnectionPool()
	const buildSpy = spyOn(updates, "buildUpdates").mockResolvedValue(UPDATES_RESULT)
	const toolResult = await toUpdatesHandler(USER, "topic-1")({ topic_id: "topic-2" })
	expect(toolResult.isError).toBe(true)
	expect(toResultText(toolResult)).toContain("bound to one topic")
	// the rejection builds no list and sends no query
	expect(buildSpy).not.toHaveBeenCalled()
	expect(sentQueries).toEqual([])
})

test("a Topic the user may not read reads as a missing one", async () => {
	spyOn(updates, "buildUpdates").mockResolvedValue(null)
	const toolResult = await toUpdatesHandler(USER)({ topic_id: "private-topic" })
	expect(toolResult.isError).toBe(true)
	expect(toResultText(toolResult)).toBe("No readable topic has that id.")
})

test("the text holds the recap, each Finding's title, Topic, link, and explanation, and the more link", () => {
	const text = toUpdatesText(MCP_UPDATES)
	for (const expectedText of [
		"Carl's line.",
		"1. Dialing in",
		"Topic: Espresso",
		"https://example.com/dialing-in",
		"It settles the grind question.",
		`And 12 more: ${SITE_URL}/`,
	]) {
		expect(text).toContain(expectedText)
	}
})

test("a list with no recap and nothing more reads as its Findings alone", () => {
	const text = toUpdatesText({ ...MCP_UPDATES, recap: null, moreCount: 0 })
	expect(text.startsWith("1. Dialing in")).toBe(true)
	expect(text).not.toContain("more:")
})

test("a Finding with no title reads as its link", () => {
	const untitledFinding = toMcpUpdatesFinding({ ...FINDING, title: null })
	expect(toUpdatesText({ ...MCP_UPDATES, findings: [untitledFinding] })).toContain(`1. ${FINDING.url}`)
})

test("an empty list reads as the empty line", () => {
	expect(toUpdatesText({ ...MCP_UPDATES, findings: [], moreCount: 0 })).toBe(EMPTY_UPDATES_TEXT)
})

test("the text of a full list fits the page", () => {
	// each Finding's json is longer than its text, so a list packed by json fits as text
	const mcpUpdatesFinding = toMcpUpdatesFinding({
		...FINDING,
		resourceId: "resource-1",
		scanId: "scan-1",
		topicPath: "/topics/topic-1/espresso",
	})
	expect(toUpdatesText({ ...MCP_UPDATES, findings: [mcpUpdatesFinding] }).length).toBeLessThan(
		JSON.stringify(mcpUpdatesFinding).length + 80,
	)
})
