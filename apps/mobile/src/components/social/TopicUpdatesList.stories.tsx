import type { TopicUpdatesResponse } from "@carlnotes/contracts/topicUpdates"
import { PODCAST_STORY_FILM_EPISODE } from "@carlnotes/core/lib/podcastEpisodeStories"
import {
	EMPTY_TOPIC_UPDATES_STORY_PAGE,
	LONG_TOPIC_UPDATES_RECAP,
	prepareRecentUpdatesVideoStory,
	TOPIC_UPDATES_STORY_PAGE_WITH_VIDEO,
	toTopicUpdatesStoryPage,
} from "@carlnotes/core/lib/topicUpdatesStories"
import type { Meta, StoryObj } from "@storybook/react-native"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { TopicUpdatesList } from "./TopicUpdatesList"

// a query client that already holds the week's first page of a list, so no story reaches the api
function toStoryQueryClient(
	profileUserId: string | null,
	userId: string,
	newsPage: TopicUpdatesResponse,
	teamId?: string,
): QueryClient {
	const queryClient = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } })
	queryClient.setQueryData(["news", profileUserId, userId, "week", 1, "user", ...(teamId ? [teamId] : [])], newsPage)
	return queryClient
}

// the same full week, film, empty window and profile reads as the web stories
const meta: Meta<typeof TopicUpdatesList> = {
	title: "Social/TopicUpdatesList",
	component: TopicUpdatesList,
	args: {
		profileUserId: null,
		userId: "user-evan",
		recap: "Espresso had a loud week, and the burr debate is not over.",
	},
	parameters: { webReference: "social-topicupdateslist--full-week" },
	decorators: [
		(Story, { args, parameters }) => (
			<QueryClientProvider
				client={toStoryQueryClient(
					args.profileUserId ?? null,
					args.userId ?? "",
					args.firstPage ?? (parameters.newsPage as TopicUpdatesResponse | undefined) ?? toTopicUpdatesStoryPage(1),
					args.teamId,
				)}
			>
				<Story />
			</QueryClientProvider>
		),
	],
}
export default meta
type Story = StoryObj<typeof meta>

export const LongRecap: Story = { args: { recap: LONG_TOPIC_UPDATES_RECAP } }

// 32 rows show five to a page under carl's recap, with the page buttons under them
export const FullWeek: Story = {}

// a Podcast Episode with a film shows the Video pill beside its play pill, which opens the Video sheet
export const WithFilm: Story = {
	parameters: {
		webReference: "social-topicupdateslist--with-film",
		newsPage: toTopicUpdatesStoryPage(1, PODCAST_STORY_FILM_EPISODE),
	},
}

// a week with no row shows its empty line and no page buttons
export const QuietWeek: Story = { parameters: { newsPage: EMPTY_TOPIC_UPDATES_STORY_PAGE } }

// a profile reader sees Carl's note and the Comment author's name
export const Profile: Story = { args: { profileUserId: "user-evan", userId: "user-roastfan" } }

// an admin sees the person's recap above the rows
export const AdminView: Story = {
	args: {
		profileUserId: "user-evan",
		userId: "user-laura",
		firstPage: TOPIC_UPDATES_STORY_PAGE_WITH_VIDEO,
		prepareRecentUpdatesVideo: prepareRecentUpdatesVideoStory,
	},
}

// A Team uses the same heading, window picker and numbered list as a profile.
export const Team: Story = {
	args: {
		teamId: "story-team",
		prepareRecentUpdatesVideo: prepareRecentUpdatesVideoStory,
		firstPage: TOPIC_UPDATES_STORY_PAGE_WITH_VIDEO,
	},
}
