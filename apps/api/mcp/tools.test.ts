// tool registration tests: the tool list and its annotations, what every mcp client and its model read in the tool
// descriptions, and the follow tool's calls
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { MCP_VIEW_META_KEY, MCP_VIEW_VERSION } from "@carlnotes/contracts/mcpViews"
import { searchRequestPayload } from "@carlnotes/contracts/search"
import { toJsonCursor } from "../cursors"
import * as invites from "../invite/invites"
import * as permissions from "../topic/findingPermissions"
import * as subscriptions from "../topic/subscriptions"
import * as teamBookmarks from "../topic/teamBookmarks"
import * as findingResults from "./findingResults"
import { toMcpToolContractIssues } from "./mcpContractTestFixtures"
import * as mcpViewDataModule from "./mcpViewData"
import { CONNECT_ACCOUNT_TEXT } from "./results"
import * as searchResults from "./searchResults"
import { type RegisteredToolHandler, toRegisteredTools, USER, VISITOR } from "./toolTestFixtures"

// put the spies back after each test
afterEach(() => {
	mock.restore()
})

test("an invite continuation is bound to the Topic, owner and app", async () => {
	// Keep the result private even for a known boundary.
	const owner = spyOn(invites, "ownsInviteList").mockResolvedValue(false)
	const page = spyOn(invites, "loadPendingTopicInviteEmails").mockResolvedValue({
		emails: ["kept@example.org"],
		nextCursor: null,
	})
	const cursor = toJsonCursor({ id: "old", at: "2026-01-01T00:00:00.000000Z" })
	const handler = toRegisteredTools(USER, "topic").get("read_topic_invite_emails")?.handler
	expect((await handler?.({ topic_id: "other", cursor }))?.isError).toBe(true)
	expect((await handler?.({ cursor }))?.isError).toBe(true)
	expect(page).not.toHaveBeenCalled()

	// Send addresses only in the view metadata.
	owner.mockResolvedValue(true)
	const result = await handler?.({ cursor })
	expect(result?._meta).toMatchObject({ pendingInviteEmails: { emails: ["kept@example.org"] } })
	expect(JSON.stringify(result?.content)).not.toContain("kept@example.org")
})

test("bookmark tooltips load more names only while the Finding is visible", async () => {
	// Respect a server bound to a single Topic.
	const visible = spyOn(permissions, "isTopicFindingVisible").mockResolvedValue(false)
	const page = spyOn(teamBookmarks, "loadTeamBookmarkPage").mockResolvedValue({ bookmarks: [], nextCursor: null })
	const handler = toRegisteredTools(USER, "topic").get("read_team_bookmarks")?.handler
	const args = { finding_id: "finding", cursor: "last" }
	expect((await handler?.(args))?.isError).toBe(true)
	expect(page).not.toHaveBeenCalled()

	// Read after the previous member ID.
	visible.mockResolvedValue(true)
	await handler?.(args)
	expect(page).toHaveBeenCalledWith("finding", "last", "topic")
})

test.each([VISITOR, USER])("every tool has its directory title and safety hints for $kind", (toolCaller) => {
	const tools = [...toRegisteredTools(toolCaller)].map(([name, { config }]) => ({ name, ...config }))
	expect(toMcpToolContractIssues(tools)).toEqual([])
})

test.each([
	{ title: "" },
	{ title: undefined },
	{ annotations: { readOnlyHint: true, destructiveHint: true } },
	{ annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false } },
	{ annotations: { readOnlyHint: false, destructiveHint: "true" } },
])("the directory check rejects a broken write annotation %j", (brokenConfig) => {
	// corrupt an actual registration while retaining the other tools
	const tools = [...toRegisteredTools(VISITOR)].map(([name, { config }]) => ({
		name,
		...config,
		...(name === "edit_topic" ? brokenConfig : {}),
	}))
	expect(toMcpToolContractIssues(tools).some((issue) => issue.startsWith("edit_topic:"))).toBe(true)
})

// annotations with no title, with a title that differs from the tool's, and with neither read nor write hint each
// fail the check with their own issue
test.each([
	[{ readOnlyHint: true }, "annotations.title must be the tool's title"],
	[{ title: "Another name", readOnlyHint: true }, "annotations.title must be the tool's title"],
	[{ title: "List topics" }, "annotations must set readOnlyHint or destructiveHint"],
])("the directory check rejects the annotations %j", (brokenAnnotations, expectedIssue) => {
	// the registered tools, with list_topics' annotations replaced
	const tools = [...toRegisteredTools(VISITOR)].map(([name, { config }]) => ({
		name,
		...config,
		...(name === "list_topics" ? { annotations: brokenAnnotations } : {}),
	}))
	expect(toMcpToolContractIssues(tools)).toContain(`list_topics: ${expectedIssue}`)
})

