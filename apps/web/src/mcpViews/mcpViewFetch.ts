// the fetch an MCP view runs with. the MCP view's security policy names no connections, so the api requests the site's
// components make are returned here. a podcast episode the player loads comes from the tool result, a finding's
// feedback, a page of an Activity table, a comment thread's read, a Comment's post, a reaction's save, a Topic Post's
// read, and a Dashboard's chart selection go to their tools, and every other request fails
import { activityTableQuery } from "@carlnotes/contracts/activity"
import { dashboardParam, dashboardQuery } from "@carlnotes/contracts/dashboards"
import { teamBookmarksPage } from "@carlnotes/contracts/findings"
import { DASHBOARD_TOOL_KINDS, type McpViewData } from "@carlnotes/contracts/mcpViews"
import { findingRatingNoteResponse } from "@carlnotes/contracts/payloads"
import { commentThreadQuery, postCommentPayload, saveReactionPayload } from "@carlnotes/contracts/social"
import { topicTagsPage } from "@carlnotes/contracts/topics"
import {
	addMcpViewPodcastEpisodes,
	callMcpViewTool,
	findMcpViewPodcastEpisode,
	type McpViewToolResult,
	toMcpViewData,
	toToolResultText,
} from "./mcpViewHost"

// a podcast episode's own read, which the podcast player sends to load a podcast episode it plays
const PODCAST_EPISODE_PATH_PATTERN = /^\/api\/episodes\/([^/]+)$/

// a finding's rating field reloads the note that belongs to the connected account
const FINDING_RATING_PATH_PATTERN = /^\/api\/topic-findings\/([^/]+)\/rating$/

// Read the next Team bookmarks for one Finding.
const BOOKMARKS_PATH_PATTERN = /^\/api\/topic-findings\/([^/]+)\/team-bookmarks$/

// a Topic Post's own read, which its info popup sends
const TOPIC_POST_PATH_PATTERN = /^\/api\/topic-posts\/([^/]+)$/

// a later page of one of the Activity page's tables
const ACTIVITY_TABLE_PATH_PATTERN = /^\/api\/activity\/(subscriptions|invites)$/

// a Dashboard's read of one chart selection, which a chart's choice sends
const DASHBOARD_PATH_PATTERN = /^\/api\/dashboards\/([^/]+)\/([^/]+)$/

// a comment thread's read and a Comment's post, and a reaction's save
const COMMENTS_PATH = "/api/comments"
const REACTIONS_PATH = "/api/reactions"

/**
 * Installs the MCP view's fetch in place of the browser's.
 */
export function installMcpViewFetch(): void {
	globalThis.fetch = mcpViewFetch as typeof fetch
}

// return a podcast episode read from the tool result, send a finding's feedback, a comment thread's requests, a
// reaction's save, a Topic Post's read, and a Dashboard's chart selection through their tools, and fail every other
// request
async function mcpViewFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
	// the request's path, relative or absolute
	const requestUrl = new URL(
		input instanceof Request ? input.url : input.toString(),
		globalThis.document?.baseURI ?? "http://localhost/",
	)

	// a podcast episode reads from the MCP view data
	const podcastEpisodeId = PODCAST_EPISODE_PATH_PATTERN.exec(requestUrl.pathname)?.[1]
	const podcastEpisode = podcastEpisodeId ? findMcpViewPodcastEpisode(podcastEpisodeId) : null
	if (podcastEpisode) {
		return Response.json(podcastEpisode)
	}

	// a comment thread reads and posts through the hot take tools
	const method = (init?.method ?? "GET").toUpperCase()
	if (requestUrl.pathname === COMMENTS_PATH && method === "GET") {
		return readCommentThread(requestUrl.searchParams)
	}
	if (requestUrl.pathname === COMMENTS_PATH && method === "POST") {
		return postComment(init?.body)
	}

	// a reaction saves through its tool
	if (requestUrl.pathname === REACTIONS_PATH && method === "PUT") {
		return saveReaction(init?.body)
	}

	// an Activity table page, a rating note, a Topic Post, and a Dashboard are read through their tools. any other
	// request fails
	const toolReadResponse = method === "GET" ? readThroughTool(requestUrl) : null
	return toolReadResponse ?? Response.json({ error: "a view reads only what its tool returned" }, { status: 503 })
}

// read an Activity table page, a rating note, a Topic Post, or a Dashboard through its tool. returns null for any other
// read
function readThroughTool(requestUrl: URL): Promise<Response> | null {
	// one page of an Activity table through its tool
	const activityTableName = ACTIVITY_TABLE_PATH_PATTERN.exec(requestUrl.pathname)?.[1]
	if (activityTableName) {
		return readActivityTable(activityTableName, requestUrl.searchParams)
	}

	// Continue an open Topic tag picker.
	if (requestUrl.pathname === "/api/topic-feed/tags") {
		return readTopicTags(requestUrl.searchParams.get("cursor"))
	}
	// Continue the Team bookmark list.
	const bookmarkFindingId = BOOKMARKS_PATH_PATTERN.exec(requestUrl.pathname)?.[1]
	if (bookmarkFindingId) {
		return readTeamBookmarks(decodeURIComponent(bookmarkFindingId), requestUrl.searchParams.get("cursor"))
	}
	// a finding's rating note through its tool
	const findingId = FINDING_RATING_PATH_PATTERN.exec(requestUrl.pathname)?.[1]
	if (findingId) {
		return readFindingRatingNote(decodeURIComponent(findingId))
	}
	// route topic post requests through their tool
	const topicPostId = TOPIC_POST_PATH_PATTERN.exec(requestUrl.pathname)?.[1]
	if (topicPostId) {
		return readTopicPost(decodeURIComponent(topicPostId))
	}
	// try the dashboard path last
	const dashboardMatch = DASHBOARD_PATH_PATTERN.exec(requestUrl.pathname)
	return dashboardMatch ? readDashboard(dashboardMatch, requestUrl.searchParams) : null
}

