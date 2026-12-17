import type { InspectionLogEntry, TopicResponse } from "@carlnotes/contracts/topics"
import {
	INSPECTION_LOG_WITHOUT_EPISODE,
	INSPECTION_STORY_TOPIC_FIELDS,
	PAGED_INSPECTION_LOG,
} from "@carlnotes/core/lib/inspectionTopicPageStories"
import type { Meta, StoryObj } from "@storybook/react-native"
import { ScrollView } from "react-native"
import { STORY_PODCAST_EPISODE, STORY_TOPIC_PAGE, TopicPageStoryProvider } from "@/components/topic/topicPageStories"
import { InspectionLog } from "./InspectionLog"

// one finished Inspection with its podcast episode, which each story entry changes in part
const STORY_ENTRY: InspectionLogEntry = {
	id: "inspection-1",
	startedAt: "2026-11-30T15:00:00Z",
	status: "succeeded",
	failureReason: null,
	commitSha: "4f2a9c1d7e3b5a8f0c6d2e4b1a9f7c3e5d8b0a2c",
	findingCounts: null,
	podcastEpisode: { ...STORY_PODCAST_EPISODE, season: 2026, episodeNumber: 3 },
}

// the inspection Topic, with an Inspection under way, a finished one, and a failed one
const STORY_INSPECTION_TOPIC: TopicResponse = {
	...STORY_TOPIC_PAGE,
	...INSPECTION_STORY_TOPIC_FIELDS,
	inspectionLog: [
		{ ...STORY_ENTRY, id: "inspection-3", startedAt: "2026-12-02T15:00:00Z", status: "running", podcastEpisode: null },
		STORY_ENTRY,
		{ ...STORY_ENTRY, id: "inspection-0", startedAt: "2026-11-28T15:00:00Z", status: "failed", podcastEpisode: null },
	],
	inspectionLogCount: 3,
}

// the Inspection log with its Binder, empty, and over two pages, as the web's card shows it at phone width, without api
// reads
const meta: Meta<typeof InspectionLog> = {
	title: "Inspection/InspectionLog",
	component: InspectionLog,
	parameters: { webReference: "apps/web/src/components/inspection/InspectionLog.tsx at 375px" },
	args: { topic: STORY_INSPECTION_TOPIC },
	decorators: [
		(Story) => (
			<TopicPageStoryProvider>
				<ScrollView className="w-full" contentContainerClassName="p-4">
					<Story />
				</ScrollView>
			</TopicPageStoryProvider>
		),
	],
}
export default meta
type Story = StoryObj<typeof meta>
export const Default: Story = {}
export const Empty: Story = { args: { topic: { ...STORY_INSPECTION_TOPIC, inspectionLog: [], inspectionLogCount: 0 } } }
export const Paged: Story = {
	args: {
		topic: {
			...STORY_INSPECTION_TOPIC,
			inspectionLog: PAGED_INSPECTION_LOG,
			inspectionLogCount: PAGED_INSPECTION_LOG.length,
		},
	},
}

export const WithoutEpisode: Story = {
	args: {
		topic: { ...STORY_INSPECTION_TOPIC, inspectionLog: [INSPECTION_LOG_WITHOUT_EPISODE], inspectionLogCount: 1 },
	},
}
