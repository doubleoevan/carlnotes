// what the finding tools return for a visitor or a user: a page of the feed or a search, the Skill of a finding's
// package, and the writes on a finding
import type { FindingSkill, TopicFinding } from "@carlnotes/contracts/findings"
import type { McpFindingSkill } from "@carlnotes/contracts/mcpViews"
import { skillPackageFromKey } from "@carlnotes/contracts/packageSkills"
import { toTopicPath } from "@carlnotes/contracts/seo"
import { SITE_URL } from "@carlnotes/contracts/site"
import type { ReactionSummary } from "@carlnotes/contracts/social"
import type { UpdatesFinding } from "@carlnotes/contracts/updates"
import { loadSkillTopicsOfFindings } from "@carlnotes/db/findingSkills"
import type { topics } from "@carlnotes/db/schema/topics"
import { loadUserOrPublicLiteLLMKey } from "@carlnotes/models/litellm"
import { isBudgetRejection, SPENT_BUDGET_REJECTION } from "@carlnotes/models/models"
import { searchTopicFindings as rankTopicFindings } from "@carlnotes/pipeline/chat/retrieve"
import { loadTopicAccessAndFindings } from "../topic/accessibleFindings"
import { saveFindingFeedback, setBookmarked, setConsumed, setRating } from "../topic/findingFeedback"
import {
	fromCursor,
	loadVisibleTopic,
	MCP_PAGE_MAX_CHARS,
	MCP_PAGE_SIZE,
	type McpPage,
	packPage,
	packPageFromWindow,
} from "./results"
import { type ToolCaller, toMcpAnalyticsProperties, toToolCallerUserId } from "./toolCaller"

// the most findings that a search ranks
const MCP_SEARCH_FINDING_LIMIT = 40

// what a visitor reads if the search has no public key to embed with, and if the public key's month is spent
const SEARCH_NEEDS_ACCOUNT_TEXT =
	"Search needs a connected CarlNotes account on this server. The feed read works without one."
const PUBLIC_KEY_SPENT_TEXT =
	"Carl's public search budget is spent for this month. Connect a CarlNotes account to keep searching, or read the feed as is."

// a finding as the feed and search return it
export type McpFinding = {
	findingId: string
	title: string | null
	url: string
	source: string | null
	resourceKind: string
	// Carl's review
	relevanceScore: number
	relevanceExplanation: string
	publishedAt: string | null
	// the user's own fields, consumed and bookmarked, on a user's result alone
	isConsumed?: boolean
	isBookmarked?: boolean
	// the finding's reactions at a glance, on a finding that has any
	reactions?: McpFindingReactions
	// the public Skill of the finding's package, on a finding whose package has one
	skill?: McpFindingSkill
}

// a finding's reactions as a tool returns them: how many people chose each reaction type
type McpFindingReactions = { counts: { reactionType: string; count: number }[] }

// a page of a topic's feed for a tool caller: the page that the model reads, the topic, and the window of findings that
// the page was read from
export type TopicFeed = {
	mcpPage: McpPage<McpFinding>
	topic: typeof topics.$inferSelect
	topicFindings: TopicFinding[]
}

/**
 * Returns a page of a topic's feed in stored relevance order, or null for a topic that the tool caller may not see.
 * Only a user's page has the consumed and bookmark fields.
 */
export async function readTopicFeed(
	toolCaller: ToolCaller,
	topicId: string,
	pageCursor: string | null,
): Promise<TopicFeed | null> {
	const visibleTopic = await loadVisibleTopic(toolCaller, topicId)
	if (!visibleTopic) {
		return null
	}

	// read one row more than fits on a page, from the cursor's offset, so the page knows whether any finding remains
	const cursorOffset = fromCursor(pageCursor)
	const { topicFindings } = await loadTopicAccessAndFindings({
		topic: visibleTopic,
		userId: toToolCallerUserId(toolCaller),
		pageWindow: { offset: cursorOffset, rowCount: MCP_PAGE_SIZE + 1 },
		isRatedDownExcluded: true,
	})

	// shape each finding for the tool caller and pack the page from the window
	const mcpFindings = topicFindings.map((topicFinding) => toMcpFinding(toolCaller, topicFinding))
	return { mcpPage: packPageFromWindow(mcpFindings, { offset: cursorOffset }), topic: visibleTopic, topicFindings }
}

