// the Scan Calendar on a phone in each view and screen state, over the week that the web stories show
import { ScanCalendar } from "@carlnotes/core/components/ScanCalendar"
import { SCAN_CALENDAR_STORY_NOW, SCAN_CALENDAR_STORY_STATES } from "@carlnotes/core/lib/scanCalendarStories"
import type { Meta, StoryObj } from "@storybook/react-native"
import { ScrollView } from "react-native"
import { fn } from "storybook/test"
import { ScanCalendarFeedButton } from "./ScanCalendarFeedDialog"
import { MOBILE_SCAN_CALENDAR_ELEMENTS } from "./scanCalendarElements"

const meta: Meta<typeof ScanCalendar> = {
	title: "Pages/ScanCalendarPage",
	component: ScanCalendar,
	args: {
		isPhone: true,
		now: SCAN_CALENDAR_STORY_NOW,
		initialView: "day",
		fixedState: SCAN_CALENDAR_STORY_STATES.loaded,
		canPurchase: true,
		toasts: { success: fn(), error: fn() },
		elements: MOBILE_SCAN_CALENDAR_ELEMENTS,
		feedButton: <ScanCalendarFeedButton />,
	},
	parameters: { layout: "fullscreen", webReference: "apps/web/src/pages/ScanCalendarPage.tsx" },
	// the screen's own scroll around the calendar
	decorators: [
		(Story) => (
			<ScrollView contentContainerStyle={{ padding: 16, gap: 16 }}>
				<Story />
			</ScrollView>
		),
	],
}
export default meta
type Story = StoryObj<typeof meta>

// a phone opens on the Day view under the month, and its Week and Month views show each entry's whole image alone,
// with a skipped one muted
export const PhoneDay: Story = {}
export const PhoneWeek: Story = { args: { initialView: "week" } }
export const Month: Story = { args: { initialView: "month" } }

// the Releases Topic with its own choice in the Filters menu, its running Scan and its own count of this month's Scans
export const PhoneDayWithReleases: Story = { args: { fixedState: SCAN_CALENDAR_STORY_STATES.withReleasesTopic } }

// the Day view in dark mode
export const PhoneDayDark: Story = { globals: { backgrounds: { value: "dark" } } }

// a teammate who pays for none of the Topics sees no dollars in the header
export const NoEstimate: Story = { args: { fixedState: SCAN_CALENDAR_STORY_STATES.noEstimate } }

// the screen's states
export const Loading: Story = { args: { fixedState: SCAN_CALENDAR_STORY_STATES.loading } }
export const Empty: Story = { args: { fixedState: SCAN_CALENDAR_STORY_STATES.empty } }
export const Failed: Story = { args: { fixedState: SCAN_CALENDAR_STORY_STATES.failed } }
