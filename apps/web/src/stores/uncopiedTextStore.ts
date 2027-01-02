// the text of a copy that the browser refused, which a dialog shows to copy by hand
import { toStoreListeners } from "@carlnotes/core/stores/storeListeners"

// the text of the refused copy, or null while the dialog is closed
let uncopiedText: string | null = null
const { publish, useStoreVersion } = toStoreListeners()

/**
 * Saves the text of a refused copy, which opens its dialog, or null to close the dialog.
 */
export function saveUncopiedText(textToCopy: string | null): void {
	uncopiedText = textToCopy
	publish()
}

/**
 * Returns the text of the refused copy whose dialog is open, or null, re-rendering the caller on each change.
 */
export function useUncopiedText(): string | null {
	useStoreVersion()
	return uncopiedText
}
