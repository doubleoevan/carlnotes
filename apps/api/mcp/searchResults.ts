// what the mcp search tool returns: the site search's page with every row's absolute url, the search that found it,
// and the search page's url, under the same search rate limit the site's route counts against
import type { McpSearchPage } from "@carlnotes/contracts/mcpViews"
import { type SearchRequest, type SearchRow, toSearchPath } from "@carlnotes/contracts/search"
import { toAbsoluteTopicImageUrls } from "@carlnotes/contracts/topicImages"
import { appUrl } from "@carlnotes/server/appUrl"
import { countSearchRateLimitHit } from "../rateLimit"
import { searchSite } from "../search/search"
import { toFindingSkillText, toMcpFindingSkill } from "./findingResults"
import { type ToolCaller, toToolCallerUserId } from "./toolCaller"

// what a visitor or a user past the search rate limit reads
export const SEARCH_RATE_LIMITED_TEXT = "That's a lot of searching for one minute. Try again in a minute."

// who is searching, the client address a visitor counts under, and the search
type SearchForToolOptions = { toolCaller: ToolCaller; clientAddress: string | null; searchRequest: SearchRequest }

/**
 * Runs the site search for an mcp caller, or returns the rate limit's text for a caller past it.
 */
export async function searchForTool({
	toolCaller,
	clientAddress,
	searchRequest,
}: SearchForToolOptions): Promise<McpSearchPage | { text: string }> {
	// count the search against the site's search limit under the caller's key
	const userId = toToolCallerUserId(toolCaller)
	if (!(await countSearchRateLimitHit({ userId, clientAddress }))) {
		return { text: SEARCH_RATE_LIMITED_TEXT }
	}

	// the site's search, with each row's absolute url and image urls, and the search page's url
	const searchPage = await searchSite({ userId, clientAddress, searchRequest, entryPoint: "mcp" })
	const siteUrl = appUrl()
	return {
		...searchPage,
		rows: searchPage.rows.map((searchRow) => ({
			...toAbsoluteImageSearchRow(searchRow, siteUrl),
			...(searchRow.kind === "finding"
				? {
						url: searchRow.finding.url,
						skill: searchRow.finding.skill && toMcpFindingSkill(searchRow.finding.skill),
					}
				: { url: `${siteUrl}${searchRow.path}` }),
		})),
		searchRequest,
		searchUrl: `${siteUrl}${toSearchPath({ ...searchRequest, page: 1 })}`,
	}
}

// a search row with every image url absolute: a topic's and its latest podcast episode's, a podcast episode's own, or
// a Topic Post's
function toAbsoluteImageSearchRow(searchRow: SearchRow, siteUrl: string): SearchRow {
	if (searchRow.kind === "topic") {
		const { image, latestPodcastEpisode } = searchRow.topic
		return {
			...searchRow,
			topic: {
				...searchRow.topic,
				image: image && toAbsoluteTopicImageUrls(image, siteUrl),
				latestPodcastEpisode: latestPodcastEpisode && {
					...latestPodcastEpisode,
					image: latestPodcastEpisode.image && toAbsoluteTopicImageUrls(latestPodcastEpisode.image, siteUrl),
				},
			},
		}
	}
	if (searchRow.kind === "podcastEpisode") {
		const { image } = searchRow.podcastEpisode
		return {
			...searchRow,
			podcastEpisode: { ...searchRow.podcastEpisode, image: image && toAbsoluteTopicImageUrls(image, siteUrl) },
		}
	}
	if (searchRow.kind === "topicPost") {
		const { image } = searchRow.topicPost
		return {
			...searchRow,
			topicPost: { ...searchRow.topicPost, image: image && toAbsoluteTopicImageUrls(image, siteUrl) },
		}
	}
	return searchRow
}

/**
 * Returns a search page as lines a client without an MCP view reads: each row's kind, name, and url, the Skill of a
 * finding's package, then where the page sits.
 */
export function toSearchText(mcpSearchPage: McpSearchPage): string {
	if (mcpSearchPage.rowCount === 0) {
		return `Nothing matches "${mcpSearchPage.searchRequest.q}".`
	}

	// a line per row with the Skill of a finding's package under it, then the page's place and the search page that holds
	// every result
	const rowLines = mcpSearchPage.rows.flatMap((mcpSearchRow) => [
		`${mcpSearchRow.kind === "topic" && mcpSearchRow.topic.packageSkill ? `Skill (${mcpSearchRow.topic.packageSkill.registry}:${mcpSearchRow.topic.packageSkill.name})` : mcpSearchRow.kind}: ${mcpSearchRow.name} — ${mcpSearchRow.url}`,
		...(mcpSearchRow.skill ? [toFindingSkillText(mcpSearchRow.skill)] : []),
	])
	const pageLine = `Page ${mcpSearchPage.page} of ${mcpSearchPage.pageCount}, ${mcpSearchPage.rowCount} results. Every result: ${mcpSearchPage.searchUrl}`
	return [...rowLines, pageLine].join("\n")
}