// read one page of an Activity table through read_activity, whose activity holds that page in the table's place
async function readActivityTable(tableName: string, searchParams: URLSearchParams): Promise<Response> {
	const { page, pageSize, sortKey, descending } = activityTableQuery.parse(Object.fromEntries(searchParams))
	const toolResult = await callMcpViewTool("read_activity", {
		table: { name: tableName, page, page_size: pageSize, sort_key: sortKey, is_descending: Boolean(descending) },
	})
	return toToolResponse(toolResult, ({ activity: mcpViewActivity }) => mcpViewActivity?.activity)
}

// Use the same page contract inside the isolated MCP view.
async function readTopicTags(cursor: string | null): Promise<Response> {
	const result = await callMcpViewTool("read_topic_tags", cursor === null ? {} : { cursor })
	const page = topicTagsPage.safeParse(result._meta?.topicTags)
	return !result.isError && page.success
		? Response.json(page.data)
		: Response.json({ error: "Tags unavailable" }, { status: 403 })
}

// Keep member profiles out of the model's result.
async function readTeamBookmarks(findingId: string, cursor: string | null): Promise<Response> {
	const result = await callMcpViewTool("read_team_bookmarks", { finding_id: findingId, cursor })
	const page = teamBookmarksPage.safeParse(result._meta?.teamBookmarks)
	return !result.isError && page.success
		? Response.json(page.data)
		: Response.json({ error: "Bookmarks unavailable" }, { status: 403 })
}

// read the note through metadata reserved for the view
async function readFindingRatingNote(findingId: string): Promise<Response> {
	const result = await callMcpViewTool("read_finding_rating_note", { finding_id: findingId })
	const note = findingRatingNoteResponse.safeParse(result._meta?.findingRatingNote)
	return !result.isError && note.success
		? Response.json(note.data)
		: Response.json({ error: "Rating note unavailable" }, { status: 403 })
}

// a tool result as the response a request expects: the part of the result's MCP view data the request reads, or the
// tool's own words as the error of a result that holds none
function toToolResponse(
	toolResult: McpViewToolResult,
	toResponseBody: (mcpViewData: McpViewData) => unknown,
): Response {
	const responseBody = toolResult.isError ? undefined : toResponseBody(toMcpViewData(toolResult._meta))
	return responseBody === undefined
		? Response.json({ error: toToolResultText(toolResult.content) }, { status: 400 })
		: Response.json(responseBody)
}

// read one page of a comment thread through its tool
async function readCommentThread(searchParams: URLSearchParams): Promise<Response> {
	const { kind, id, cursor } = commentThreadQuery.parse(Object.fromEntries(searchParams))
	const toolResult = await callMcpViewTool("read_hot_takes", { target_kind: kind, target_id: id, cursor })
	return toToolResponse(toolResult, ({ commentThread }) => commentThread)
}

// post a Comment or a reply through its tool, returning the Comment as the thread's request expects it
async function postComment(requestBody: RequestInit["body"]): Promise<Response> {
	const { target, body, parentCommentId, chapterPosition } = postCommentPayload.parse(JSON.parse(String(requestBody)))
	const toolResult = await callMcpViewTool("post_hot_take", {
		target_kind: target.kind,
		target_id: target.id,
		body,
		parent_id: parentCommentId,
		chapter_position: chapterPosition,
	})
	return toToolResponse(
		toolResult,
		({ postedComment }) => postedComment && { comment: postedComment, sharedCommentSlots: null },
	)
}

// save a reaction through its tool, returning the summary as the reaction row's request expects it
async function saveReaction(requestBody: RequestInit["body"]): Promise<Response> {
	const { target, reactionType } = saveReactionPayload.parse(JSON.parse(String(requestBody)))
	const toolResult = await callMcpViewTool("save_reaction", {
		target_kind: target.kind,
		target_id: target.id,
		reaction_type: reactionType,
	})
	return toToolResponse(toolResult, ({ reactionSummary }) => reactionSummary && { summary: reactionSummary })
}

// read one Topic Post through its tool, keeping its discussion's recording for the play button
async function readTopicPost(topicPostId: string): Promise<Response> {
	const toolResult = await callMcpViewTool("read_topic_post", { topic_post_id: topicPostId })
	return toToolResponse(toolResult, ({ topicPost, podcastEpisodes }) => {
		addMcpViewPodcastEpisodes(podcastEpisodes)
		return topicPost
	})
}

// read one Dashboard's chart selection through its tool, returning the read as the dashboard request expects it
async function readDashboard(
	[, dashboardKindParam = "", subjectIdParam = ""]: RegExpExecArray,
	searchParams: URLSearchParams,
): Promise<Response> {
	// the Dashboard's kind, its person or team, and the item kind or format the chart counts
	const { dashboardKind, subjectId } = dashboardParam.parse({
		dashboardKind: dashboardKindParam,
		subjectId: decodeURIComponent(subjectIdParam),
	})
	const { itemKind, format } = dashboardQuery.parse(Object.fromEntries(searchParams))
	const toolResult = await callMcpViewTool("read_dashboard", {
		dashboardKind: DASHBOARD_TOOL_KINDS[dashboardKind],
		...(dashboardKind === "teamDashboard" ? { teamId: subjectId } : { userId: subjectId }),
		selection: format ?? itemKind,
	})
	return toToolResponse(toolResult, ({ dashboard }) => dashboard?.dashboard)
}
