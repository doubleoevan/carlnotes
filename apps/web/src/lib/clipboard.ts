// the copy behind every copy control on the web: the clipboard api, then the document for a browser that refuses the
// api, then a dialog with the text to copy by hand
import { toast } from "sonner"
import { saveUncopiedText } from "@/stores/uncopiedTextStore"

/**
 * Copies text to the clipboard, shows the given toast, and returns whether the copy succeeded. A text that the browser
 * refused opens in a dialog. Pass a promise for a text that still loads, because some versions of Safari copy only
 * while they handle the press. A promise of null says that the load failed.
 */
export async function copyToClipboard(
	textToCopy: string | Promise<string | null>,
	copiedToast?: string,
): Promise<boolean> {
	// start the copy before waiting for the text, so that the copy belongs to the press
	const isTextWritten = await writeClipboard(textToCopy)
	const loadedText = await textToCopy
	if (loadedText === null) {
		return false
	}

	// show a text that the browser refused, to copy by hand
	if (!isTextWritten && !copyWithDocument(loadedText)) {
		saveUncopiedText(loadedText)
		return false
	}

	// confirm the copy
	if (copiedToast) {
		toast(copiedToast)
	}
	return true
}

// writes text through the clipboard api and returns whether the api wrote the text. the api waits for a text that still
// loads
async function writeClipboard(textToCopy: string | Promise<string | null>): Promise<boolean> {
	try {
		if (typeof textToCopy === "string") {
			await navigator.clipboard.writeText(textToCopy)
			return true
		}

		// ignore the blob's own error. a failed load cancels the write below, and a browser without the api never
		// reads the blob
		const textBlobPromise = toTextBlob(textToCopy)
		textBlobPromise.catch(() => {})
		await navigator.clipboard.write([new ClipboardItem({ "text/plain": textBlobPromise })])
		return true
	} catch {
		return false
	}
}

// returns the loaded text as a blob for the clipboard api, throwing an error if the load failed
async function toTextBlob(textPromise: Promise<string | null>): Promise<Blob> {
	const loadedText = await textPromise
	if (loadedText === null) {
		throw new Error("No text loaded to copy")
	}
	return new Blob([loadedText], { type: "text/plain" })
}

// the copy that predates the clipboard api: a transparent textarea, selected and copied through the document
function copyWithDocument(textToCopy: string): boolean {
	const textareaElement = document.createElement("textarea")
	textareaElement.value = textToCopy
	// transparent instead of hidden. a field that the browser considers invisible cannot be selected
	textareaElement.style.position = "fixed"
	textareaElement.style.opacity = "0"

	// add the textarea to the open dialog, because a dialog takes the focus back from a field outside
	const focusedElement = document.activeElement as HTMLElement | null
	const openDialog = focusedElement?.closest("[role=dialog], [role=alertdialog]")
	const textareaParent = openDialog ?? document.body
	textareaParent.append(textareaElement)
	textareaElement.focus()
	textareaElement.select()

	// say false if the browser refuses, and take the textarea away in every case
	try {
		return document.execCommand("copy")
	} catch {
		return false
	} finally {
		// return the focus to the control that was pressed
		textareaElement.remove()
		focusedElement?.focus()
	}
}