// what a search returns: a page of findings, or a message that says why the search could not run
export type SearchFindingsResult = { mcpPage: McpPage<McpFinding> } | { rejectionText: string }

/**
 * Returns a page of a topic's findings ranked against a query, or null for a topic that the tool caller may not see.
 * A visitor's search runs on the public key, and a user's search runs on their own key.
 */
export async function searchFindings(
	toolCaller: ToolCaller,
	topicId: string,
	searchQuery: string,
	pageCursor: string | null,
): Promise<SearchFindingsResult | null> {
	const visibleTopic = await loadVisibleTopic(toolCaller, topicId)
	if (!visibleTopic) {
		return null
	}

	// bill the embedding to the user's own LiteLLM key or to the public key. a visitor cannot search if the public key
	// is unset
	const litellmApiKey = await loadUserOrPublicLiteLLMKey(toToolCallerUserId(toolCaller))
	if (toolCaller.kind === "visitor" && !litellmApiKey) {
		return { rejectionText: SEARCH_NEEDS_ACCOUNT_TEXT }
	}

	// rank the findings, and return a message for a spent budget
	try {
		const userId = toToolCallerUserId(toolCaller)
		const rankedFindings = await rankTopicFindings(
			visibleTopic.id,
			userId,
			searchQuery,
			MCP_SEARCH_FINDING_LIMIT,
			litellmApiKey,
		)
		const mcpFindingSkills = await loadMcpFindingSkills(rankedFindings.map(({ findingId }) => findingId))
		// shape the ranked rows as findings, with no per-user fields
		const mcpFindings = rankedFindings.map((rankedFinding) => ({
			findingId: rankedFinding.findingId,
			title: rankedFinding.title,
			url: rankedFinding.url,
			source: rankedFinding.source,
			resourceKind: rankedFinding.resourceKind,
			relevanceScore: rankedFinding.relevanceScore,
			relevanceExplanation: rankedFinding.relevanceExplanation,
			publishedAt: rankedFinding.publishedAt.toISOString(),
			skill: mcpFindingSkills.get(rankedFinding.findingId),
		}))
		return { mcpPage: packPage(mcpFindings, fromCursor(pageCursor), MCP_PAGE_MAX_CHARS, MCP_PAGE_SIZE) }
	} catch (error) {
		// return a message for a spent budget, the public key's or the user's own. rethrow anything else
		if (isBudgetRejection(error)) {
			return { rejectionText: toolCaller.kind === "visitor" ? PUBLIC_KEY_SPENT_TEXT : SPENT_BUDGET_REJECTION }
		}
		throw error
	}
}

/**
 * Marks a finding consumed for the user. Returns false if the user may not see the finding.
 */
export async function markFindingConsumed(
	toolCaller: ToolCaller & { kind: "user" },
	findingId: string,
): Promise<boolean> {
	return setConsumed(toolCaller.userId, findingId, true, toMcpAnalyticsProperties(toolCaller))
}

/**
 * Rates a finding up or down for the user, or clears the rating. Returns false if the user may not rate the finding.
 */
export async function rateFinding(
	toolCaller: ToolCaller & { kind: "user" },
	findingId: string,
	findingRating: "up" | "down" | null,
	ratingNote?: string,
): Promise<boolean> {
	return setRating(toolCaller.userId, findingId, findingRating, toMcpAnalyticsProperties(toolCaller), ratingNote)
}

/**
 * Saves the user's own words about a finding. Returns false if the user may not rate the finding.
 */
