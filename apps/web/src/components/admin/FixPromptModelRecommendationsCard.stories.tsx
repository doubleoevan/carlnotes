// the admin console's Fix Prompt model recommendations: two lines, none, a save, a delete, a refused save, and a line
// kept back before it is sent
import {
	sendDeleteFixPromptModelRecommendation,
	sendFixPromptModelRecommendation,
} from "@carlnotes/client/billingClient"
import type { FixPromptModelRecommendationRow } from "@carlnotes/contracts/fixPrompts"
import type { Meta, StoryObj } from "@storybook/tanstack-react"
import { expect, fn, mocked, waitFor, within } from "storybook/test"
import { FIXTURE_DATE, STORY_PEOPLE } from "../../../.storybook/fixtures"
import { findLoadedDialog } from "../../../.storybook/play"
import { FixPromptModelRecommendationsCard } from "./FixPromptModelRecommendationsCard"

// the recommended line for large fixes saved by a person, and the line for small fixes saved by an account since closed
const MODEL_RECOMMENDATION_FIXTURES: FixPromptModelRecommendationRow[] = [
	{
		id: "model-recommendation-claude-code",
		inspectionKind: "performance",
		caseName: "default",
		fixEffort: "large",
		position: 0,
		codingAgent: "Claude Code",
		modelName: "Fable 5.2",
		modelEffortName: "high",
		note: null,
		updatedAt: FIXTURE_DATE.toISOString(),
		updatedByUsername: STORY_PEOPLE[0].username,
	},
	{
		id: "model-recommendation-codex",
		inspectionKind: "performance",
		caseName: "default",
		fixEffort: "small",
		position: 0,
		codingAgent: "Codex",
		modelName: "GPT-6 Luna",
		modelEffortName: "low",
		note: "For a repository already set up for Codex",
		updatedAt: new Date(FIXTURE_DATE.getTime() - 86_400_000).toISOString(),
		updatedByUsername: null,
	},
]

const meta = {
	title: "Admin/FixPromptModelRecommendationsCard",
	component: FixPromptModelRecommendationsCard,
	args: { rows: MODEL_RECOMMENDATION_FIXTURES, onSaved: fn() },
	argTypes: { rows: { control: false }, onSaved: { control: false } },
	parameters: { session: "admin" },
	// a save and a delete succeed unless a story says otherwise
	beforeEach: () => {
		mocked(sendFixPromptModelRecommendation).mockResolvedValue(null)
		mocked(sendDeleteFixPromptModelRecommendation).mockResolvedValue(undefined)
	},
} satisfies Meta<typeof FixPromptModelRecommendationsCard>

export default meta
type Story = StoryObj<typeof meta>

// a line for large fixes and a line for small fixes, one saved by a closed account
export const Default: Story = {
	play: async ({ canvas }) => {
		const table = within(canvas.getByRole("table", { name: "Inspection Recommendations" }))
		await expect(table.getAllByRole("row")).toHaveLength(3)
		await expect(table.getByText("GPT-6 Luna")).toBeVisible()
		await expect(table.getByText("Fix size")).toBeVisible()
		await expect(table.getByText("Reasoning effort")).toBeVisible()
		await expect(table.queryByRole("textbox")).not.toBeInTheDocument()
	},
}

// no line yet, so only the add form
export const Empty: Story = { args: { rows: [] } }

// a changed model saves the stored row, toasts, and reloads the rows
export const Saved: Story = {
	play: async ({ canvas, canvasElement, userEvent, args }) => {
		// a new model name on the recommended line
		await userEvent.click(canvas.getByRole("button", { name: "Edit Fable 5.2 for large fixes" }))
		const dialog = within(await findLoadedDialog())
		const modelInput = dialog.getByLabelText("Model")
		await userEvent.clear(modelInput)
		await userEvent.type(modelInput, "Fable 5.3")
		await userEvent.click(dialog.getByRole("button", { name: "Save" }))

		// the save sends the row's id and the new name, then toasts and reloads
		await waitFor(() =>
			expect(mocked(sendFixPromptModelRecommendation)).toHaveBeenCalledWith({
				id: "model-recommendation-claude-code",
				payload: expect.objectContaining({ fixEffort: "large", position: 0, modelName: "Fable 5.3", note: null }),
			}),
		)
		await waitFor(() => expect(canvasElement.ownerDocument.body.textContent).toContain("Claude Code line saved."))
		expect(args.onSaved).toHaveBeenCalled()
	},
}

// a delete asks in a dialog, then deletes the row, toasts, and reloads the rows
export const Deleted: Story = {
	play: async ({ canvas, canvasElement, userEvent, args }) => {
		// the dialog names the line, its fix effort, and its position
		await userEvent.click(canvas.getByRole("button", { name: "Delete Fable 5.2 for large fixes" }))
		const dialog = within(await findLoadedDialog())
		await expect(dialog.getByText("Delete the Claude Code line for large fixes at position 0?")).toBeInTheDocument()
		await userEvent.click(dialog.getByRole("button", { name: "Delete line" }))

		// the delete sends the row's id, then toasts and reloads
		await waitFor(() =>
			expect(mocked(sendDeleteFixPromptModelRecommendation)).toHaveBeenCalledWith("model-recommendation-claude-code"),
		)
		await waitFor(() => expect(canvasElement.ownerDocument.body.textContent).toContain("Claude Code line deleted."))
		expect(args.onSaved).toHaveBeenCalled()
	},
}

// a save the api refuses shows its reason and reloads nothing
export const Refused: Story = {
	beforeEach: () => {
		mocked(sendFixPromptModelRecommendation).mockResolvedValue(
			"another line holds that kind, case, fix size, and position",
		)
	},
	play: async ({ canvas, canvasElement, userEvent, args }) => {
		await userEvent.click(canvas.getByRole("button", { name: "Edit GPT-6 Luna for small fixes" }))
		const dialog = within(await findLoadedDialog())
		await userEvent.click(dialog.getByRole("button", { name: "Save" }))
		const documentBody = canvasElement.ownerDocument.body
		await waitFor(() =>
			expect(documentBody.textContent).toContain(
				"Codex line didn't save: another line holds that kind, case, fix size, and position.",
			),
		)
		expect(args.onSaved).not.toHaveBeenCalled()
	},
}

// an added line with no coding agent, model, or effort is kept back
export const KeptBack: Story = {
	args: { rows: [] },
	play: async ({ canvas, canvasElement, userEvent }) => {
		await userEvent.click(canvas.getByRole("button", { name: "Add" }))
		const dialog = within(await findLoadedDialog())
		await userEvent.click(dialog.getByRole("button", { name: "Add" }))
		const documentBody = canvasElement.ownerDocument.body
		await waitFor(() =>
			expect(documentBody.textContent).toContain(
				"A line needs a whole number position of 0 or more, and a coding agent, model, and reasoning effort.",
			),
		)
		expect(mocked(sendFixPromptModelRecommendation)).not.toHaveBeenCalled()
	},
}
