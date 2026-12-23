import { toApiUrl } from "@carlnotes/client/apiClient"
import { fetchPodcastEpisode } from "@carlnotes/client/podcastEpisodeClient"
import { PODCAST_STORY_FILM_EPISODE, PodcastEpisodeStory } from "@carlnotes/core/lib/podcastEpisodeStories"
import { toRecentUpdatesVideoStoryRequest } from "@carlnotes/core/lib/topicUpdatesStories"
import type { Meta, StoryObj } from "@storybook/tanstack-react"
import { expect, fn, mocked, spyOn, waitFor, within } from "storybook/test"
import { findLoadedDialog } from "../../../.storybook/play"
import { TopicVideoDialog } from "./TopicVideoDialog"

// The ordinary episode stories share these args. Recent updates video stories supply their video request in render.
function EpisodeDialog(props: { podcastEpisodeId: string; title: string; onClose: () => void }) {
	return <TopicVideoDialog {...props} />
}

const meta = {
	title: "Podcast/TopicVideoDialog",
	component: EpisodeDialog,
	args: {
		podcastEpisodeId: PODCAST_STORY_FILM_EPISODE.id,
		title: PODCAST_STORY_FILM_EPISODE.title ?? "",
		onClose: fn(),
	},
	parameters: { webReference: "apps/web/src/components/podcast/TopicVideoDialog.tsx at 375px" },
	decorators: [
		(Story) => (
			<PodcastEpisodeStory episode={PODCAST_STORY_FILM_EPISODE}>
				<Story />
			</PodcastEpisodeStory>
		),
	],
} satisfies Meta<typeof EpisodeDialog>
export default meta
type Story = StoryObj<typeof meta>

// the dialog on the film's poster, which waits for a press
export const Poster: Story = {
	beforeEach: () => {
		mocked(fetchPodcastEpisode).mockResolvedValue(PODCAST_STORY_FILM_EPISODE)
	},
}

// open the source inside the film dialog and restore focus to Seek on Escape
export const KeyboardChapterSource: Story = {
	beforeEach: Poster.beforeEach,
	play: async ({ userEvent }) => {
		// open the current chapter from the seek bar and follow focus to the source link
		const film = within(document.body)
		const seekInput = await film.findByRole("slider", { name: "Seek" })
		seekInput.focus()
		await userEvent.keyboard("{Enter}")
		const chapterPreview = await film.findByRole("dialog", { name: "Chapter source" })
		const sourceLink = within(chapterPreview).getByRole("link", { name: /opens in a new tab/ })
		await waitFor(() => expect(sourceLink).toHaveFocus())

		// dismiss the preview while the film dialog stays open and Seek regains focus
		await userEvent.keyboard("{Escape}")
		await waitFor(() => expect(chapterPreview).not.toBeInTheDocument())
		await expect(seekInput).toHaveFocus()
	},
}

// the dialog while the podcast episode loads
export const Loading: Story = {
	beforeEach: () => {
		mocked(fetchPodcastEpisode).mockReturnValue(new Promise(() => {}))
	},
}

// the dialog if the podcast episode fails to load
export const Failed: Story = {
	beforeEach: () => {
		mocked(fetchPodcastEpisode).mockResolvedValue(null)
	},
}

// Redirect fixture media to the files delivered with Nightshift, including when it runs under /nightshift/.
// In a UI test capture, also refuse autoplay as a browser can. The recent updates video stays paused on its first frame,
// and the seek bar stays at the start, so every image matches.
function mapRecentUpdatesVideoMedia() {
	mocked(toApiUrl).mockImplementation((path) => path)
	if ("__uiTestsCaptureMode" in window) {
		spyOn(HTMLMediaElement.prototype, "play").mockRejectedValue(new DOMException("Autoplay refused", "NotAllowedError"))

		// Keep the still image on its own layer. Chrome otherwise moves the image between layers as the video loads,
		// and each layer scales the image slightly differently.
		const stillImageStyle = document.createElement("style")
		stillImageStyle.textContent = '[role="dialog"] img { will-change: transform; }'
		document.head.append(stillImageStyle)
		return () => stillImageStyle.remove()
	}
}

export const RecentUpdatesVideoReady: Story = {
	beforeEach: mapRecentUpdatesVideoMedia,
	render: (args) => (
		<TopicVideoDialog
			title="Brews News reel"
			videoRequest={toRecentUpdatesVideoStoryRequest("ready")}
			onClose={args.onClose}
		/>
	),
}

export const RecentUpdatesVideoCold: Story = {
	beforeEach: mapRecentUpdatesVideoMedia,
	render: (args) => (
		<TopicVideoDialog
			title="Brews News reel"
			videoRequest={toRecentUpdatesVideoStoryRequest("cold")}
			onClose={args.onClose}
		/>
	),
}

export const RecentUpdatesVideoPreparing: Story = {
	play: async () => {
		const dialog = await findLoadedDialog()
		await expect(within(dialog).getByText("Steeping…")).toBeVisible()
		await expect(dialog.scrollWidth).toBe(dialog.clientWidth)
	},
	beforeEach: mapRecentUpdatesVideoMedia,
	render: (args) => (
		<TopicVideoDialog
			title="Brews News reel"
			videoRequest={toRecentUpdatesVideoStoryRequest("pending")}
			onClose={args.onClose}
		/>
	),
}

export const RecentUpdatesVideoClipsOnly: Story = {
	beforeEach: mapRecentUpdatesVideoMedia,
	play: async () => {
		// The fixture's [0, 4] cue intersects this [1, 3] chapter. Its later cue falls outside the cut.
		const dialog = await within(document.body).findByRole("dialog")
		await waitFor(
			() => {
				const cues = dialog.querySelector("video")?.textTracks[0]?.cues
				expect(Array.from(cues ?? []).map((cue) => [cue.startTime, cue.endTime])).toEqual([[1, 3]])
			},
			{ timeout: 5000 },
		)
	},
	render: (args) => (
		<TopicVideoDialog
			title="Brews News reel"
			videoRequest={toRecentUpdatesVideoStoryRequest("clipsOnly")}
			onClose={args.onClose}
		/>
	),
}

export const RecentUpdatesVideoEmpty: Story = {
	beforeEach: mapRecentUpdatesVideoMedia,
	render: (args) => (
		<TopicVideoDialog
			title="Brews News reel"
			videoRequest={toRecentUpdatesVideoStoryRequest("empty")}
			onClose={args.onClose}
		/>
	),
}

export const RecentUpdatesVideoFailed: Story = {
	beforeEach: mapRecentUpdatesVideoMedia,
	render: (args) => (
		<TopicVideoDialog
			title="Brews News reel"
			videoRequest={toRecentUpdatesVideoStoryRequest("failed")}
			onClose={args.onClose}
		/>
	),
}

export const RecentUpdatesVideoDurationLimit: Story = {
	beforeEach: mapRecentUpdatesVideoMedia,
	render: (args) => (
		<TopicVideoDialog
			title="Brews News reel"
			videoRequest={toRecentUpdatesVideoStoryRequest("durationLimit")}
			onClose={args.onClose}
		/>
	),
}