// an additive write the host would confirm, and an irreversible one it would not, each fail the check
test.each([
	["an additive write marked destructive", "follow_topic", true],
	["an irreversible write not marked destructive", "delete_note", false],
])("the directory check rejects %s", (_label, toolName, destructiveHint) => {
	// the registered tools, with the named one's hint set wrong, added if it is not registered
	const tools = [...toRegisteredTools(USER)]
		.map(([name, { config }]) => ({ name, ...config }))
		.filter(({ name }) => name !== toolName)
	tools.push({ name: toolName, title: "Broken", annotations: { readOnlyHint: false, destructiveHint } })
	expect(toMcpToolContractIssues(tools).join("\n")).toContain(
		`${toolName}: destructiveHint must be ${!destructiveHint}`,
	)
})

// the phrases edit_topic's description lists, which each broken description below keeps or drops on purpose
const EDIT_TOPIC_PHRASES = "edit this topic, change the prompt, add a source, or change the schedule"

test.each([
	["names no Carl", `Change a CarlNotes topic with ${EDIT_TOPIC_PHRASES}.`, 'must name "Carl"'],
	["names no CarlNotes", `Carl changes a topic with ${EDIT_TOPIC_PHRASES}.`, 'must name "CarlNotes"'],
	["drops a phrase", "Carl changes a CarlNotes topic with edit this topic.", 'must name "change the prompt"'],
	[
		"asks for autonomous initiation",
		`Carl changes a CarlNotes topic. Use it proactively with ${EDIT_TOPIC_PHRASES}.`,
		"autonomous initiation",
	],
])("the directory check rejects a description that %s", (_label, description, expectedIssue) => {
	// corrupt an actual registration while retaining the other tools
	const tools = [...toRegisteredTools(VISITOR)].map(([name, { config }]) => ({
		name,
		...config,
		...(name === "edit_topic" ? { description } : {}),
	}))
	const issues = toMcpToolContractIssues(tools).join("\n")
	expect(issues).toContain("edit_topic: description")
	expect(issues).toContain(expectedIssue)
})

test("a sentence that forbids autonomous initiation passes the directory check", () => {
	const tools = [...toRegisteredTools(VISITOR)].map(([name, { config }]) => ({ name, ...config }))
	expect(tools.find(({ name }) => name === "suggest_topics")?.description).toContain(
		"Never call it on your own initiative",
	)
	expect(toMcpToolContractIssues(tools)).toEqual([])
})

test("the directory check rejects unexpected tools", () => {
	// a newly advertised tool must receive an intentional classification
	const tools = [...toRegisteredTools(VISITOR)].map(([name, { config }]) => ({ name, ...config }))
	tools.push({ name: "unclassified_tool", title: "Unclassified", annotations: { readOnlyHint: true } })
	expect(toMcpToolContractIssues(tools).join("\n")).toContain("unclassified_tool")
})

// every tool description speaks to the client, and none names an internal identifier
test("the tool descriptions address the client and name no internal identifier", () => {
	const registeredTools = toRegisteredTools(VISITOR)
	expect(registeredTools.get("list_topics")?.config.description).toStartWith("The topics you may read")
	const toolsNamingAnIdentifier = [...registeredTools]
		.filter(([, { config }]) => /toolCaller|is_following|topicEdit|subscri/.test(config.description ?? ""))
		.map(([toolName]) => toolName)
	expect(toolsNamingAnIdentifier).toEqual([])
})

test("following a topic calls the page's subscribe write with the mcp source", async () => {
	const setTopicSubscriptionSpy = spyOn(subscriptions, "setTopicSubscription").mockResolvedValue(true)
	const subscriptionTool = toRegisteredTools(USER).get("follow_topic")?.handler as RegisteredToolHandler

	// follow, then unfollow
	const subscriptionResult = await subscriptionTool({ topic_id: "topic-1", is_following: true })
	expect(subscriptionResult.structuredContent).toEqual({ topicId: "topic-1", isFollowing: true })
	await subscriptionTool({ topic_id: "topic-1", is_following: false })
	expect(
		setTopicSubscriptionSpy.mock.calls.map(([options]) => [options.isSubscribed, options.subscriptionSource]),
	).toEqual([
		[true, "mcp"],
		[false, "mcp"],
	])
})

test("a visitor cannot follow, and an owner's unfollow says the owner always follows", async () => {
	// a visitor is told what an account enables, and nothing is written
	const setTopicSubscriptionSpy = spyOn(subscriptions, "setTopicSubscription").mockResolvedValue(false)
	const visitorSubscriptionTool = toRegisteredTools(VISITOR).get("follow_topic")?.handler as RegisteredToolHandler
	const visitorResult = await visitorSubscriptionTool({ topic_id: "topic-1", is_following: true })
	expect(visitorResult.content).toEqual([{ type: "text", text: CONNECT_ACCOUNT_TEXT }])
	expect(setTopicSubscriptionSpy).not.toHaveBeenCalled()

	// an owner's unfollow is rejected by the write, and the result says why
	const userSubscriptionTool = toRegisteredTools(USER).get("follow_topic")?.handler as RegisteredToolHandler
	const ownerResult = await userSubscriptionTool({ topic_id: "topic-1", is_following: false })
	expect(ownerResult.isError).toBe(true)
	expect(JSON.stringify(ownerResult.content)).toContain("An owner always follows their own topic.")
})

