import {
	CODE_QUALITY_STORY_REPORT_CARD,
	INSPECTION_REPORT_CARD_STORY_READS,
	INSPECTION_REPORT_CARD_STORY_TOPIC,
} from "@carlnotes/core/lib/inspectionReportCardStories"
import type { Meta, StoryObj } from "@storybook/tanstack-react"
import { expect, fn, userEvent, within } from "storybook/test"
import { findVisibleByRole } from "../../../.storybook/play"
import { InspectionReportButton, InspectionReportCardDialog } from "./InspectionReportCard"

// the report card dialog as a member reads it with Fix all and as a visitor reads it without, and the Inspection report
// button that opens it. no story reads the api
const meta = {
	title: "Inspection/InspectionReportCard",
	component: InspectionReportCardDialog,
	args: {
		topic: INSPECTION_REPORT_CARD_STORY_TOPIC,
		...INSPECTION_REPORT_CARD_STORY_READS.member,
		onOpenSubject: fn(),
		onClose: fn(),
	},
} satisfies Meta<typeof InspectionReportCardDialog>
export default meta
type Story = StoryObj<typeof meta>

// a member's report card: each score as a percent, Fix all on the overall row and on each subject row with open
// issues, and a link that shows each of those subjects' issues and closes the dialog
export const Member: Story = {
	play: async ({ args }) => {
		const dialog = within(await findVisibleByRole("dialog", { name: "Performance inspection report" }))
		await expect(dialog.getByText("88.42%")).toBeVisible()
		await expect(dialog.getByText("Up 10.3%")).toBeVisible()
		await expect(dialog.getByText("7 open · 4 fixed · 2 dismissed", { exact: false })).toBeVisible()
		await expect(dialog.getAllByRole("button", { name: "Fix all" })).toHaveLength(1)
		await expect(dialog.getAllByRole("button", { name: "Fix" })).toHaveLength(2)
		await userEvent.click(dialog.getByRole("button", { name: "Open the database queries issues" }))
		await expect(args.onOpenSubject).toHaveBeenCalledWith("databaseQueries")
		await expect(args.onClose).toHaveBeenCalled()
	},
}

// a visitor's report card: the same rows with no Fix all
export const Visitor: Story = {
	args: INSPECTION_REPORT_CARD_STORY_READS.visitor,
	play: async () => {
		const dialog = within(await findVisibleByRole("dialog", { name: "Performance inspection report" }))
		await expect(dialog.getByText("1 critical · 1 high · 2 medium")).toBeVisible()
		await expect(dialog.queryByRole("button", { name: /^Fix/ })).toBeNull()
	},
}

// the Inspection report button in the highlight color, as the issues card's top right corner shows it, which opens the
// report card
export const OpenButton: Story = {
	render: (args) => <InspectionReportButton {...args} />,
	play: async ({ canvasElement }) => {
		await userEvent.click(within(canvasElement).getByRole("button", { name: "Report" }))
		await expect(await findVisibleByRole("dialog", { name: "Performance inspection report" })).toBeVisible()
	},
}

export const CodeQuality: Story = {
	args: {
		topic: {
			...INSPECTION_REPORT_CARD_STORY_TOPIC,
			name: "Bean Market Code Quality inspection",
			inspectionKind: "quality",
		},
		reportCard: CODE_QUALITY_STORY_REPORT_CARD,
	},
	play: async () => {
		await expect(await findVisibleByRole("dialog", { name: "Code Quality inspection report" })).toBeVisible()
	},
}

export const Partial: Story = {
	args: INSPECTION_REPORT_CARD_STORY_READS.partial,
	play: async () => {
		// Show the partial grade without comparing different areas.
		const dialog = within(await findVisibleByRole("dialog", { name: "Performance inspection report" }))
		await expect(dialog.getByText("Partial: 5 of 6 areas")).toBeVisible()
		await expect(dialog.getByText("Worker reliability: 86 of 161 files")).toBeVisible()
		await expect(dialog.getByText("src/orders/repository.ts")).toBeVisible()
		await expect(dialog.getByText("Static checks did not finish")).toBeVisible()
		await expect(dialog.getByText("88.42%")).toBeVisible()
		await expect(dialog.getByText("AI guardrails")).toBeVisible()
		await expect(dialog.queryByText("Worker reliability")).toBeNull()
		await expect(dialog.getByText("Not inspected")).toBeVisible()
		await expect(dialog.queryByText("Not inspected · Partial read")).toBeNull()
		await expect(dialog.getAllByRole("button", { name: "Fix" })).toHaveLength(2)
	},
}

// a finished read that missed follow-up checks: each of them by name, and no partial label
export const MissedChecks: Story = {
	args: INSPECTION_REPORT_CARD_STORY_READS.missedChecks,
	play: async () => {
		const dialogElement = await findVisibleByRole("dialog", { name: "Performance inspection report" })
		const dialog = within(dialogElement)
		await expect(dialog.getByText("Some checks are still due.")).toBeVisible()
		await expect(dialog.getByText("Earlier issues awaiting verification")).toBeVisible()
		await expect(dialog.getByText("Some issues weren't double-checked")).toBeVisible()
		await expect(dialog.getByText("Fix guidance incomplete")).toBeVisible()
		await expect(dialog.getByText("Overall")).toBeVisible()
		await expect(dialog.queryByText(/partial/i)).toBeNull()
		// Leave no blank line under the name of a check.
		await expect(dialogElement.querySelector("p:empty")).toBeNull()
	},
}

export const Ungraded: Story = {
	args: INSPECTION_REPORT_CARD_STORY_READS.ungraded,
	play: async () => {
		const dialog = within(await findVisibleByRole("dialog", { name: "Performance inspection report" }))
		await expect(dialog.getByText("0 of 7 areas finished")).toBeVisible()
		await expect(dialog.getByText("Areas Carl didn't finish")).toBeVisible()
		await expect(dialog.getByText("Database queries: 56 of 532 files")).toBeVisible()
		await expect(dialog.getByText("Hot-path I/O: 51 of 1,124 files")).toBeVisible()
		await expect(dialog.queryByText(/\d%/)).toBeNull()
		await expect(dialog.getByRole("button", { name: "Fix all" })).toBeVisible()
	},
}