export async function sendFindingFeedback(
	toolCaller: ToolCaller & { kind: "user" },
	findingId: string,
	feedbackText: string,
): Promise<boolean> {
	return saveFindingFeedback({
		userId: toolCaller.userId,
		findingId,
		feedback: feedbackText,
		analyticsProperties: toMcpAnalyticsProperties(toolCaller),
	})
}

/**
 * Bookmarks or unbookmarks a finding for the user. Returns false if the user may not bookmark the finding.
 */
export async function bookmarkFinding(
	toolCaller: ToolCaller & { kind: "user" },
	findingId: string,
	isBookmarked: boolean,
): Promise<boolean> {
	return setBookmarked(toolCaller.userId, findingId, isBookmarked, toMcpAnalyticsProperties(toolCaller))
}

/**
 * Returns a finding for the tool caller. Only a user's finding has the consumed and bookmark fields.
 */
export function toMcpFinding(toolCaller: ToolCaller, topicFinding: TopicFinding): McpFinding {
	const mcpFinding: McpFinding = {
		findingId: topicFinding.findingId,
		title: topicFinding.title,
		url: topicFinding.url,
		source: topicFinding.source,
		resourceKind: topicFinding.resourceKind,
		relevanceScore: topicFinding.relevanceScore,
		relevanceExplanation: topicFinding.relevanceExplanation,
		publishedAt: topicFinding.publishedAt,
		...toMcpFindingReactions(topicFinding),
		skill: topicFinding.skill && toMcpFindingSkill(topicFinding.skill),
	}
	if (toolCaller.kind === "visitor") {
		return mcpFinding
	}
	return { ...mcpFinding, isConsumed: topicFinding.isConsumed, isBookmarked: topicFinding.isBookmarked }
}

/**
 * Returns the Skill of a finding's package as every tool returns it: its title, url, and package.
 */
export function toMcpFindingSkill({
	id,
	name,
	packageSkill,
}: Pick<FindingSkill, "id" | "name" | "packageSkill">): McpFindingSkill {
	return { title: name, url: `${SITE_URL}${toTopicPath({ id, name })}`, package: packageSkill }
}

/**
 * Returns the line that names the Skill of a finding's package in a result's text.
 */
export function toFindingSkillText({ title, url }: McpFindingSkill): string {
	return `CarlNotes Skill: ${title} ${url}`
}

/**
 * Returns the public Skill of each finding's package as a tool returns it, by the finding's id.
 */
export async function loadMcpFindingSkills(findingIds: string[]): Promise<Map<string, McpFindingSkill>> {
	if (findingIds.length === 0) {
		return new Map()
	}

	// leave out every private Skill
	const skillTopicRows = await loadSkillTopicsOfFindings(findingIds)
	return new Map(
		skillTopicRows
			.filter(({ visibility }) => visibility === "public")
			.map(({ findingId, packageKey, ...skillTopicRow }) => [
				findingId,
				toMcpFindingSkill({ ...skillTopicRow, packageSkill: skillPackageFromKey(packageKey) }),
			]),
	)
}

// a finding of the updates list as the model reads it
export type McpUpdatesFinding = Omit<UpdatesFinding, "skill" | "canMakeSkill"> & { skill?: McpFindingSkill }

/**
 * Returns a finding of the updates list as the model reads it. Its Skill has only a title, url, and package.
 */
export function toMcpUpdatesFinding({
	skill,
	canMakeSkill,
	...updatesFindingFields
}: UpdatesFinding): McpUpdatesFinding {
	return { ...updatesFindingFields, skill: skill && toMcpFindingSkill(skill) }
}

// a finding's reactions for a tool result, or nothing for a finding with none
function toMcpFindingReactions({ reactions }: TopicFinding): { reactions?: McpFindingReactions } {
	return reactions && reactions.counts.length > 0 ? { reactions: { counts: toToolReactionCounts(reactions) } } : {}
}

/**
 * Returns how many people chose each reaction type.
 */
export function toToolReactionCounts({ counts }: ReactionSummary): McpFindingReactions["counts"] {
	return counts.map(({ reactionType, count }) => ({ reactionType, count }))
}
