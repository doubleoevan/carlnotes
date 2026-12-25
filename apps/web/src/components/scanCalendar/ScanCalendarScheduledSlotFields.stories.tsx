// the schedule card's slot section: the next Scheduled Slot with its day, time and skip, and a skipped one, inside a
// card as the schedule card shows it
import { ScanCalendarScheduledSlotFields } from "@carlnotes/core/components/ScanCalendarScheduledSlotFields"
import {
	SCAN_CALENDAR_STORY_ENTRIES,
	SCAN_CALENDAR_STORY_NOW,
	SCAN_CALENDAR_STORY_RESPONSE,
	SCAN_CALENDAR_STORY_TOPICS,
} from "@carlnotes/core/lib/scanCalendarStories"
import type { Meta, StoryObj } from "@storybook/tanstack-react"
import { expect, fn, screen } from "storybook/test"
import { WEB_SCAN_CALENDAR_ELEMENTS } from "./scanCalendarElements"

const meta = {
	title: "Scan Calendar/ScanCalendarScheduledSlotFields",
	component: ScanCalendarScheduledSlotFields,
	args: {
		entry: SCAN_CALENDAR_STORY_ENTRIES.scheduled,
		topic: SCAN_CALENDAR_STORY_TOPICS.owned,
		entries: SCAN_CALENDAR_STORY_RESPONSE.entries,
		now: SCAN_CALENDAR_STORY_NOW,
		onMove: fn(),
		onSkip: fn(),
		onPutBack: fn(),
		elements: WEB_SCAN_CALENDAR_ELEMENTS.Schedule,
	},
	decorators: [
		(Story) => (
			<div className="border-border bg-card max-w-md rounded-lg border p-3 shadow-raised">
				<Story />
			</div>
		),
	],
} satisfies Meta<typeof ScanCalendarScheduledSlotFields>
export default meta
type Story = StoryObj<typeof meta>

// the next Scheduled Slot, whose skip switch is off
export const NextScheduledSlot: Story = {
	play: async () => {
		await expect(await screen.findByRole("switch", { name: "Skip" })).not.toBeChecked()
	},
}

// a teammate's skip, with the day and time off until it is put back
export const Skipped: Story = {
	args: { entry: SCAN_CALENDAR_STORY_ENTRIES.skipped, topic: SCAN_CALENDAR_STORY_TOPICS.team },
}
