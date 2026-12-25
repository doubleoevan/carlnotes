// the calendar header's estimate for a user who pays for a Topic, and the breakdown it opens
import { ScanCalendarEstimate } from "@carlnotes/core/components/ScanCalendarEstimate"
import { SCAN_CALENDAR_STORY_RESPONSE } from "@carlnotes/core/lib/scanCalendarStories"
import type { Meta, StoryObj } from "@storybook/tanstack-react"
import { expect, screen, waitFor } from "storybook/test"
import { PHONE_VIEWPORT_GLOBALS } from "../../../.storybook/viewports"
import { WEB_SCAN_CALENDAR_ELEMENTS } from "./scanCalendarElements"

const meta = {
	title: "Scan Calendar/ScanCalendarEstimate",
	component: ScanCalendarEstimate,
	args: {
		estimate: SCAN_CALENDAR_STORY_RESPONSE.estimate,
		topics: SCAN_CALENDAR_STORY_RESPONSE.topics,
		elements: WEB_SCAN_CALENDAR_ELEMENTS.Estimate,
	},
} satisfies Meta<typeof ScanCalendarEstimate>
export default meta
type Story = StoryObj<typeof meta>

// the header's line
export const Header: Story = {}

// the breakdown a press opens: each Topic's spend, Scans left and estimate, with the totals under them
export const Breakdown: Story = {
	play: async ({ userEvent }) => {
		await userEvent.click(await screen.findByRole("button", { name: "$44.36 this month" }))
		await waitFor(() => expect(screen.getByText("Coffee science")).toBeVisible())
	},
}

// the breakdown on a phone, with all four columns in view
export const PhoneBreakdown: Story = {
	globals: PHONE_VIEWPORT_GLOBALS,
	play: async (context) => {
		await Breakdown.play?.(context)
		const tableScrollRegion = screen.getByRole("table").parentElement as HTMLElement
		await expect(tableScrollRegion.scrollWidth).toBeLessThanOrEqual(tableScrollRegion.clientWidth)
	},
}
