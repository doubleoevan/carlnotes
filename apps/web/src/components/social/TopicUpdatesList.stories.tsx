import { toApiUrl } from "@carlnotes/client/apiClient"
// the Topic updates list: a full week in numbered pages, a Podcast Episode with a film, a quiet hour, a closed list, a profile's
// rows as another reader, and an admin reading another person's profile

import { fetchPodcastEpisode } from "@carlnotes/client/podcastEpisodeClient"
import { fetchTopicPost } from "@carlnotes/client/topicPostClient"
import { fetchHomeTopicUpdates, fetchProfileTopicUpdates } from "@carlnotes/client/topicUpdatesClient"
import { PODCAST_STORY_FILM_EPISODE } from "@carlnotes/core/lib/podcastEpisodeStories"
import { TOPIC_POST_DISCUSSION_STORY } from "@carlnotes/core/lib/topicPostStories"
import {
	EMPTY_TOPIC_UPDATES_STORY_PAGE,
	LONG_TOPIC_UPDATES_RECAP,
	prepareRecentUpdatesVideoStory,
	TOPIC_UPDATES_STORY_PAGE_WITH_VIDEO,
	toTopicUpdatesStoryPage,
} from "@carlnotes/core/lib/topicUpdatesStories"
import type { Meta, StoryObj } from "@storybook/tanstack-react"
import { expect, mocked, waitFor, within } from "storybook/test"
import { findVisibleByText } from "../../../.storybook/play"
import { TopicUpdatesList } from "./TopicUpdatesList"

const meta = {
	title: "Social/TopicUpdatesList",
	component: TopicUpdatesList,
	args: {
		profileUserId: null,
		userId: "user-evan",
		recap: "Espresso had a loud week, and the burr debate is not over.",
	},
	// the week reads the story's pages, and every other window reads as empty, so no story reaches the api
	beforeEach: () => {
		const toStoryNews = async ({ window, page }: { window: string; page: number }) =>
			window === "week" ? toTopicUpdatesStoryPage(page) : EMPTY_TOPIC_UPDATES_STORY_PAGE
		mocked(fetchHomeTopicUpdates).mockImplementation(toStoryNews)
		mocked(fetchProfileTopicUpdates).mockImplementation((_profileUserId, query) => toStoryNews(query))
		mocked(fetchTopicPost).mockResolvedValue(TOPIC_POST_DISCUSSION_STORY)
	},
	decorators: [
		(Story) => (
			<div className="max-w-xl">
				<Story />
			</div>
		),
	],
} satisfies Meta<typeof TopicUpdatesList>

export default meta
type Story = StoryObj<typeof meta>

export const LongRecap: Story = { args: { recap: LONG_TOPIC_UPDATES_RECAP } }

// Open the Finding, then page through the week's numbered rows.
export const FullWeek: Story = {
	play: async ({ canvas, userEvent }) => {
		await expect(await canvas.findByText("12 reactions on your hot take")).toBeInTheDocument()
		await expect(canvas.getByRole("button", { name: "Week" })).toHaveAttribute("aria-pressed", "true")
		await expect(canvas.getByRole("link", { name: "Grinders, scales, and the pour" })).toBeInTheDocument()
		// the Podcast Episode's row plays its episode and holds no Topic note button, and the Topic Post's row opens the
		// post's info popup in the Topic note's place
		await expect(canvas.getAllByRole("button", { name: "Topic details" })).toHaveLength(2)
		await expect(canvas.getAllByRole("button", { name: "About this post" })).toHaveLength(1)
		await userEvent.click(canvas.getByText("Why pressure profiling changes espresso"))
		await findVisibleByText("Topic Finding", { exact: true })
		await userEvent.keyboard("{Escape}")
		await userEvent.click(within(canvas.getByRole("navigation")).getByText("2"))
		await expect(await canvas.findByText("Grinders, scales, and the pour")).toBeInTheDocument()
		await expect(within(canvas.getByRole("navigation")).getByText("2")).toHaveAttribute("aria-current", "page")
	},
}

