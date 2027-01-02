import {
	FIX_PROMPT_EXPORT_STORY_REQUESTS,
	FIX_PROMPT_EXPORT_STORY_STATES,
	FIX_PROMPT_EXPORT_STORY_SUBJECT,
} from "@carlnotes/core/lib/fixPromptDialogStories"
import type { Meta, StoryObj } from "@storybook/tanstack-react"
import { expect, fn, mocked, spyOn, userEvent, waitFor, within } from "storybook/test"
import { COPIED_FEEDBACK_MS } from "@/components/common/CopyMarkdownButton"
import { toOwnFrameDocs } from "../../../.storybook/parameters"
import { PHONE_VIEWPORT_GLOBALS } from "../../../.storybook/viewports"
import { FixPromptExportDialog } from "./FixPromptDialog"

// the export dialog in each state: the read under way, a read that failed, two issues, and none. its read returns at
// once, reaches no api, and is a spy
const meta = {
	title: "Inspection/FixPromptExportDialog",
	component: FixPromptExportDialog,
	args: {
		...FIX_PROMPT_EXPORT_STORY_SUBJECT,
		requests: { readFixPromptExport: fn(FIX_PROMPT_EXPORT_STORY_REQUESTS.readFixPromptExport) },
		onClose: fn(),
	},
} satisfies Meta<typeof FixPromptExportDialog>
export default meta
type Story = StoryObj<typeof meta>

// the file names of the links the Ready story's download clicks
const downloadedFileNames: string[] = []

// the dialog opened in each state
export const Loading: Story = { args: { initialState: FIX_PROMPT_EXPORT_STORY_STATES.loading } }
export const Unreadable: Story = { args: { initialState: FIX_PROMPT_EXPORT_STORY_STATES.unreadable } }
export const Empty: Story = { args: { initialState: FIX_PROMPT_EXPORT_STORY_STATES.empty } }

// the dialog reads the export of the list's statuses as it opens and shows its count line and each issue's heading
export const OpensOnExport: Story = {
	play: async ({ canvasElement, args }) => {
		const dialog = await toOpenDialog(canvasElement)
		await expect(await dialog.findByText("2 issues")).toBeVisible()
		await expect(args.requests?.readFixPromptExport).toHaveBeenCalledWith({
			topicId: "topic-bean-market",
			statuses: ["open", "reopened"],
		})
		const exportText = within(dialog.getByLabelText("Export prompt text"))
		await expect(exportText.getByRole("heading", { name: "Issue 2: One price query per cart item" })).toBeVisible()
	},
}

// Copy puts the whole prompt on the clipboard, and Download saves it as the Topic's markdown file
export const Ready: Story = {
	args: { initialState: FIX_PROMPT_EXPORT_STORY_STATES.ready },
	// the clipboard and link stubs reach the whole docs page, so the docs page gives this story its own frame
	parameters: { docs: toOwnFrameDocs(720) },
	beforeEach: () => {
		// stub the copy, through the document on a non-secure http origin, and the download's link
		const copySpy = navigator.clipboard
			? spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined)
			: spyOn(document, "execCommand").mockReturnValue(true)
		downloadedFileNames.length = 0
		const linkClickSpy = spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
			this: HTMLAnchorElement,
		) {
			downloadedFileNames.push(this.download)
		})
		return () => {
			copySpy.mockRestore()
			linkClickSpy.mockRestore()
		}
	},
	play: async ({ canvasElement }) => {
		// the copy, then the download's link with the Topic's file name
		const dialog = await toOpenDialog(canvasElement)
		await userEvent.click(dialog.getByRole("button", { name: "Copy" }))
		if (navigator.clipboard) {
			await expect(navigator.clipboard.writeText).toHaveBeenCalledWith(expect.stringContaining("## Issue 2:"))
		}
		await expect(await dialog.findByRole("button", { name: "Copied" })).toBeVisible()
		await userEvent.click(dialog.getByRole("button", { name: "Download" }))
		await expect(downloadedFileNames).toEqual(["bean-market-performance-fix-prompt.md"])

		// end on the Copy label, which returns after the copied feedback, so every image shows the same button
		await dialog.findByRole("button", { name: "Copy" }, { timeout: COPIED_FEEDBACK_MS * 2 })
	},
}

// a phone shares the prompt's markdown file in place of Download
export const SharedFileOnPhone: Story = {
	args: { initialState: FIX_PROMPT_EXPORT_STORY_STATES.ready },
	globals: PHONE_VIEWPORT_GLOBALS,
	// the share sheet's stubs reach the whole docs page, so the docs page gives this story its own frame
	parameters: { docs: toOwnFrameDocs(720) },
	beforeEach: () => {
		// stand in for a phone, whose share sheet takes files
		const shareSheetStubs = { share: fn(async () => {}), canShare: fn(() => true) }
		for (const [functionName, functionStub] of Object.entries(shareSheetStubs)) {
			Object.defineProperty(navigator, functionName, { configurable: true, value: functionStub })
		}
		const { matchMedia } = window
		const matchMediaSpy = spyOn(window, "matchMedia").mockImplementation((mediaQuery) =>
			mediaQuery === "(pointer: coarse)" ? ({ matches: true } as MediaQueryList) : matchMedia.call(window, mediaQuery),
		)
		return () => {
			matchMediaSpy.mockRestore()
			Reflect.deleteProperty(navigator, "share")
			Reflect.deleteProperty(navigator, "canShare")
		}
	},
	play: async ({ canvasElement }) => {
		const dialog = await toOpenDialog(canvasElement)
		await expect(dialog.queryByRole("button", { name: "Download" })).toBeNull()
		await userEvent.click(dialog.getByRole("button", { name: "Share" }))

		// the sheet takes one file with the Topic's name
		await expect(navigator.share).toHaveBeenCalledOnce()
		const sharedFile = mocked(navigator.share).mock.calls[0]?.[0]?.files?.[0]
		await expect(sharedFile?.name).toBe("bean-market-performance-fix-prompt.md")
		await expect(await sharedFile?.text()).toContain("## Issue 2:")
	},
}

// a copy that the browser refuses shows the whole prompt to copy by hand, over the export
export const CopyRefused: Story = {
	args: { initialState: FIX_PROMPT_EXPORT_STORY_STATES.ready },
	parameters: { docs: toOwnFrameDocs(720) },
	beforeEach: () => {
		const clipboardSpy =
			navigator.clipboard && spyOn(navigator.clipboard, "writeText").mockRejectedValue(new Error("Copy denied"))
		const documentCopySpy = spyOn(document, "execCommand").mockReturnValue(false)
		return () => {
			clipboardSpy?.mockRestore()
			documentCopySpy.mockRestore()
		}
	},
	play: async ({ canvasElement }) => {
		const dialog = await toOpenDialog(canvasElement)
		await userEvent.click(dialog.getByRole("button", { name: "Copy" }))

		// the text is selected, ready to copy
		const textToCopyField = (await dialog.findByRole("textbox", { name: "Text to copy" })) as HTMLTextAreaElement
		await waitFor(() => expect(textToCopyField).toBeVisible())
		await expect(textToCopyField.value).toContain("## Issue 2:")
		await expect(textToCopyField).toHaveFocus()
		await expect(textToCopyField.selectionEnd - textToCopyField.selectionStart).toBe(textToCopyField.value.length)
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
