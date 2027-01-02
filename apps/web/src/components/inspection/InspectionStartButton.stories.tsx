import { INSPECTION_START_STORY_REQUESTS } from "@carlnotes/core/lib/inspectionStartStories"
import {
	INSPECTION_STORY_REPOSITORY,
	INSPECTION_STORY_RUNNING_REPOSITORY,
} from "@carlnotes/core/lib/inspectionTopicPageStories"
import type { Meta, StoryObj } from "@storybook/tanstack-react"
import { expect, fn, screen, userEvent, waitFor, within } from "storybook/test"
import { findLoadedDialog, findVisibleByRole, findVisibleByText, showMouseFocus } from "../../../.storybook/play"
import { InspectionStartButton } from "./InspectionStartButton"

// the Inspect button, its running label, and its window: the estimates with the AI model dropdown, the prices of
// another model, a Security inspection with its one model, a teammate on the owner's own key, an inspection over the
// person's Budget, and a plan without inspections. the requests take a moment to estimate and reach no api
const meta = {
	title: "Inspection/InspectionStartButton",
	component: InspectionStartButton,
	args: {
		topic: {
			id: "story-topic",
			canStartInspection: true,
			inspectionKind: "performance",
			inspectionRepository: INSPECTION_STORY_REPOSITORY,
		},
		requests: INSPECTION_START_STORY_REQUESTS.platform,
		onReloadTopicPage: fn(),
	},
} satisfies Meta<typeof InspectionStartButton>
export default meta
type Story = StoryObj<typeof meta>

// opens the window with a press on Inspect, and returns it once its estimate ends
async function openInspectWindow(canvasElement: HTMLElement): Promise<HTMLElement> {
	await userEvent.click(within(canvasElement).getByRole("button", { name: "Inspect" }))
	const inspectWindow = await findLoadedDialog()
	await waitFor(() => expect(within(inspectWindow).queryByText("Estimating inspection costs…")).toBeNull(), {
		timeout: 5000,
	})
	return inspectWindow
}

export const Ready: Story = {}
export const Running: Story = {
	args: {
		topic: { id: "story-topic", canStartInspection: true, inspectionRepository: INSPECTION_STORY_RUNNING_REPOSITORY },
	},
}
export const RunningForReader: Story = {
	args: {
		topic: { id: "story-topic", canStartInspection: false, inspectionRepository: INSPECTION_STORY_RUNNING_REPOSITORY },
	},
}

// the window of a person who pays from their own Budget, with the saved AI model in the dropdown at the left
export const Estimates: Story = {
	play: async ({ canvasElement }) => {
		const inspectWindow = within(await openInspectWindow(canvasElement))
		await expect(inspectWindow.getByRole("combobox", { name: "AI model" })).toHaveTextContent("Claude Opus 5.6")
		await expect(inspectWindow.getByRole("radio", { name: /Incremental inspection/ })).toBeChecked()
		await expect(inspectWindow.getByRole("radio", { name: /Full inspection/ })).toBeEnabled()
		await expect(inspectWindow.getByText("Your coffee fund pays for this inspection.")).toBeVisible()
		await expect(inspectWindow.getByRole("button", { name: "Inspect" })).toBeEnabled()
		await showMouseFocus()
	},
}

// another AI model shows the shimmer again and then its own prices, and the full inspection stays chosen
export const AnotherModel: Story = {
	play: async ({ canvasElement }) => {
		// choose the full inspection, then another AI model
		const inspectWindow = within(await openInspectWindow(canvasElement))
		await userEvent.click(inspectWindow.getByRole("radio", { name: /Full inspection/ }))
		const pricesBefore = inspectWindow.getAllByText(/^Estimate: /).map((price) => price.textContent)
		const modelSelect = inspectWindow.getByRole("combobox", { name: "AI model" })
		await userEvent.click(modelSelect)
		await userEvent.click(await findVisibleByRole("option", { name: "GPT-6.2 Sol" }))

		// no earlier price can be confirmed while the new ones load
		await findVisibleByText("Estimating inspection costs…")
		await expect(inspectWindow.getAllByText("Estimate: …")).toHaveLength(2)
		await expect(await inspectWindow.findByRole("button", { name: "Inspect" })).toBeDisabled()

		// the new prices, with the full inspection still chosen
		await waitFor(() => expect(inspectWindow.getByRole("button", { name: "Inspect" })).toBeEnabled(), { timeout: 5000 })
		await expect(modelSelect).toHaveTextContent("GPT-6.2 Sol")
		await expect(inspectWindow.getByRole("radio", { name: /Full inspection/ })).toBeChecked()
		const pricesAfter = inspectWindow.getAllByText(/^Estimate: /).map((price) => price.textContent)
		await expect(pricesAfter).not.toEqual(pricesBefore)
	},
}

// a Security inspection offers its one AI model
export const Security: Story = {
	args: {
		topic: {
			id: "story-topic",
			canStartInspection: true,
			inspectionKind: "security",
			inspectionRepository: INSPECTION_STORY_REPOSITORY,
		},
		requests: INSPECTION_START_STORY_REQUESTS.security,
	},
	play: async ({ canvasElement }) => {
		const inspectWindow = within(await openInspectWindow(canvasElement))
		await userEvent.click(inspectWindow.getByRole("combobox", { name: "AI model" }))
		await findVisibleByRole("option", { name: "Claude Opus 5.6" })
		await expect(screen.getAllByRole("option")).toHaveLength(1)
	},
}

// a teammate on a Topic whose owner uses an own key chooses no AI model and no full inspection
export const OwnerKeyTeammate: Story = {
	args: { requests: INSPECTION_START_STORY_REQUESTS.ownerKeyTeammate },
	play: async ({ canvasElement }) => {
		const inspectWindow = within(await openInspectWindow(canvasElement))
		await expect(inspectWindow.queryByRole("combobox", { name: "AI model" })).toBeNull()
		await expect(inspectWindow.getByRole("radio", { name: /Full inspection/ })).toBeDisabled()
		await expect(inspectWindow.getByText(/^The owner’s model key covers the inspection/)).toBeVisible()
		await showMouseFocus()
	},
}

// an inspection that costs more than the person's Budget has left
export const OverBudget: Story = {
	args: { requests: INSPECTION_START_STORY_REQUESTS.overBudget },
	play: async ({ canvasElement }) => {
		const inspectWindow = within(await openInspectWindow(canvasElement))
		await expect(inspectWindow.getByText(/over your remaining Budget\.$/)).toBeVisible()
		await showMouseFocus()
	},
}

// a person whose plan has no inspections reads why, and can start none
export const PlanWithoutInspections: Story = {
	args: { requests: INSPECTION_START_STORY_REQUESTS.planWithoutInspections },
	play: async ({ canvasElement }) => {
		const inspectWindow = within(await openInspectWindow(canvasElement))
		await expect(inspectWindow.getByText("Upgrade to Enterprise to start an inspection.")).toBeVisible()
		await expect(inspectWindow.queryByRole("radio")).toBeNull()
		await expect(inspectWindow.getByRole("button", { name: "Inspect" })).toBeDisabled()
		await showMouseFocus()
	},
}
