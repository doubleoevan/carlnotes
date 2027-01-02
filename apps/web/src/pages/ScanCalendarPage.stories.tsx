// the Scan Calendar in each view and page state, at desktop width and on a 375-pixel phone, over one fixed week
import { ScanCalendar } from "@carlnotes/core/components/ScanCalendar"
import { SCAN_CALENDAR_SCHEDULE_CARD_HINT } from "@carlnotes/core/lib/scanCalendarCopy"
import { SCAN_CALENDAR_STORY_NOW, SCAN_CALENDAR_STORY_STATES } from "@carlnotes/core/lib/scanCalendarStories"
import { cn } from "@carlnotes/nightshift/classNames"
import type { Meta, StoryObj } from "@storybook/tanstack-react"
import { expect, fn, screen, waitFor } from "storybook/test"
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

// the desktop views, with the month in its card above them and the schedule card's hint beside it, which a press on an
// entry replaces with its Topic
export const Week: Story = {
	play: async ({ canvas }) => {
		await expect(await canvas.findByText(SCAN_CALENDAR_SCHEDULE_CARD_HINT)).toBeVisible()
	},
}
export const WeekWithLoadedTopic: Story = {
	play: async ({ canvas, userEvent }) => {
		await userEvent.click(await canvas.findByRole("group", { name: "Espresso gear, Upcoming" }))
		await expect(await canvas.findByRole("link", { name: "Espresso gear" })).toBeVisible()
		await expect(canvas.queryByText(SCAN_CALENDAR_SCHEDULE_CARD_HINT)).toBeNull()
	},
}

// the week of a Releases Topic, with the Releases choice in the Filters menu, the running update, and the count of its
// updates beside the scans left this month
export const WeekWithReleases: Story = {
	args: { fixedState: SCAN_CALENDAR_STORY_STATES.withReleasesTopic },
	play: async ({ canvas, userEvent }) => {
		await expect(
			await canvas.findByRole("group", { name: "Releases · Open Source Releases, Carl is updating…" }),
		).toBeVisible()
		await expect(canvas.getByText(/4 Releases/)).toBeVisible()
		await userEvent.click(canvas.getByRole("button", { name: /Filters/ }))
		const releasesChoice = await screen.findByRole("button", { name: "Releases" })
		await waitFor(() => expect(releasesChoice).toBeVisible())
	},
}
export const Day: Story = { args: { initialView: "day" } }
export const Month: Story = { args: { initialView: "month" } }

// a phone opens on the Day view under the month, and its Week and Month views show each entry's whole image alone,
// with a skipped one muted
export const PhoneDay: Story = { args: { isPhone: true, initialView: "day" }, globals: PHONE_VIEWPORT_GLOBALS }
export const PhoneWeek: Story = {
	args: { isPhone: true, initialView: "week" },
	globals: PHONE_VIEWPORT_GLOBALS,
	play: async ({ canvas }) => {
		// the image sits inside its entry, and the schedule card shows no hint
		const calendarEntry = await canvas.findByRole("group", { name: "AI news, Upcoming, Moved by maria" })
		const calendarEntryImage = calendarEntry.firstElementChild as HTMLElement
		await expect(calendarEntryImage.getBoundingClientRect().right).toBeLessThanOrEqual(
			calendarEntry.getBoundingClientRect().right,
		)
		await expect(canvas.queryByText(SCAN_CALENDAR_SCHEDULE_CARD_HINT)).toBeNull()
	},
}
export const PhoneMonth: Story = { args: { isPhone: true, initialView: "month" }, globals: PHONE_VIEWPORT_GLOBALS }

// a teammate who pays for none of the Topics sees no dollars in the header
export const NoEstimate: Story = { args: { fixedState: SCAN_CALENDAR_STORY_STATES.noEstimate } }

// the page's states
export const Loading: Story = { args: { fixedState: SCAN_CALENDAR_STORY_STATES.loading } }
export const Empty: Story = { args: { fixedState: SCAN_CALENDAR_STORY_STATES.empty } }
export const Failed: Story = { args: { fixedState: SCAN_CALENDAR_STORY_STATES.failed } }
