// read_profile: another person and a visitor read a profile as the profile page shows it to them, with every name
// fenced, a visitor names whose profile, the MCP view reads the unfenced page, and a topic-bound server reads no
// profile
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { MCP_VIEW_META_KEY, type McpViewData } from "@carlnotes/contracts/mcpViews"
import {
	toPodcastEpisodeFixture,
	toPodcastEpisodeSummaryFixture,
} from "@carlnotes/contracts/podcastEpisodeTestFixtures"
import type { ProfilePodcastEpisodeCard, ProfileResponse } from "@carlnotes/contracts/profilePage"
import { UNTRUSTED_DATA_TAG } from "@carlnotes/models/prompts/write"
import * as readTopicUpdates from "../news/readTopicUpdates"
import * as profilePageRead from "../profilePageRead"
import * as profiles from "../profiles"
import * as mcpViewData from "./mcpViewData"
import { BOUND_SERVER_TEXT } from "./results"
import { toResultText, toToolHandler, USER, VISITOR } from "./toolTestFixtures"

// put the spies back after each test
afterEach(() => {
	mock.restore()
})

// what read_profile returns
type ReadProfileResult = {
	username: string
	includesNonPublicTopics: boolean
	topicTable: { items: { name: string; visibility: string }[]; totalCount: number }
}

// another person's profile as a reader who is not that person sees it: one public topic and no other cards
const PUBLIC_PROFILE = {
	userId: "user-2",
	username: "vienna",
	joinedAt: "2026-01-01T00:00:00.000Z",
	subscriberCount: 3,
	includesNonPublicTopics: false,
	isBlocked: false,
	profileTopics: [],
	profileTopicPodcastEpisodeVideos: [],
	profilePodcastEpisodes: [],
	profileTopicPosts: [],
	topics: [{ id: "topic-1", name: "Espresso", visibility: "public", keptCount: 4 }],
	teams: [],
} as unknown as ProfileResponse

// the profile, an empty week of news, and the MCP view's reads of the caller and the news
function stubProfile(): ReturnType<typeof spyOn> {
	spyOn(readTopicUpdates, "readTopicUpdates").mockResolvedValue({ newsEvents: [] } as never)
	spyOn(mcpViewData, "loadMcpViewSession").mockResolvedValue(null)
	spyOn(mcpViewData, "loadMcpViewCardPodcastEpisodes").mockResolvedValue([])
	spyOn(mcpViewData, "loadNewsMcpViewData").mockImplementation(async (_toolCaller, news) => ({
		session: null,
		podcastEpisodes: [],
		news,
	}))
	return spyOn(profiles, "loadProfile").mockResolvedValue(PUBLIC_PROFILE)
}

test("another person reads a profile as the profile page shows it to them, with the names fenced", async () => {
	const loadProfileSpy = stubProfile()
	const toolResult = await toToolHandler("read_profile")({ user_id: "user-2" })
	const readProfileResult = toolResult.structuredContent as ReadProfileResult

	// the reader's id decides what the page shows, and the public topic comes back fenced
	expect(loadProfileSpy).toHaveBeenCalledWith("user-2", "user-1", { isTeamPageRequested: true })
	expect(readProfileResult.includesNonPublicTopics).toBe(false)
	expect(readProfileResult.username).toContain(UNTRUSTED_DATA_TAG)
	expect(readProfileResult.topicTable.items).toHaveLength(1)
	expect(readProfileResult.topicTable.items[0]?.name).toContain(UNTRUSTED_DATA_TAG)
})

test("the model can continue a Team section cut short by the text budget", async () => {
	// Load more long Team names than fit in one result.
	stubProfile()
	const teams = Array.from({ length: 50 }, (_, i) => ({
		teamId: `team-${i}`,
		name: "Espresso".repeat(8),
		memberCount: 2,
		isPublic: true,
	}))
	spyOn(profiles, "loadProfile").mockResolvedValue({ ...PUBLIC_PROFILE, teams } as ProfileResponse)
	const read = toToolHandler("read_profile")
	let cursor: string | undefined
	const ids: string[] = []
	do {
		// Follow text offsets without skipping rows at a database boundary.
		const { structuredContent } = await read({ user_id: "user-2", teams_cursor: cursor })
		const { teams: section } = structuredContent as {
			teams: { items: { teamId: string }[]; nextCursor?: string; totalCount: number }
		}
		expect(section.totalCount).toBe(50)
		ids.push(...section.items.map((row) => row.teamId))
		cursor = section.nextCursor
	} while (cursor && ids.length < 51)
	expect(ids).toEqual(teams.map((row) => row.teamId))
})