// a Podcast Episode with a film shows the Video pill beside its play pill, which opens the Video dialog on the film's
// poster
export const WithFilm: Story = {
	beforeEach: () => {
		mocked(fetchHomeTopicUpdates).mockImplementation(async ({ page }) =>
			toTopicUpdatesStoryPage(page, PODCAST_STORY_FILM_EPISODE),
		)
		mocked(fetchPodcastEpisode).mockResolvedValue(PODCAST_STORY_FILM_EPISODE)
	},
	play: async ({ canvas, userEvent }) => {
		await userEvent.click(await canvas.findByRole("button", { name: /E\d+, Open film/ }))
		await waitFor(() => expect(within(document.body).getByRole("dialog")).toBeInTheDocument())
	},
}

// the hour holds no row, so the list shows its empty line under the picker and no page buttons
export const QuietHour: Story = {
	play: async ({ canvas, userEvent }) => {
		await userEvent.click(canvas.getByRole("button", { name: "Hour" }))
		await expect(await canvas.findByText("A quiet hour. Carl kept the kettle on.")).toBeInTheDocument()
		await expect(canvas.getByRole("button", { name: "Hour" })).toHaveAttribute("aria-pressed", "true")
		await expect(canvas.queryByRole("navigation")).toBeNull()
	},
}

// the heading closes the list to its title and picker, and choosing a window opens it again
export const Closed: Story = {
	play: async ({ canvas, userEvent }) => {
		await canvas.findByText("12 reactions on your hot take")
		await userEvent.click(canvas.getByRole("button", { name: "Brews News" }))
		await expect(canvas.queryByText("12 reactions on your hot take")).toBeNull()
		await userEvent.click(canvas.getByRole("button", { name: "Week" }))
		await expect(await canvas.findByText("12 reactions on your hot take")).toBeInTheDocument()
	},
}

// a profile reader sees Carl's note and the Comment author's name
export const Profile: Story = {
	args: { profileUserId: "user-evan", userId: "user-roastfan" },
	play: async ({ canvas }) => {
		await expect(await canvas.findByText("12 reactions on Evan's hot take")).toBeInTheDocument()
		await expect(canvas.getByRole("heading", { name: "Brews News" })).toBeInTheDocument()
	},
}

// an admin sees the person's recap and the same window controls as every other reader
export const AdminView: Story = {
	args: {
		profileUserId: "user-evan",
		userId: "user-laura",
		firstPage: TOPIC_UPDATES_STORY_PAGE_WITH_VIDEO,
		prepareRecentUpdatesVideo: prepareRecentUpdatesVideoStory,
	},
	parameters: { session: "admin" },
	beforeEach: () => {
		mocked(toApiUrl).mockImplementation((path) => path)
	},
	play: async ({ canvas }) => {
		await expect(await canvas.findByText(/Espresso had a loud week/)).toBeInTheDocument()
		await expect(canvas.queryByRole("combobox")).not.toBeInTheDocument()
		await expect(canvas.getByRole("button", { name: "Play Brews News reel" })).toBeVisible()
		await expect(canvas.getByRole("button", { name: "Week" })).toHaveAttribute("aria-pressed", "true")
	},
}

// A Team uses the same heading, window picker and numbered list as a profile.
export const Team: Story = {
	beforeEach: () => {
		mocked(toApiUrl).mockImplementation((path) => path)
	},
	play: async ({ canvas }) => {
		// Keep the three periods together below the title on phones and at the right edge on desktop.
		const picker = await canvas.findByRole("group", { name: "Brews News window" })
		const heading = canvas.getByRole("heading", { name: "Brews News" }).getBoundingClientRect()
		const play = canvas.getByRole("button", { name: "Play Brews News reel" }).getBoundingClientRect()
		const periods = within(picker)
			.getAllByRole("button")
			.map((button) => button.getBoundingClientRect())
		await expect(periods.every((period) => period.top === periods[0]?.top)).toBe(true)
		const bounds = picker.getBoundingClientRect()
		if (window.matchMedia("(min-width: 40rem)").matches) {
			await expect(bounds.left).toBeGreaterThan(play.right)
			await expect(bounds.right).toBeCloseTo(picker.parentElement?.getBoundingClientRect().right ?? 0, 0)
		} else {
			await expect(bounds.top).toBeGreaterThanOrEqual(Math.max(play.bottom, heading.bottom))
			await expect(bounds.left).toBeCloseTo(heading.left, 0)
		}
	},
	args: {
		teamId: "story-team",
		prepareRecentUpdatesVideo: prepareRecentUpdatesVideoStory,
		firstPage: TOPIC_UPDATES_STORY_PAGE_WITH_VIDEO,
	},
}
