// the schedule card's slot section: the next Scheduled Slot with its day, time and skip, and a skipped one, inside a
// card as the schedule card shows it
import { ScanCalendarScheduledSlotFields } from "@carlnotes/core/components/ScanCalendarScheduledSlotFields"
import {
	SCAN_CALENDAR_STORY_ENTRIES,
	SCAN_CALENDAR_STORY_NOW,
	SCAN_CALENDAR_STORY_RESPONSE,
	SCAN_CALENDAR_STORY_TOPICS,
} from "@carlnotes/core/lib/scanCalendarStories"
import type { Meta, StoryObj } from "@storybook/react-native"
import { View } from "react-native"
import { fn } from "storybook/test"
import { MOBILE_SCAN_CALENDAR_ELEMENTS } from "./scanCalendarElements"

const meta: Meta<typeof ScanCalendarScheduledSlotFields> = {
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
		elements: MOBILE_SCAN_CALENDAR_ELEMENTS.Schedule,
	},
	parameters: {
		surface: "card",
		webReference: "apps/web/src/components/scanCalendar/ScanCalendarScheduledSlotFields.stories.tsx",
	},
	decorators: [
		(Story) => (
			<View className="p-4">
				<Story />
			</View>
		),
	],
}
export default meta
type Story = StoryObj<typeof meta>

// the next Scheduled Slot, whose skip switch is off
export const NextScheduledSlot: Story = {}

// a teammate's skip, with the day and time off until it is put back
export const Skipped: Story = {
	args: { entry: SCAN_CALENDAR_STORY_ENTRIES.skipped, topic: SCAN_CALENDAR_STORY_TOPICS.team },
}

// the next Scheduled Slot in dark mode
export const NextScheduledSlotDark: Story = { globals: { backgrounds: { value: "dark" } } }
