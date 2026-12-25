import {
	fetchAdminInspectionCalls,
	fetchAdminInspectionContext,
	fetchAdminInspections,
} from "@carlnotes/client/billingClient"
// the admin console's Inspections section table: weeks with both shares, a week with Fix Prompts and no new finding,
// and a week with nothing
import type { AdminInspectionWeekRow } from "@carlnotes/contracts/admin"
import type { InspectionModelAttempt } from "@carlnotes/contracts/inspectionModelCalls"
import type { Meta, StoryObj } from "@storybook/tanstack-react"
import { expect, mocked, screen, userEvent, waitFor, within } from "storybook/test"
import { InspectionWeeksTable } from "./InspectionWeeksTable"

// the current week, the week before with both shares, and an empty week
const INSPECTION_WEEK_FIXTURES: AdminInspectionWeekRow[] = [
	{
		weekStart: "2026-11-30",
		inspectionKind: "performance",
		inspectionCount: 2,
		costCents: 2700,
		measurements: [
			{ name: "filesParsed", mean: 5, samples: 2 },
			{ name: "peakResidentBytes", mean: 67108864, samples: 1 },
		],
		falsePositiveShare: null,
		confirmedFixedShare: 1,
	},
	{
		weekStart: "2026-11-23",
		inspectionKind: "performance",
		inspectionCount: 1,
		costCents: 2400,
		measurements: [
			{ name: "parseWallMs", mean: 92, samples: 1 },
			{ name: "filesParsed", mean: 0, samples: 1 },
			{ name: "peakResidentBytes", mean: 67108864, samples: 1 },
		],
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
	beforeEach() {
		// keep the repository and model calls local to the selected inspection
		mocked(fetchAdminInspectionContext).mockImplementation(async (inspectionId) =>
			inspectionId === "inspection-0"
				? {
						githubOwner: "example",
						githubName: "coffee-shop",
						modulePaths: null,
						commitSha: "de78ff4a15ed56f9c0039f92a6ac3d288a800144",
						commitSubject: "Load customer orders",
					}
				: null,
		)
		mocked(fetchAdminInspectionCalls).mockResolvedValue({ calls: [], hasMore: false })

		// include a deleted topic in the first week
		mocked(fetchAdminInspections).mockImplementation(async (inspectionWeek) => ({
			inspections: Array.from({ length: inspectionWeek.inspectionCount }, (_, i) => ({
				id: `inspection-${i}`,
				topicName: i === 0 ? "Coffee" : null,
				startedAt: `${inspectionWeek.weekStart}T08:15:00Z`,
				trigger: "manual" as const,
				readMode: "full" as const,
				status: i === 0 ? ("succeeded" as const) : ("failed" as const),
				costCents: i === 0 ? inspectionWeek.costCents : 0,
			})),
			nextCursor: null,
		}))
	},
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

// open the week by keyboard and leave the measurements visible
export const Partial: Story = {
	play: async ({ canvas }) => {
		const inspectionCountButton = canvas.getByRole("button", { name: /inspections for the week of 2026-11-30/ })
		inspectionCountButton.focus()
		await userEvent.keyboard("{Enter}")
		await expect(await canvas.findByText("67,108,864")).toBeVisible()
		await expect(inspectionCountButton).toHaveAttribute("aria-expanded", "true")
	},
}
export const Complete: Story = {
	play: async ({ canvas }) => {
		await userEvent.click(canvas.getByRole("button", { name: /inspections for the week of 2026-11-23/ }))
		await expect(await canvas.findByText("Parse wall")).toBeVisible()
		await expect(canvas.getByText("bytes")).toBeVisible()
	},
}
export const Empty: Story = {
	args: { inspectionWeeks: INSPECTION_WEEK_FIXTURES.slice(-1) },
	play: async ({ canvas }) => {
		await expect(canvas.getByRole("button", { name: /inspections for the week of 2026-11-16/ })).toBeDisabled()
	},
}

// open the inspection without fetching protected details on focus
export const InspectionDetails: Story = {
	play: async ({ canvas }) => {
		// open the week and select the named inspection
		const weekButton = canvas.getByRole("button", { name: /inspections for the week of 2026-11-30/ })
		await userEvent.click(weekButton)
		const inspectionButton = await canvas.findByRole("button", { name: /Coffee, .*inspection details/ })
		inspectionButton.focus()
		await expect(fetchAdminInspectionContext).not.toHaveBeenCalled()
		await expect(fetchAdminInspectionCalls).not.toHaveBeenCalled()

		// keep the repository and empty call history inside the dialog
		await userEvent.keyboard("{Enter}")
		const inspectionDialog = within(await screen.findByRole("dialog", { name: "Coffee" }))
		await expect(await inspectionDialog.findByRole("link", { name: "example/coffee-shop" })).toHaveAttribute(
			"href",
			"https://github.com/example/coffee-shop",
		)
		await waitFor(() => expect(inspectionDialog.getByText("None recorded")).toBeVisible())
		await expect(
			inspectionDialog.getAllByRole("term").map((repositoryFieldLabel) => repositoryFieldLabel.textContent),
		).toEqual(["Repository:", "Modules:", "Commit:"])
		await expect(inspectionDialog.getByRole("heading", { name: "Model Calls:" })).toBeVisible()
		await expect(inspectionDialog.queryByRole("list")).toBeNull()

		// return to the same run without collapsing the week
		await userEvent.keyboard("{Escape}")
		await waitFor(() => expect(inspectionButton).toHaveFocus())
		await expect(weekButton).toHaveAttribute("aria-expanded", "true")
		await expect(screen.queryByRole("dialog")).toBeNull()

		// leave the modal open for visual review
		await userEvent.click(inspectionButton)
		await waitFor(() => expect(screen.getByRole("dialog", { name: "Coffee" })).toBeVisible())
	},
}

// exercise paging in a long call history without changing the selected week
export const ModelCalls: Story = {
	play: async ({ canvas }) => {
		// make the last call the only entry on the second page
		mocked(fetchAdminInspectionCalls).mockImplementation(async (_inspectionWeek, inspectionId, modelCallOffset) => ({
			calls: Array.from({ length: modelCallOffset === 0 ? 50 : 1 }, (_, callIndex) =>
				toInspectionModelCall(inspectionId, modelCallOffset + callIndex + 1),
			),
			hasMore: modelCallOffset === 0,
		}))
		await userEvent.click(canvas.getByRole("button", { name: /inspections for the week of 2026-11-23/ }))
		await userEvent.click(await canvas.findByRole("button", { name: /Coffee, .*inspection details/ }))

		// verify the last page and return to the first call
		const inspectionDialog = within(await screen.findByRole("dialog", { name: "Coffee" }))
		const modelCallList = await inspectionDialog.findByRole("list", { name: "Model calls" })
		await expect(within(modelCallList).getAllByRole("listitem")).toHaveLength(50)
		await userEvent.click(inspectionDialog.getByRole("button", { name: "Next" }))
		await waitFor(() => expect(inspectionDialog.getByText("Finder 51")).toBeVisible())
		await expect(inspectionDialog.getAllByRole("listitem")).toHaveLength(1)
		await userEvent.click(inspectionDialog.getByRole("button", { name: "Previous" }))
		const firstCallTrigger = await inspectionDialog.findByText("Finder 1")
		await userEvent.click(firstCallTrigger)

		// check the labeled attempt and distinguish zero tokens from missing usage
		const firstCallItem = firstCallTrigger.closest("li")
		if (!firstCallItem) {
			throw new Error("Expected a model call list item")
		}
		const firstCallDetails = within(firstCallItem)
		await waitFor(() => expect(firstCallDetails.getByText("Attempt")).toBeVisible())
		await expect(firstCallDetails.getByText("$0.0021")).toBeVisible()
		await expect(firstCallDetails.getByText("500 ms")).toBeVisible()
		await expect(firstCallDetails.getByText("Cache reads").nextElementSibling).toHaveTextContent("0")
		await expect(firstCallDetails.getByText("Requested cache").nextElementSibling).toHaveTextContent("—")

		// keep both result sizes beside their tools
		await expect(firstCallDetails.getByText("listFolder")).toBeVisible()
		await expect(firstCallDetails.getByText("(1,678 bytes)")).toBeVisible()
		await expect(firstCallDetails.getByText("readFile")).toBeVisible()
		await expect(firstCallDetails.getByText("(3,125 bytes)")).toBeVisible()
	},
}

function toInspectionModelCall(inspectionId: string, callStep: number): InspectionModelAttempt {
	return {
		id: `call-${callStep}`,
		inspectionId,
		role: callStep === 2 ? "architecture" : "finder",
		step: callStep,
		subject: null,
		logicalCallId: `request-${callStep}`,
		attempt: 1,
		payer: "platform",
		alias: "finder",
		modelId: "claude-sonnet-4-6",
		modelSource: "provider",
		effort: "high",
		startedAt: Date.parse("2026-11-23T08:15:00Z") + callStep * 1000,
		durationMs: 500,
		status: "succeeded",
		receipt: null,
		requestedLifetime: null,
		effectiveLifetime: null,
		tokens: { input: 200, output: 100, cacheRead: 0, cacheWrite: 0, fiveMinuteWrites: 0, hourWrites: 0 },
		rates: {
			inputCostPerToken: 0.000003,
			cacheReadInputTokenCost: 0.0000003,
			cacheCreationInputTokenCost: 0.00000375,
			outputCostPerToken: 0.000015,
		},
		costDollars: 0.0021,
		tools:
			callStep === 1
				? [
						{ name: "listFolder", resultBytes: 1678 },
						{ name: "readFile", resultBytes: 3125 },
					]
				: [],
	}
}
