// the operating system's share sheet, the only way to reach messaging applications that publish no share url of their own.
import { toMarkdownFile } from "./markdownFile"

// how the sheet ended. dismissed is a decision the person made, unavailable is the browser rejecting
export type ShareSheetResult = "shared" | "dismissed" | "unavailable"

/**
 * Whether this browser can open a share sheet worth offering. Read at render, so no control is shown that cannot fire.
 * The coarse pointer keeps it to mobile, where the sheet lists the messaging applications this exists for.
 */
export function canOpenShareSheet(): boolean {
	return typeof navigator.share === "function" && window.matchMedia("(pointer: coarse)").matches
}

/**
 * Whether this phone's share sheet takes a markdown file, which some browsers refuse.
 */
export function canShareMarkdownFile(): boolean {
	return (
		canOpenShareSheet() &&
		navigator.canShare?.({ files: [toMarkdownFile({ markdownText: "", fileName: "text.md" })] }) === true
	)
}

/**
 * Open the share sheet with a title, a text, and a url, or with files.
 *
 * The sheet returns nothing about where the person sent it. The promise resolves identically whichever
 * application they select, with no destination and no recipient, so nothing may be attributed from it.
 */
export async function openShareSheet(
	share: { title: string; text: string; url: string } | { files: File[] },
): Promise<ShareSheetResult> {
	// a browser without the api returns the same as one that rejects, so a caller needs one fallback
	if (typeof navigator.share !== "function") {
		return "unavailable"
	}

	try {
		await navigator.share(share)
		return "shared"
	} catch (error) {
		// dismissing the sheet is a completed interaction, and the browser rejecting the gesture is not. a second tap
		// while the sheet opens is an InvalidStateError, and the first tap's sheet goes on
		const isShareSheetDismissed = error instanceof Error && ["AbortError", "InvalidStateError"].includes(error.name)
		return isShareSheetDismissed ? "dismissed" : "unavailable"
	}
}