// a client that renders no MCP view reads the same structured result and text, and the MCP view's data goes separately in _meta
test("each MCP view tool returns its structured result and text, with or without the MCP view's data", async () => {
	// a search page, a feed page, and the MCP view data each may have
	const searchPage = {
		rows: [],
		rowCount: 0,
		page: 1,
		pageCount: 1,
		pageSize: 10,
		podcastEpisodes: [],
		searchRequest: searchRequestPayload.parse({ q: "orbit", kinds: ["teams"] }),
		searchUrl: "https://carlnotes.test/search?q=orbit",
	}
	const feedPage = { items: [], nextCursor: null }
	const mcpViewData = { session: null, podcastEpisodes: [] }
	spyOn(searchResults, "searchForTool").mockResolvedValue(searchPage)
	spyOn(findingResults, "readTopicFeed").mockResolvedValue({ mcpPage: feedPage, topic: {}, topicFindings: [] } as never)
	const loadSearchMcpViewDataSpy = spyOn(mcpViewDataModule, "loadSearchMcpViewData").mockResolvedValue(mcpViewData)
	const loadFindingsMcpViewDataSpy = spyOn(mcpViewDataModule, "loadFindingsMcpViewData").mockResolvedValue(mcpViewData)

	// the search and the feed read, with the MCP view's data
	const registeredTools = toRegisteredTools(VISITOR)
	const searchResult = await registeredTools.get("search")?.handler({ q: "orbit", kinds: ["teams"] })
	const feedResult = await registeredTools.get("read_topic_feed")?.handler({ topic_id: "topic-1" })
	expect(searchResult?.structuredContent).toEqual(searchPage)
	expect(searchResult?._meta).toEqual({ [MCP_VIEW_META_KEY]: mcpViewData })
	expect(feedResult?.structuredContent).toEqual(feedPage)

	// the feed read with no MCP view data returns the same structured result and text
	loadFindingsMcpViewDataSpy.mockResolvedValue(null)
	const feedResultWithoutMcpView = await registeredTools.get("read_topic_feed")?.handler({ topic_id: "topic-1" })
	expect(feedResultWithoutMcpView?.structuredContent).toEqual(feedResult?.structuredContent)
	expect(feedResultWithoutMcpView?.content).toEqual(feedResult?.content)
	expect(feedResultWithoutMcpView?._meta).toBeUndefined()
	expect(loadSearchMcpViewDataSpy).toHaveBeenCalledTimes(1)
})

test("each tool that names an MCP view names its view", () => {
	const mcpViewToolNames = [...toRegisteredTools(VISITOR)]
		.filter(([, { config }]) => (config as { _meta?: { ui?: { resourceUri?: string } } })._meta?.ui?.resourceUri)
		// leave out the current version, because each freeze of the MCP views raises it
		.map(([toolName, { config }]) => [
			toolName,
			(config as { _meta: { ui: { resourceUri: string } } })._meta.ui.resourceUri.replace(`?v=${MCP_VIEW_VERSION}`, ""),
		])
	expect(mcpViewToolNames).toEqual([
		["list_topics", "ui://carlnotes/topics.html"],
		["read_topic_feed", "ui://carlnotes/findings.html"],
		["search_topic_findings", "ui://carlnotes/findings.html"],
		["search", "ui://carlnotes/search.html"],
		["edit_topic", "ui://carlnotes/topic.html"],
		["create_topic", "ui://carlnotes/topic.html"],
		["set_topic_image", "ui://carlnotes/topic.html"],
		["read_notes", "ui://carlnotes/note.html"],
		["save_note", "ui://carlnotes/note.html"],
		["read_team", "ui://carlnotes/team.html"],
		["read_profile", "ui://carlnotes/profile.html"],
		["read_activity", "ui://carlnotes/activity.html"],
		["read_account", "ui://carlnotes/account.html"],
		["send_to_topic", "ui://carlnotes/topic.html"],
		["suggest_topics", "ui://carlnotes/suggest-topics.html"],
		["read_updates", "ui://carlnotes/updates.html"],
		["start_scan", "ui://carlnotes/scan.html"],
		["read_scan_status", "ui://carlnotes/scan.html"],
		["read_topic_memories", "ui://carlnotes/topic-memories.html"],
		["read_news", "ui://carlnotes/news.html"],
		["read_topic_posts", "ui://carlnotes/topic-posts.html"],
		["read_topic_post", "ui://carlnotes/topic-post.html"],
		["read_dashboard", "ui://carlnotes/dashboard.html"],
	])
})
