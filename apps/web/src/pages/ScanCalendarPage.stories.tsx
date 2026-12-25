// the Scan Calendar in each view and page state, at desktop width and on a 375-pixel phone, over one fixed week
import { ScanCalendar } from "@carlnotes/core/components/ScanCalendar"
import { SCAN_CALENDAR_STORY_NOW, SCAN_CALENDAR_STORY_STATES } from "@carlnotes/core/lib/scanCalendarStories"
import { cn } from "@carlnotes/nightshift/classNames"
import type { Meta, StoryObj } from "@storybook/tanstack-react"
import { fn } from "storybook/test"
import { ScanCalendarFeedButton } from "@/components/scanCalendar/ScanCalendarFeedDialog"
import { WEB_SCAN_CALENDAR_ELEMENTS } from "@/components/scanCalendar/scanCalendarElements"
import { PAGE_CLASS } from "@/lib/styleClasses"
import { DESKTOP_VIEWPORT_GLOBALS, PHONE_VIEWPORT_GLOBALS } from "../../.storybook/viewports"

const meta = {
	title: "Pages/ScanCalendarPage",
	component: ScanCalendar,
	args: {
		isPhone: false,
		now: SCAN_CALENDAR_STORY_NOW,
		initialView: "week",
		fixedState: SCAN_CALENDAR_STORY_STATES.loaded,
		canPurchase: true,
		toasts: { success: fn(), error: fn() },
		elements: WEB_SCAN_CALENDAR_ELEMENTS,
		feedButton: <ScanCalendarFeedButton />,
	},
	globals: DESKTOP_VIEWPORT_GLOBALS,
	// the page's own frame around the calendar
	decorators: [
		(Story) => (
			<main className={cn(PAGE_CLASS, "flex flex-col")}>
				<Story />
			</main>
		),
	],
} satisfies Meta<typeof ScanCalendar>
export default meta
type Story = StoryObj<typeof meta>

// the desktop views, with the month in its card above them
export const Week: Story = {}
export const Day: Story = { args: { initialView: "day" } }
export const Month: Story = { args: { initialView: "month" } }

// a phone opens on the Day view under the month
export const PhoneDay: Story = { args: { isPhone: true, initialView: "day" }, globals: PHONE_VIEWPORT_GLOBALS }
export const PhoneWeek: Story = { args: { isPhone: true, initialView: "week" }, globals: PHONE_VIEWPORT_GLOBALS }

// a teammate who pays for none of the Topics sees no dollars in the header
export const NoEstimate: Story = { args: { fixedState: SCAN_CALENDAR_STORY_STATES.noEstimate } }

// the page's states
export const Loading: Story = { args: { fixedState: SCAN_CALENDAR_STORY_STATES.loading } }
export const Empty: Story = { args: { fixedState: SCAN_CALENDAR_STORY_STATES.empty } }
export const Failed: Story = { args: { fixedState: SCAN_CALENDAR_STORY_STATES.failed } }
