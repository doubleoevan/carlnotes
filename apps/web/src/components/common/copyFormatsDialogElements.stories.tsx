// the shared copy dialog over the web's elements: the Fix Prompt dialog's frame, the format tabs, the snippet, and Copy
import { CopyFormatsDialog } from "@carlnotes/core/components/CopyFormatsDialog"
import type { Meta, StoryObj } from "@storybook/tanstack-react"
import { expect, within } from "storybook/test"
import { COPY_FORMATS_DIALOG_ELEMENTS } from "./copyFormatsDialogElements"

// the two formats the preview copies
const PREVIEW_FORMATS = { HTML: "<p>A snippet</p>", Text: "A snippet" }

// the dialog with two formats, which shows the first
function CopyFormatsDialogElementsPreview() {
	return (
		<CopyFormatsDialog
			title="Copy a snippet"
			description="Pick a format and copy it."
			formatLabel="Format"
			formatNames={["HTML", "Text"] as const}
			formats={PREVIEW_FORMATS}
			elements={COPY_FORMATS_DIALOG_ELEMENTS}
			onClose={() => {}}
		/>
	)
}

const meta = {
	title: "Common/CopyFormatsDialogElements",
	component: CopyFormatsDialogElementsPreview,
} satisfies Meta<typeof CopyFormatsDialogElementsPreview>

export default meta
type Story = StoryObj<typeof meta>

// the frame, the format row, and the first format's snippet
export const Default: Story = {
	play: async ({ canvasElement }) => {
		const body = within(canvasElement.ownerDocument.body)
		await expect(await body.findByText("<p>A snippet</p>")).toBeInTheDocument()
	},
}
