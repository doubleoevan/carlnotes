import { toInspectionScoreBadge, toInspectionScoreTrend } from "@carlnotes/core/lib/inspectionReportCard"
import type { Meta, StoryObj } from "@storybook/tanstack-react"
import { expect, within } from "storybook/test"
import { InspectionReportCardRow } from "./InspectionReportCardRow"

// one row of a report card: the overall row with its trend, a subject's row, and a subject without a score
const meta = {
	title: "Inspection/InspectionReportCardRow",
	component: InspectionReportCardRow,
	args: {
		...toInspectionScoreBadge(88.42),
		name: "Overall",
		trend: toInspectionScoreTrend(10.3),
		line: "7 open · 4 fixed · 2 dismissed",
		isOverall: true,
	},
} satisfies Meta<typeof InspectionReportCardRow>
export default meta
type Story = StoryObj<typeof meta>

export const OverallRow: Story = {
	play: async ({ canvasElement }) => {
		const reportCardRow = within(canvasElement)
		await expect(reportCardRow.getByText("88.42%")).toBeVisible()
		await expect(reportCardRow.getByText("Up 10.3%")).toBeVisible()
	},
}

export const SubjectRow: Story = {
	args: {
		...toInspectionScoreBadge(71.36),
		name: "Database queries",
		trend: null,
		line: "1 critical · 1 high · 2 medium",
		isOverall: false,
	},
}

// a row without a score has no badge
export const RowWithoutScore: Story = {
	args: { score: undefined, name: "AI calls", trend: null, line: "Not inspected", isOverall: false },
	play: async ({ canvasElement }) => {
		await expect(within(canvasElement).queryByText("%", { exact: false })).toBeNull()
	},
}
