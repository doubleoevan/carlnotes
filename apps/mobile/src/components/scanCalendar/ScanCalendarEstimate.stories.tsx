// the calendar header's estimate for a user who pays for a Topic, whose press opens the breakdown's sheet
import { ScanCalendarEstimate } from "@carlnotes/core/components/ScanCalendarEstimate"
import { SCAN_CALENDAR_STORY_RESPONSE } from "@carlnotes/core/lib/scanCalendarStories"
import type { Meta, StoryObj } from "@storybook/react-native"
import { View } from "react-native"
import { MOBILE_SCAN_CALENDAR_ELEMENTS } from "./scanCalendarElements"

const meta: Meta<typeof ScanCalendarEstimate> = {
	title: "Scan Calendar/ScanCalendarEstimate",
	component: ScanCalendarEstimate,
	args: {
		estimate: SCAN_CALENDAR_STORY_RESPONSE.estimate,
		topics: SCAN_CALENDAR_STORY_RESPONSE.topics,
		elements: MOBILE_SCAN_CALENDAR_ELEMENTS.Estimate,
	},
	parameters: { webReference: "apps/web/src/components/scanCalendar/ScanCalendarEstimate.stories.tsx" },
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

// the header's line, which opens the breakdown
export const Header: Story = {}
