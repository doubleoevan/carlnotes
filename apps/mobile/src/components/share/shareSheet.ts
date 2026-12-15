// the operating system's share sheet for one url and its title, or for a text and its file name
import { showClientError } from "@carlnotes/client/apiClient"
import { visitAction } from "@carlnotes/core/lib/visitActions"
import { Platform, Share } from "react-native"

/**
 * Opens the operating system's share sheet with a url and its title, and shows an error if the sheet does not open.
 */
export async function openShareSheet({ title, url }: { title: string; url: string }): Promise<void> {
	try {
		await Share.share(Platform.OS === "ios" ? { title, url } : { title, message: url })
	} catch {
		showClientError("That link didn't open. Carl suggests trying again.")
	}
}

/**
 * Opens the operating system's share sheet with a text titled with its file name, and shows an error if the sheet does
 * not open.
 */
export function shareText({ text: sharedText, fileName: sharedFileName }: { text: string; fileName: string }): void {
	Share.share({ title: sharedFileName, message: sharedText })
		.then((shareSheetResult) => {
			// count an export only after a successful share
			if (shareSheetResult.action === Share.sharedAction) {
				visitAction("visit_fix_prompt_exported", { action: "share" })
			}
		})
		.catch(() => showClientError("That didn't share. Carl suggests trying again."))
}
