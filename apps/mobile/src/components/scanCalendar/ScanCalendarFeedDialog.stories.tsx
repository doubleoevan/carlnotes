// the calendar feed's sheet: the private url with its copy button, loading, a failed read, a failed copy, a reset's
// line, and the reset's confirmation. A press on Copy link shows its copied label
import { ScanCalendarFeedDialog } from "@carlnotes/core/components/ScanCalendarFeedDialog"
import { SCAN_CALENDAR_FEED_COPY } from "@carlnotes/core/lib/scanCalendarCopy"
import { SCAN_CALENDAR_STORY_FEED as feed } from "@carlnotes/core/lib/scanCalendarStories"
import type { Meta, StoryObj } from "@storybook/react-native"
import { ScrollView } from "react-native"
import { podcastFeedDialogElements } from "@/components/podcast/PodcastFeedDialog"

const meta: Meta<typeof ScanCalendarFeedDialog> = {
	title: "Scan Calendar/ScanCalendarFeedDialog",
	component: ScanCalendarFeedDialog,
	args: { feed, onCopy: async () => true, elements: podcastFeedDialogElements },
	parameters: { webReference: "apps/web/src/components/scanCalendar/ScanCalendarFeedDialog.stories.tsx" },
	decorators: [
		(Story) => (
			<ScrollView contentContainerClassName="p-4">
				<Story />
			</ScrollView>
		),
	],
}
export default meta
type Story = StoryObj<typeof meta>

// the url read, then loading, and a read that failed
export const Loaded: Story = {}
export const Loading: Story = { args: { feed: { ...feed, feedUrl: null, isLoading: true } } }
export const Unavailable: Story = { args: { feed: { ...feed, feedUrl: null } } }

// a failed copy, a reset that went through, and the reset's confirmation
export const CopyFailed: Story = { args: { feed: { ...feed, message: SCAN_CALENDAR_FEED_COPY.copyFailed } } }
export const ResetDone: Story = { args: { feed: { ...feed, message: SCAN_CALENDAR_FEED_COPY.resetDone } } }
export const ResetConfirmation: Story = { args: { feed: { ...feed, isConfirmingReset: true } } }
