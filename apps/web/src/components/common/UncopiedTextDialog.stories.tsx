import type { Meta, StoryObj } from "@storybook/tanstack-react"
import { expect, userEvent, waitFor, within } from "storybook/test"
import { saveUncopiedText } from "@/stores/uncopiedTextStore"
import { toOwnFrameDocs } from "../../../.storybook/parameters"
import { UncopiedTextDialog } from "./UncopiedTextDialog"

// the dialog for a copy that the browser refused. every story's frame mounts the dialog, so a story only saves a text
const meta = {
	title: "Common/UncopiedTextDialog",
	component: UncopiedTextDialog,
	parameters: { docs: toOwnFrameDocs(480) },
	render: () => <></>,
} satisfies Meta<typeof UncopiedTextDialog>
export default meta
type Story = StoryObj<typeof meta>

// the link is selected when the dialog opens
export const UncopiedLink: Story = {
	beforeEach: () => saveUncopiedText("https://carlnotes.com/invite/a4f0c2d9"),
	play: async ({ canvasElement }) => {
		const documentBody = within(canvasElement.ownerDocument.body)
		const textToCopyField = await documentBody.findByRole<HTMLTextAreaElement>("textbox", { name: "Text to copy" })
		await waitFor(() => expect(textToCopyField).toBeVisible())
		await expect(textToCopyField.selectionEnd - textToCopyField.selectionStart).toBe(textToCopyField.value.length)
	},
}

// a long prompt scrolls in its field
export const LongText: Story = {
	beforeEach: () =>
		saveUncopiedText(
			Array.from({ length: 40 }, (_, i) => `## Issue ${i + 1}\n\nRead the prices of a cart in one query.`).join("\n\n"),
		),
	play: async ({ canvasElement }) => {
		const documentBody = within(canvasElement.ownerDocument.body)
		const textToCopyField = await documentBody.findByRole<HTMLTextAreaElement>("textbox", { name: "Text to copy" })
		await waitFor(() => expect(textToCopyField).toBeVisible())
		await expect(textToCopyField.scrollHeight).toBeGreaterThan(textToCopyField.clientHeight)
	},
}

// nothing shows after the dialog is closed
export const ClosedDialog: Story = {
	beforeEach: () => saveUncopiedText("https://carlnotes.com/invite/a4f0c2d9"),
	play: async ({ canvasElement }) => {
		const documentBody = within(canvasElement.ownerDocument.body)
		await userEvent.click(await documentBody.findByRole("button", { name: "Close" }))
		await waitFor(() => expect(documentBody.queryByRole("dialog")).toBeNull())
	},
}
