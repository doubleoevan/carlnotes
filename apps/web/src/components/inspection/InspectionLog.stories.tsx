import { toTestTopicResponse } from "@carlnotes/contracts/topicFeedTestFixtures"
import {
	INSPECTION_LOG_WITHOUT_EPISODE,
	INSPECTION_STORY_TOPIC_FIELDS,
	PAGED_INSPECTION_LOG,
} from "@carlnotes/core/lib/inspectionTopicPageStories"
import { PODCAST_STORY_FILM_EPISODE } from "@carlnotes/core/lib/podcastEpisodeStories"
import type { Meta, StoryObj } from "@storybook/tanstack-react"
import { expect, fn } from "storybook/test"
import { InspectionLog } from "./InspectionLog"

// the date, commit and read label leave room for one or both playback buttons depending on the screen width
const meta = {
	title: "Inspection/InspectionLog",
	component: InspectionLog,
	args: {
		topic: toTestTopicResponse({
			...INSPECTION_STORY_TOPIC_FIELDS,
			inspectionLog: [
				{
					id: "inspection-1",
					startedAt: "2026-12-08T13:19:00Z",
					status: "succeeded",
					failureReason: null,
					commitSha: "4f2a9c1d7e3b5a8f0c6d2e4b1a9f7c3e5d8b0a2c",
					readMode: "full",
					findingCounts: null,
					podcastEpisode: { ...PODCAST_STORY_FILM_EPISODE, season: 2026, episodeNumber: 1 },
				},
			],
			inspectionLogCount: 1,
		}),
		onReloadTopicPage: fn(async () => {}),
	},
} satisfies Meta<typeof InspectionLog>
export default meta
type Story = StoryObj<typeof meta>
export const Playback: Story = {}

export const WithoutEpisode: Story = {
	args: {
		topic: toTestTopicResponse({
			...INSPECTION_STORY_TOPIC_FIELDS,
			inspectionLog: [INSPECTION_LOG_WITHOUT_EPISODE],
			inspectionLogCount: 1,
		}),
	},
	play: async ({ canvas }) => {
		await expect(canvas.getByText("Inspection log")).toBeVisible()
		await expect(canvas.getByText("Static checks did not finish")).toBeVisible()
	},
}

export const Paged: Story = {
	args: {
		topic: toTestTopicResponse({
			...INSPECTION_STORY_TOPIC_FIELDS,
			inspectionLog: PAGED_INSPECTION_LOG,
			inspectionLogCount: PAGED_INSPECTION_LOG.length,
		}),
	},
	play: async ({ canvas }) => {
		await expect(canvas.getByRole("navigation", { name: "Inspection log pages" })).toBeVisible()
	},
}
