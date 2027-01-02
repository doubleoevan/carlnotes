// the copy behind every copy control: the clipboard api, the copy through the document from inside an open dialog, the
// text shown to copy by hand, and a text that still loads while the press is handled
import { afterEach, beforeEach, expect, test } from "bun:test"
import { act } from "react"
import { saveUncopiedText, useUncopiedText } from "../stores/uncopiedTextStore"
import { copyToClipboard } from "./clipboard"
import { type HookTestHarness, renderTestHook } from "./hookTestHarness"

// the mounted hook that reads the text of the refused copy
let harness: HookTestHarness<string | null>

// the texts that each way of copying took, and what the browser does with a copy
let writtenTexts: string[]
let documentCopies: { copiedText: string; isInsideDialog: boolean }[]
let isClipboardAllowed: boolean
let isDocumentCopyAllowed: boolean

// a browser whose clipboard api and document copy each take or refuse a copy
beforeEach(async () => {
	harness = await renderTestHook(useUncopiedText)
	writtenTexts = []
	documentCopies = []
	isClipboardAllowed = true
	isDocumentCopyAllowed = true

	// the clipboard api, which reads a text that still loads from its item
	const writeText = async (writtenText: string): Promise<void> => {
		if (!isClipboardAllowed) {
			throw new DOMException("refused", "NotAllowedError")
		}
		writtenTexts.push(writtenText)
	}
	Object.defineProperty(navigator, "clipboard", {
		configurable: true,
		value: {
			writeText,
			write: async ([clipboardItem]: [TestClipboardItem]) =>
				writeText(await (await clipboardItem.blobByType["text/plain"]).text()),
		},
	})
	Object.defineProperty(globalThis, "ClipboardItem", { configurable: true, value: TestClipboardItem })

	// the copy through the document, which copies the selected field
	document.execCommand = () => {
		const focusedField = document.activeElement as HTMLTextAreaElement
		documentCopies.push({
			copiedText: focusedField.value,
			isInsideDialog: focusedField.closest("[role=dialog]") !== null,
		})
		return isDocumentCopyAllowed
	}
})

// clear the text of the refused copy and remove the stubbed browser
afterEach(async () => {
	saveUncopiedText(null)
	Reflect.deleteProperty(globalThis, "ClipboardItem")
	await harness.close()
})

// the browser's item for the clipboard, which holds a blob that may still load
class TestClipboardItem {
	constructor(readonly blobByType: { "text/plain": Promise<Blob> }) {}
}

// opens a dialog with a Copy button that holds the focus, and returns the button
function openTestDialog(): HTMLButtonElement {
	harness.container.innerHTML = '<div role="dialog"><button type="button">Copy</button></div>'
	const copyButton = harness.container.querySelector("button") as HTMLButtonElement
	copyButton.focus()
	return copyButton
}

test("the clipboard api takes the text, and nothing is shown to copy by hand", async () => {
	expect(await copyToClipboard("the prompt")).toBe(true)
	expect(writtenTexts).toEqual(["the prompt"])
	expect(documentCopies).toEqual([])
	expect(harness.read()).toBeNull()
})

test("a refused copy goes through a field inside the open dialog, and the focus returns to the button", async () => {
	isClipboardAllowed = false
	const copyButton = openTestDialog()
	expect(await copyToClipboard("the prompt")).toBe(true)
	expect(documentCopies).toEqual([{ copiedText: "the prompt", isInsideDialog: true }])
	expect(document.activeElement).toBe(copyButton)
	expect(document.querySelector("textarea")).toBeNull()
	expect(harness.read()).toBeNull()
})

test("a copy that the browser refuses both ways shows its text until the dialog closes", async () => {
	isClipboardAllowed = false
	isDocumentCopyAllowed = false
	openTestDialog()
	await act(async () => expect(await copyToClipboard("the prompt")).toBe(false))
	expect(harness.read()).toBe("the prompt")
	await act(async () => saveUncopiedText(null))
	expect(harness.read()).toBeNull()
})

test("a browser that throws an error for the copy through the document shows the text too", async () => {
	isClipboardAllowed = false
	document.execCommand = () => {
		throw new DOMException("refused", "SecurityError")
	}
	const copyButton = openTestDialog()
	await act(async () => expect(await copyToClipboard("the prompt")).toBe(false))
	expect(harness.read()).toBe("the prompt")
	expect(document.activeElement).toBe(copyButton)
	expect(document.querySelector("textarea")).toBeNull()
})

test("a text that still loads is copied by a write that starts within the press", async () => {
	// the write starts before the text is there
	const { promise: inviteUrlPromise, resolve: resolveInviteUrl } = Promise.withResolvers<string | null>()
	let isWriteStarted = false
	const { write: originalWrite } = navigator.clipboard
	navigator.clipboard.write = (clipboardItems) => {
		isWriteStarted = true
		return originalWrite(clipboardItems)
	}
	const copyPromise = copyToClipboard(inviteUrlPromise)
	expect(isWriteStarted).toBe(true)

	// the write takes the text once the text loads
	resolveInviteUrl("https://carlnotes.com/invite/a")
	expect(await copyPromise).toBe(true)
	expect(writtenTexts).toEqual(["https://carlnotes.com/invite/a"])
})

test("a load that failed copies nothing and shows nothing", async () => {
	expect(await copyToClipboard(Promise.resolve(null))).toBe(false)
	expect(writtenTexts).toEqual([])
	expect(documentCopies).toEqual([])
	expect(harness.read()).toBeNull()
})
