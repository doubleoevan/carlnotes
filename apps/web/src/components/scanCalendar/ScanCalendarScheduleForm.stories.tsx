// the schedule card's form for an owned Topic, a paused one, an inspection Topic, and one that starts on each push,
// inside a card as the schedule card shows it
import { ScanCalendarScheduleForm } from "@carlnotes/core/components/ScanCalendarScheduleForm"
import { SCAN_CALENDAR_STORY_NOW, SCAN_CALENDAR_STORY_TOPICS } from "@carlnotes/core/lib/scanCalendarStories"
import type { Meta, StoryObj } from "@storybook/tanstack-react"
import { expect, fn, screen } from "storybook/test"
import { WEB_SCAN_CALENDAR_ELEMENTS } from "./scanCalendarElements"

const meta = {
	title: "Scan Calendar/ScanCalendarScheduleForm",
	component: ScanCalendarScheduleForm,
	args: {
		topic: SCAN_CALENDAR_STORY_TOPICS.owned,
		deviceTimeZone: "America/Los_Angeles",
		now: SCAN_CALENDAR_STORY_NOW,
		onSave: fn(async () => true),
		elements: WEB_SCAN_CALENDAR_ELEMENTS.Schedule,
	},
	decorators: [
		(Story) => (
			<div className="border-border bg-card max-w-md rounded-lg border p-3 shadow-raised">
				<Story />
			</div>
		),
	],
} satisfies Meta<typeof ScanCalendarScheduleForm>
export default meta
type Story = StoryObj<typeof meta>

// an owned daily Topic, whose fields save as they change
export const Owner: Story = {}

// an inspection Topic at its monthly frequency, whose select offers Weekly and On push
export const Inspection: Story = {
	args: { topic: SCAN_CALENDAR_STORY_TOPICS.inspection },
}

// Releases, whose weekly frequency is fixed, so only its time and day show
export const ReleasesTopic: Story = {
	args: { topic: SCAN_CALENDAR_STORY_TOPICS.releases },
}

// an inspection Topic that starts on each push, with no week, day or time
export const InspectionOnPush: Story = {
	args: { topic: { ...SCAN_CALENDAR_STORY_TOPICS.inspection, scheduledFrequency: "push", slotFrequency: null } },
	play: async () => {
		await expect(await screen.findByRole("combobox")).toHaveTextContent("On push")
	},
}

// a paused schedule, whose switch saves at once, under the muted selects
export const Paused: Story = {
	args: { topic: { ...SCAN_CALENDAR_STORY_TOPICS.owned, isSchedulePaused: true } },
	play: async () => {
		await expect(await screen.findByRole("switch", { name: "Paused" })).toBeChecked()
	},
}
