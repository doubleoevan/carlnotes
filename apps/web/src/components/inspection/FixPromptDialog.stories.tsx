import {
	FIX_PROMPT_STORY_REQUESTS,
	FIX_PROMPT_STORY_STATES,
	FIX_PROMPT_STORY_SUBJECT,
	FIX_PROMPT_STORY_TABS,
} from "@carlnotes/core/lib/fixPromptDialogStories"
import type { Meta, StoryObj } from "@storybook/tanstack-react"
import { expect, fn, spyOn, userEvent, waitFor, within } from "storybook/test"
import { toOwnFrameDocs } from "../../../.storybook/parameters"
import { FixPromptDialog } from "./FixPromptDialog"

// the dialog in each state: the read under way, a read that failed, the Fix Prompt with and without model lines, and a
// second tab. its read returns at once, reaches no api, and is a spy
const meta = {
	title: "Inspection/FixPromptDialog",
	component: FixPromptDialog,
	args: {
		...FIX_PROMPT_STORY_SUBJECT,
		requests: { readFixPrompt: fn(FIX_PROMPT_STORY_REQUESTS.readFixPrompt) },
		onClose: fn(),
	},
} satisfies Meta<typeof FixPromptDialog>
export default meta
type Story = StoryObj<typeof meta>

// the dialog opened in each state, and with a second tab
export const Loading: Story = { args: { initialState: FIX_PROMPT_STORY_STATES.loading } }
export const Unreadable: Story = { args: { initialState: FIX_PROMPT_STORY_STATES.unreadable } }
export const SecondTab: Story = { args: { initialState: FIX_PROMPT_STORY_STATES.ready, tabs: FIX_PROMPT_STORY_TABS } }

// the dialog reads the Fix Prompt as it opens and shows it at once, with its commit line and nothing to press first
export const OpensOnFixPrompt: Story = {
	play: async ({ canvasElement, args }) => {
		const dialog = await toOpenDialog(canvasElement)
		await expect(await dialog.findByRole("button", { name: "Copy" })).toBeVisible()
		await expect(args.requests?.readFixPrompt).toHaveBeenCalledTimes(1)
		await expect(dialog.getByText("based on abc1234, the commit where this issue was last seen")).toBeVisible()
		await expect(dialog.queryByRole("button", { name: "Generate" })).toBeNull()
	},
}

// closing the dialog sends nothing more
export const Closed: Story = {
	args: { initialState: FIX_PROMPT_STORY_STATES.ready },
	play: async ({ canvasElement, args }) => {
		const dialog = await toOpenDialog(canvasElement)
		await userEvent.click(dialog.getByRole("button", { name: "Close" }))
		await expect(args.onClose).toHaveBeenCalledTimes(1)
		await expect(args.requests?.readFixPrompt).not.toHaveBeenCalled()
	},
}

// the Fix Prompt: the model table with each note after its model, and Copy puts the chosen format's text alone on the
// clipboard
export const Ready: Story = {
	args: { initialState: FIX_PROMPT_STORY_STATES.ready },
	// the clipboard stub reaches the whole docs page, so the docs page gives this story its own frame
	parameters: { docs: toOwnFrameDocs(720) },
	beforeEach: () => {
		// stub the copy. a non-secure http origin has no clipboard api, so there the copy goes through the document
		const copySpy = navigator.clipboard
			? spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined)
			: spyOn(document, "execCommand").mockReturnValue(true)
		return () => copySpy.mockRestore()
	},
	play: async ({ canvasElement }) => {
		// the model table under its heading, a row per model line with the note after its model
		const dialog = await toOpenDialog(canvasElement)
		await expect(dialog.getByText("Recommended model and reasoning effort")).toBeVisible()
		await expect(dialog.getAllByRole("row")).toHaveLength(4)
		await expect(dialog.getByRole("cell", { name: "Opus 5.5 (without Fable access)" })).toBeVisible()

		// the GitHub issue format, chosen in the select at the top left, reads as rendered markdown, and Copy puts that
		// format's markdown alone on the clipboard
		await userEvent.click(dialog.getByRole("combobox", { name: "Format" }))
		await userEvent.click(await dialog.findByRole("option", { name: "GitHub issue" }))
		await expect(await dialog.findByRole("combobox", { name: "Format" })).toHaveTextContent("GitHub issue")
		const fixPromptText = within(dialog.getByLabelText("Fix prompt text"))
		await expect(fixPromptText.getByRole("heading", { name: "What goes wrong" })).toBeVisible()
		await userEvent.click(dialog.getByRole("button", { name: "Copy" }))
		if (navigator.clipboard) {
			await expect(navigator.clipboard.writeText).toHaveBeenCalledWith(expect.stringContaining("## What goes wrong"))
		}
		await expect(await dialog.findByRole("button", { name: "Copied" })).toBeVisible()
	},
}

// a Fix Prompt with no model lines shows no model table, and the Prompt tab alone draws no tab row
export const ReadyWithoutModelLines: Story = {
	args: { initialState: FIX_PROMPT_STORY_STATES.readyWithoutModelLines },
	play: async ({ canvasElement }) => {
		const dialog = await toOpenDialog(canvasElement)
		await expect(dialog.queryByRole("tablist")).toBeNull()
		await expect(dialog.queryByText("Recommended model and reasoning effort")).toBeNull()
	},
}

/**
 * Waits out the dialog's open animation and returns the page's queries, because the dialog renders outside the canvas.
 */
async function toOpenDialog(canvasElement: HTMLElement): Promise<ReturnType<typeof within>> {
	const page = within(canvasElement.ownerDocument.body)
	await waitFor(() => expect(page.getByRole("dialog")).toBeVisible())
	return page
}
