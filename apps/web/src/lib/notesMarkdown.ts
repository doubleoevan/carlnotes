// a note's Markdown for the copy button, apart from the scan recap's components, so a page that copies a finding's
// note loads none of them
import { toNotesMarkdown as toSharedNotesMarkdown } from "@carlnotes/core/lib/topicScanRecap"

/**
 * Copies note Markdown with this browser's origin, or relative links during server rendering.
 */
export function toNotesMarkdown(options: Parameters<typeof toSharedNotesMarkdown>[0]): string {
	return toSharedNotesMarkdown({ ...options, origin: typeof window === "undefined" ? "" : window.location.origin })
}
