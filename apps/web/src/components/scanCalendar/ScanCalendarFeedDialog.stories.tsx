// the calendar feed's dialog: the private url with its copy button, loading, a failed read, a copy and a failed one, a
// copy of a url that a reset replaced, a reset's line, and the reset's confirmation
import { ScanCalendarFeedDialog } from "@carlnotes/core/components/ScanCalendarFeedDialog"
import { SCAN_CALENDAR_FEED_COPY } from "@carlnotes/core/lib/scanCalendarCopy"
import { SCAN_CALENDAR_STORY_FEED as feed } from "@carlnotes/core/lib/scanCalendarStories"
import type { Meta, StoryObj } from "@storybook/tanstack-react"
import { type ComponentProps, useState } from "react"
import { expect, screen, userEvent } from "storybook/test"
import { podcastFeedDialogElements } from "@/components/podcast/PodcastFeedDialog"
import { Dialog, DialogContent, DialogTitle } from "@/components/primitives/dialog"

const meta: Meta<typeof ScanCalendarFeedDialog> = {
	title: "Scan Calendar/ScanCalendarFeedDialog",
	component: ScanCalendarFeedDialog,
	decorators: [
		(Story) => (
			<Dialog open>
				<DialogContent className="sm:max-w-md">
					<DialogTitle>{SCAN_CALENDAR_FEED_COPY.title}</DialogTitle>
					<Story />
				</DialogContent>
			</Dialog>
		),
	],
	args: { feed, onCopy: async () => true, elements: podcastFeedDialogElements },
}
export default meta
type Story = StoryObj<typeof meta>

// the url read, then loading, and a read that failed
export const Loaded: Story = {}
export const Loading: Story = { args: { feed: { ...feed, feedUrl: null, isLoading: true } } }
export const Unavailable: Story = { args: { feed: { ...feed, feedUrl: null } } }

// a copied url, whose button says so, a failed copy, a reset that went through, and the reset's confirmation
export const Copied: Story = {
	play: async () => {
		await userEvent.click(await screen.findByRole("button", { name: SCAN_CALENDAR_FEED_COPY.copy }))
		await expect(await screen.findByRole("button", { name: SCAN_CALENDAR_FEED_COPY.copied })).toBeVisible()
	},
}
export const CopyFailed: Story = { args: { feed: { ...feed, message: SCAN_CALENDAR_FEED_COPY.copyFailed } } }
export const ResetDone: Story = { args: { feed: { ...feed, message: SCAN_CALENDAR_FEED_COPY.resetDone } } }
export const ResetConfirmation: Story = { args: { feed: { ...feed, isConfirmingReset: true } } }

// the url a reset writes while a copy of the earlier one is on its way
const RESET_FEED_URL = "https://example.test/api/calendar-feeds/fictional-reset-token.ics"

// the dialog whose copy lands after a reset replaced the url it copied
function CopyDuringResetDialog(props: ComponentProps<typeof ScanCalendarFeedDialog>) {
	const [storyFeed, setStoryFeed] = useState(props.feed)
	const handleCopy = async (): Promise<boolean> => {
		setStoryFeed({ ...storyFeed, feedUrl: RESET_FEED_URL })
		return true
	}
	return <ScanCalendarFeedDialog {...props} feed={storyFeed} onCopy={handleCopy} />
}

// a copy of the url a reset replaced leaves the new url's button unconfirmed
export const CopyDuringReset: Story = {
	render: (args) => <CopyDuringResetDialog {...args} />,
	play: async () => {
		await userEvent.click(await screen.findByRole("button", { name: SCAN_CALENDAR_FEED_COPY.copy }))
		await expect(await screen.findByText(RESET_FEED_URL)).toBeVisible()
		await expect(screen.getByRole("button", { name: SCAN_CALENDAR_FEED_COPY.copy })).toBeVisible()
		await expect(screen.queryByRole("button", { name: SCAN_CALENDAR_FEED_COPY.copied })).toBeNull()
	},
}
