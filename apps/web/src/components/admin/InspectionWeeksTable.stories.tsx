// the admin console's Inspections section table: weeks with both shares, a week with Fix Prompts and no new finding,
// and a week with nothing
import type { AdminInspectionWeekRow } from "@carlnotes/contracts/admin"
import type { Meta, StoryObj } from "@storybook/tanstack-react"
import { expect } from "storybook/test"
import { InspectionWeeksTable } from "./InspectionWeeksTable"

// the current week, the week before with both shares, and an empty week
const INSPECTION_WEEK_FIXTURES: AdminInspectionWeekRow[] = [
	{
		weekStart: "2026-11-30",
		inspectionKind: "performance",
		inspectionCount: 2,
		costCents: 2700,
		falsePositiveShare: null,
		confirmedFixedShare: 1,
	},
	{
		weekStart: "2026-11-23",
		inspectionKind: "performance",
		inspectionCount: 1,
		costCents: 2400,
		falsePositiveShare: 0.25,
		confirmedFixedShare: 1 / 3,
	},
	{
		weekStart: "2026-11-16",
		inspectionKind: "performance",
		inspectionCount: 0,
		costCents: 0,
		falsePositiveShare: null,
		confirmedFixedShare: null,
	},
]

const meta = {
	title: "Admin/InspectionWeeksTable",
	component: InspectionWeeksTable,
	args: { inspectionWeeks: INSPECTION_WEEK_FIXTURES },
	argTypes: { inspectionWeeks: { control: false } },
	parameters: { session: "admin" },
} satisfies Meta<typeof InspectionWeeksTable>

export default meta
type Story = StoryObj<typeof meta>

// the newest week first, each share as a percent, and a dash for a week with no finding to count
export const Default: Story = {
	play: async ({ canvas }) => {
		await expect(canvas.getByText("25%")).toBeInTheDocument()
		await expect(canvas.getByText("$24.00")).toBeInTheDocument()
		await expect(canvas.getAllByText("—").length).toBeGreaterThan(0)
	},
}