test("the MCP view reads the unfenced page, its first page of news, and whose profile it is", async () => {
	stubProfile()
	const toolResult = await toToolHandler("read_profile")({ user_id: "user-2" })
	const { profile } = (toolResult._meta?.[MCP_VIEW_META_KEY] ?? {}) as McpViewData
	expect(profile?.profile.username).toBe("vienna")
	expect(profile?.newsPage).toEqual({ newsEvents: [] } as never)
	expect(profile?.isOwnProfile).toBe(false)

	// the caller's own profile is theirs
	const ownToolResult = await toToolHandler("read_profile")({})
	expect(((ownToolResult._meta?.[MCP_VIEW_META_KEY] ?? {}) as McpViewData).profile?.isOwnProfile).toBe(true)
})

test("a visitor reads a named profile from the profile page read's copy, and must name one", async () => {
	// the visitors' copy of the profile, which the tool reads in place of the profile's loader
	const loadProfileSpy = stubProfile()
	const readProfilePageReadSpy = spyOn(profilePageRead, "readProfilePageRead").mockResolvedValue({
		head: null,
		profile: PUBLIC_PROFILE,
		news: null,
		userState: null,
	} as never)
	const toolResult = await toToolHandler("read_profile", VISITOR)({ user_id: "user-2" })
	expect((toolResult.structuredContent as ReadProfileResult).username).toContain("vienna")
	expect(readProfilePageReadSpy).toHaveBeenCalledWith({
		profileUserId: "user-2",
		sessionUserId: null,
		audienceUserId: null,
		isTeamPageRequested: true,
	})
	expect(loadProfileSpy).not.toHaveBeenCalled()

	// with no id there is no profile of their own to read
	const namelessToolResult = await toToolHandler("read_profile", VISITOR)({})
	expect(namelessToolResult.isError).toBe(true)
	expect(readProfilePageReadSpy).toHaveBeenCalledTimes(1)
})

test("a topic-bound server reads no profile", async () => {
	const loadProfileSpy = stubProfile()
	const toolResult = await toToolHandler("read_profile", USER, "topic-1")({})
	expect(toResultText(toolResult)).toBe(BOUND_SERVER_TEXT)
	expect(loadProfileSpy).not.toHaveBeenCalled()
})

// a public topic's podcast episode card on a profile
function toProfilePodcastEpisodeCard(podcastEpisodeId: string): ProfilePodcastEpisodeCard {
	return {
		podcastEpisode: toPodcastEpisodeSummaryFixture({ id: podcastEpisodeId }),
		topic: { id: "topic-1", name: "Espresso", path: "/topics/topic-1/espresso", image: null },
		reactionCount: 0,
		isTopicPublic: true,
		isTopicOwned: true,
	}
}

test("the profile's podcast episodes and films reach the MCP view with play tokens, beside the news's", async () => {
	stubProfile()
	const profileWithCards = {
		...PUBLIC_PROFILE,
		profilePodcastEpisodes: [toProfilePodcastEpisodeCard("episode-1")],
		profileTopicPodcastEpisodeVideos: [toProfilePodcastEpisodeCard("episode-2")],
	} as unknown as ProfileResponse
	spyOn(profiles, "loadProfile").mockResolvedValue(profileWithCards)
	const playablePodcastEpisode = toPodcastEpisodeFixture({ id: "episode-1" })
	const loadSpy = spyOn(mcpViewData, "loadMcpViewCardPodcastEpisodes").mockResolvedValue([playablePodcastEpisode])

	// both cards' podcast episodes load for the caller and play from the view's data
	const toolResult = await toToolHandler("read_profile")({ user_id: "user-2" })
	expect(loadSpy).toHaveBeenCalledWith(USER, [
		...profileWithCards.profilePodcastEpisodes,
		...profileWithCards.profileTopicPodcastEpisodeVideos,
	])
	expect(((toolResult._meta?.[MCP_VIEW_META_KEY] ?? {}) as McpViewData).podcastEpisodes).toEqual([
		playablePodcastEpisode,
	])
})
