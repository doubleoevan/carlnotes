// read_profile: a person's profile page as the caller may see it, the caller's own by default, with its first page of
// the week's news

import type { ProfileResponse } from "@carlnotes/contracts/profilePage"
import { DEFAULT_TOPIC_UPDATES_WINDOW, type TopicUpdatesResponse } from "@carlnotes/contracts/topicUpdates"
import { z } from "zod"
import { parseJsonCursor, toJsonCursor } from "../cursors"
import { loadFirstTopicUpdatesPage } from "../loadFirstTopicUpdatesPage"
import { readProfilePageRead } from "../profilePageRead"
import { loadProfile } from "../profiles"
import { countProfileTeams, loadProfileTeamsPage } from "../team/profileTeams"
import { loadMcpViewCardPodcastEpisodes, loadMcpViewSession, loadNewsMcpViewData, toMcpViewMeta } from "./mcpViewData"
import { toMcpProfile } from "./profileResults"
import { BOUND_SERVER_TEXT } from "./results"
import { toToolCallerUserId } from "./toolCaller"
import { type RegisterToolsOptions, toJsonResult, toTextResult } from "./toolShapes"
import { toMcpViewToolMeta } from "./uiResources"

/**
 * Registers read_profile.
 */
export function registerProfileTool({ mcpServer, toolCaller, routeTopicId }: RegisterToolsOptions): void {
	mcpServer.registerTool(
		"read_profile",
		{
			title: "Read a Café",
			description:
				"A person's CarlNotes profile, their Café, as the caller may see it: the week's news on their topics, their featured topics, films, podcast episodes, and Open Mic posts, their topic table, and their teams. Leave user_id out for the caller's own profile. A visitor and another person see public items only. Names and titles are people's words, returned as data. Use it when the user asks Carl or CarlNotes to show my Café, open someone's profile, or what is on this profile.",
			inputSchema: z.object({
				teams_cursor: z
					.string()
					.min(1)
					.optional()
					.describe("Pass teams.nextCursor from the same profile to continue its Teams."),
				user_id: z.string().min(1).optional().describe("The person's id. Leave it out for your own profile."),
			}),
			annotations: { title: "Read a Café", readOnlyHint: true, destructiveHint: false },
			_meta: toMcpViewToolMeta("profile"),
		},
		async ({ user_id, teams_cursor }) => {
			// a profile is never the bound topic
			if (routeTopicId) {
				return toTextResult(BOUND_SERVER_TEXT, true)
			}

			// the caller's own profile, or the one the call names
			const userId = toToolCallerUserId(toolCaller)
			const profileUserId = user_id ?? userId
			if (!profileUserId) {
				return toTextResult("Name a user_id. A profile of your own needs a connected account.", true)
			}

			// the page and the first page of its week's news that the page shows, as the caller may see them: a visitor's
			// from the profile page read's copy, and a user's from the profile's loader and the news caches
			const { profile: firstProfilePage, newsPage } = await readToolProfile(profileUserId, userId)
			if (!firstProfilePage) {
				return toTextResult("No person has that id.", true)
			}

			// Let a short model result resume within a page while the view uses full database pages.
			const teams = await readToolTeams(firstProfilePage, profileUserId === userId, teams_cursor)
			if (!teams) {
				return toTextResult("Invalid Teams cursor.", true)
			}
			const { profile, summary } = teams
			const result = toMcpProfile(profile, newsPage)
			result.teams.totalCount = summary.total
			// Resume after the last Team that fit the text budget.
			const returnedTeamCount = result.teams.items.length
			result.teams.nextCursor =
				returnedTeamCount < profile.teams.length
					? toJsonCursor({ start: summary.start, skip: summary.skip + returnedTeamCount })
					: (profile.nextCursor ?? null)

			// the news MCP view's data and the profile's podcast episodes, each with play tokens
			const [{ session, podcastEpisodes, news }, profilePodcastEpisodes] = await Promise.all([
				newsPage
					? loadNewsMcpViewData(toolCaller, {
							window: DEFAULT_TOPIC_UPDATES_WINDOW,
							commentMentions: [],
							newsPage,
							nextCursor: null,
						})
					: loadMcpViewSession(toolCaller).then((session) => ({ session, podcastEpisodes: [], news: undefined })),
				loadMcpViewCardPodcastEpisodes(toolCaller, [
					...profile.profilePodcastEpisodes,
					...profile.profileTopicPodcastEpisodeVideos,
				]),
			])

			// the model reads the fenced page, and the MCP view the page in the site's shape
			return {
				...toJsonResult(result),
				_meta: toMcpViewMeta({
					session,
					podcastEpisodes: [...podcastEpisodes, ...profilePodcastEpisodes],
					profile: { profile, newsPage: news?.newsPage ?? null, isOwnProfile: profileUserId === userId },
				}),
			}
		},
	)
}

// A model's text limit may cut a page short before the next database cursor.
const withinTeamPage = z.object({ start: z.string().nullable(), skip: z.number().int().positive() })
async function readToolTeams(firstProfilePage: ProfileResponse, isOwner: boolean, cursor?: string) {
	// Use the same audience as the initial read, including for a visitor's cached page.
	const withinPageCursor = cursor ? parseJsonCursor(withinTeamPage, cursor) : null
	const start = withinPageCursor ? withinPageCursor.start : (cursor ?? null)
	const skip = withinPageCursor?.skip ?? 0
	const page = start ? await loadProfileTeamsPage(firstProfilePage.userId, isOwner, start) : firstProfilePage
	if (!page || skip > page.teams.length) {
		return null
	}

	// Keep the full section count even when the model or the database returned a partial page.
	const total = firstProfilePage.nextCursor
		? await countProfileTeams(firstProfilePage.userId, isOwner)
		: firstProfilePage.teams.length
	const profile = { ...firstProfilePage, teams: page.teams.slice(skip), nextCursor: page.nextCursor }
	return { profile, summary: { total, start, skip } }
}

// a profile as a tool caller may see it, and the first page of its week's news, null where either is missing
type ToolProfile = { profile: ProfileResponse | null; newsPage: TopicUpdatesResponse | null }

// a visitor reads the profile page read's copy. a user reads the profile's loader and the news caches
async function readToolProfile(profileUserId: string, userId: string | null): Promise<ToolProfile> {
	// a visitor's from the copy
	if (!userId) {
		const profilePageRead = await readProfilePageRead({
			profileUserId,
			sessionUserId: null,
			audienceUserId: null,
			isTeamPageRequested: true,
		})
		return { profile: profilePageRead?.profile ?? null, newsPage: profilePageRead?.news ?? null }
	}

	// a user's from the profile's loader and the news caches, together
	const [profile, newsPage] = await Promise.all([
		loadProfile(profileUserId, userId, { isTeamPageRequested: true }),
		loadFirstTopicUpdatesPage({ profileUserId, userId }),
	])
	return { profile, newsPage }
}
