import { teamBookmarksQuery } from "@carlnotes/contracts/findings"
import { pendingInviteEmailsQuery } from "@carlnotes/contracts/invites"
import { topicTagsQuery } from "@carlnotes/contracts/topics"
import { z } from "zod"
import { parseJsonCursor, timedRowCursor } from "../cursors"
import { loadPendingTopicInviteEmails, ownsInviteList } from "../invite/invites"
import { loadTopicTags } from "../topic/feeds"
import { isTopicFindingVisible } from "../topic/findingPermissions"
import { loadTeamBookmarkPage } from "../topic/teamBookmarks"
import { CONNECT_ACCOUNT_TEXT, toToolTopicId } from "./results"
import { type RegisterToolsOptions, topicIdArgument, toTextResult } from "./toolShapes"

/** Read additional names for one visible card. Return the names only to the app. */
export function registerTopicPageTools({ mcpServer, toolCaller, routeTopicId }: RegisterToolsOptions): void {
	mcpServer.registerTool(
		"read_topic_invite_emails",
		{
			title: "Read pending Topic invites",
			description: "Continue the owner's pending invite emails on a CarlNotes Topic card displayed by Carl.",
			inputSchema: pendingInviteEmailsQuery.required().extend({ topic_id: topicIdArgument }),
			annotations: { title: "Read pending Topic invites", readOnlyHint: true },
			_meta: { ui: { visibility: ["app"] } },
		},
		async ({ topic_id, cursor }) => {
			// Check the server binding and ownership on each page.
			if (toolCaller.kind !== "user") {
				return toTextResult(CONNECT_ACCOUNT_TEXT, true)
			}
			// Reject a different Topic or a malformed boundary before reading any emails.
			const topic = toToolTopicId(routeTopicId, topic_id ?? null)
			if (
				"rejection" in topic ||
				!parseJsonCursor(timedRowCursor, cursor) ||
				!(await ownsInviteList(toolCaller.userId, topic.topicId))
			) {
				return toTextResult("Invites unavailable.", true)
			}
			// Keep the addresses out of text and structured content.
			const page = await loadPendingTopicInviteEmails(topic.topicId, cursor)
			return { ...toTextResult("Invites loaded."), _meta: { pendingInviteEmails: page } }
		},
	)

	// Reuse the feed's visibility rules when the Topic Draft tag picker opens.
	mcpServer.registerTool(
		"read_topic_tags",
		{
			title: "Read Topic tags",
			description: "Continue the connected account's Topic tags in the CarlNotes picker shown by Carl.",
			inputSchema: topicTagsQuery,
			annotations: { title: "Read Topic tags", readOnlyHint: true },
			_meta: { ui: { visibility: ["app"] } },
		},
		async ({ cursor }) => {
			// Return tags only through the app's metadata.
			if (toolCaller.kind !== "user") {
				return toTextResult(CONNECT_ACCOUNT_TEXT, true)
			}
			const page = await loadTopicTags(toolCaller.userId, cursor)
			return { ...toTextResult("Tags loaded."), _meta: { topicTags: page } }
		},
	)

	// Check Finding visibility before continuing a bookmark tooltip.
	mcpServer.registerTool(
		"read_team_bookmarks",
		{
			title: "Read Team bookmarks",
			description: "Continue a Finding's Team bookmarks in the CarlNotes tooltip displayed by Carl.",
			inputSchema: teamBookmarksQuery.extend({ finding_id: z.string().min(1).max(200) }),
			annotations: { title: "Read Team bookmarks", readOnlyHint: true },
			_meta: { ui: { visibility: ["app"] } },
		},
		async ({ finding_id, cursor }) => {
			// Check the current reader on every request.
			if (toolCaller.kind !== "user" || !(await isTopicFindingVisible(toolCaller.userId, finding_id))) {
				return toTextResult("Bookmarks unavailable.", true)
			}
			const page = await loadTeamBookmarkPage(finding_id, cursor, routeTopicId)
			return { ...toTextResult("Bookmarks loaded."), _meta: { teamBookmarks: page } }
		},
	)
}
