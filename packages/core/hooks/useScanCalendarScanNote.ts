import { authClient } from "@carlnotes/client/authClient"
import { fetchScanCalendarScanNote } from "@carlnotes/client/scanCalendarClient"
import type { ScanCalendarScanNote } from "@carlnotes/contracts/scanCalendar"
import type { TopicResponse } from "@carlnotes/contracts/topics"
import { useQuery } from "@tanstack/react-query"
import { useTopicNote } from "./useTopicNote"

// the note once it loads, the Topic's page once it loads, the page's findings from the Scan, and whether either read
// ended with nothing the user may open
type ScanCalendarScanNoteState = {
	scanNote: ScanCalendarScanNote | null
	topicPage: TopicResponse | null
	findings: TopicResponse["findings"]
	isUnavailable: boolean
}

/**
 * Reads a past Scan's note for its calendar entry, once per Scan for the page's life, with the Topic's page for the
 * Scan's findings and the links the note may show. A Scan or a page the user may not open and a failed read end as
 * unavailable.
 */
export function useScanCalendarScanNote({
	scanId,
	topicId,
}: {
	scanId: string
	topicId: string
}): ScanCalendarScanNoteState {
	// the Scan's note
	const scanNoteQuery = useQuery({
		queryKey: ["scan-calendar-scan-note", scanId],
		queryFn: () => fetchScanCalendarScanNote(scanId),
		staleTime: Number.POSITIVE_INFINITY,
		retry: false,
	})

	// the Topic's page for the user, and its findings from the Scan
	const { data: session } = authClient().useSession()
	const topicNote = useTopicNote({ topicId, userId: session?.user.id ?? null, isOpen: true })
	const topicPage = topicNote.topic
	return {
		scanNote: scanNoteQuery.data ?? null,
		topicPage,
		findings: topicPage?.findings.filter((finding) => finding.scanId === scanId) ?? [],
		isUnavailable: scanNoteQuery.isError || scanNoteQuery.data === null || topicNote.isUnavailable,
	}
}
