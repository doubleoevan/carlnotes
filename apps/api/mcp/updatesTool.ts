// the tool that returns an updates list, with the text a host without an MCP view reads

import { SITE_URL } from "@carlnotes/contracts/site"
import {
	DEFAULT_UPDATES_MINUTES,
	EMPTY_UPDATES_TEXT,
	UPDATES_MINUTES,
	type Updates,
} from "@carlnotes/contracts/updates"
import { toUntrustedFence } from "@carlnotes/models/prompts/write"
import { z } from "zod"
import { type BuiltUpdates, buildUpdates } from "../topic/updates"
import { type McpUpdatesFinding, toFindingSkillText, toMcpUpdatesFinding } from "./findingResults"
import { loadUpdatesMcpViewData, toMcpViewMeta } from "./mcpViewData"
import { CONNECT_ACCOUNT_TEXT, toToolTopicId } from "./results"
import { toMcpAnalyticsProperties } from "./toolCaller"
import { type RegisterToolsOptions, toPageResult, topicIdArgument, toTextResult } from "./toolShapes"
import { toMcpViewToolMeta } from "./uiResources"

// the arguments the tool takes: a reading length, and the one topic of a scoped list
const updatesToolInput = z.object({
	minutes: z
		.literal(UPDATES_MINUTES)
		.optional()
		.describe("How many minutes of updates to read: 5, 15, or 30. Leave it out for 15."),
	topic_id: topicIdArgument.describe("One topic to read updates on. Leave it out for every topic the user follows."),
})

/**
 * Registers the tool that returns a user's unread findings as an updates list.
 */
export function registerUpdatesTool({ mcpServer, toolCaller, routeTopicId }: RegisterToolsOptions): void {
	mcpServer.registerTool(
		"read_updates",
		{
			title: "Read updates",
			description:
				"Read the user's CarlNotes updates: the unread findings Carl would read next across the topics they follow, or on one topic, trimmed to 5, 15, or 30 minutes of reading. Every finding it returns counts as read, so the next call moves on. Use it for requests like what's new, catch me up, update me, or what's new on a topic. Call it once for each time the user asks.",
			inputSchema: updatesToolInput,
			annotations: { title: "Read updates", readOnlyHint: false, destructiveHint: false, openWorldHint: false },
			_meta: toMcpViewToolMeta("updates"),
		},
		async ({ minutes, topic_id }) => {
			// a bound server covers its topic, and an argument naming another is rejected before anything reads it
			const toolTopic = routeTopicId || topic_id ? toToolTopicId(routeTopicId, topic_id ?? null) : { topicId: null }
			if ("rejection" in toolTopic) {
				return toTextResult(toolTopic.rejection, true)
			}
			if (toolCaller.kind !== "user") {
				return toTextResult(CONNECT_ACCOUNT_TEXT)
			}

			// build the list, which marks its findings read
			const updates = await buildUpdates({
				userId: toolCaller.userId,
				minutes: minutes ?? DEFAULT_UPDATES_MINUTES,
				topicId: toolTopic.topicId,
				analyticsProperties: toMcpAnalyticsProperties(toolCaller),
			})
			if (!updates) {
				return toPageResult(null)
			}

			// the model reads a fenced copy, and the MCP view reads the plain list from its data
			const fencedUpdates = toFencedUpdates(updates)
			return {
				content: [{ type: "text", text: toUpdatesText(fencedUpdates) }],
				structuredContent: fencedUpdates,
				_meta: toMcpViewMeta(await loadUpdatesMcpViewData(toolCaller, updates)),
			}
		},
	)
}

// the list as the model reads it
type McpUpdates = Omit<Updates, "findings"> & { findings: McpUpdatesFinding[] }

/**
 * Returns the list the model reads, with everything a page or a model wrote fenced as data. The rows' Topics and podcast
 * episodes go to the MCP view alone.
 */
export function toFencedUpdates({ recap, findings, moreCount, morePath }: BuiltUpdates): McpUpdates {
	const toFencedText = toUntrustedFence()
	return {
		recap: recap && toFencedText(recap),
		findings: findings.map(toMcpUpdatesFinding).map((mcpUpdatesFinding) => ({
			...mcpUpdatesFinding,
			title: mcpUpdatesFinding.title && toFencedText(mcpUpdatesFinding.title),
			url: toFencedText(mcpUpdatesFinding.url),
			source: mcpUpdatesFinding.source && toFencedText(mcpUpdatesFinding.source),
			topicName: toFencedText(mcpUpdatesFinding.topicName),
			relevanceExplanation: toFencedText(mcpUpdatesFinding.relevanceExplanation),
			skill: mcpUpdatesFinding.skill && {
				...mcpUpdatesFinding.skill,
				title: toFencedText(mcpUpdatesFinding.skill.title),
			},
		})),
		moreCount,
		morePath,
	}
}

/**
 * Returns the whole list as text: the recap, each finding's title, topic, link, explanation, and Skill, and the more
 * link.
 */
export function toUpdatesText(mcpUpdates: McpUpdates): string {
	if (mcpUpdates.findings.length === 0) {
		return EMPTY_UPDATES_TEXT
	}

	// one block for each finding, in ranked order
	const findingBlocks = mcpUpdates.findings.map((mcpUpdatesFinding, index) =>
		[
			`${index + 1}. ${mcpUpdatesFinding.title ?? mcpUpdatesFinding.url}`,
			`Topic: ${mcpUpdatesFinding.topicName}`,
			`Link: ${mcpUpdatesFinding.url}`,
			mcpUpdatesFinding.relevanceExplanation,
			mcpUpdatesFinding.skill && toFindingSkillText(mcpUpdatesFinding.skill),
		]
			.filter(Boolean)
			.join("\n"),
	)

	// the recap and the more link appear only if the list has them
	const moreLine =
		mcpUpdates.moreCount > 0 ? `And ${mcpUpdates.moreCount} more: ${SITE_URL}${mcpUpdates.morePath}` : null
	return [mcpUpdates.recap, ...findingBlocks, moreLine].filter(Boolean).join("\n\n")
}
