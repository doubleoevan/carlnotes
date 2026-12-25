// the Scan Calendar's state over its view: loading, a failed read with a retry, or no Topics yet
import type { ScanCalendarResponse } from "@carlnotes/contracts/scanCalendar"
import {
	SCAN_CALENDAR_EMPTY_TEXT,
	SCAN_CALENDAR_FAILED_TEXT,
	SCAN_CALENDAR_LOADING_TEXT,
	SCAN_CALENDAR_RETRY_LABEL,
} from "../lib/scanCalendarCopy"
import type { ScanCalendarElements } from "./ScanCalendar"

/**
 * Shows the Scan Calendar's loading, failed or empty state, or nothing once Topics show.
 */
export function ScanCalendarStatus({
	scanCalendar,
	isLoading,
	isFailed,
	onRetry,
	elements: { Group, Text, Button },
}: {
	scanCalendar: ScanCalendarResponse | null
	isLoading: boolean
	isFailed: boolean
	onRetry: () => Promise<void>
	elements: ScanCalendarElements
}) {
	// a failed read, centered with its retry
	if (isFailed) {
		return (
			<Group className="flex flex-row flex-wrap items-center justify-center gap-2">
				<Text className="text-muted-foreground text-center text-sm">{SCAN_CALENDAR_FAILED_TEXT}</Text>
				<Button label={SCAN_CALENDAR_RETRY_LABEL} variant="plain" icon="retry" onPress={() => void onRetry()}>
					{SCAN_CALENDAR_RETRY_LABEL}
				</Button>
			</Group>
		)
	}

	// the first read, and a read with no Topics
	if (isLoading && !scanCalendar) {
		return <Text className="shimmer-text text-muted-foreground text-sm">{SCAN_CALENDAR_LOADING_TEXT}</Text>
	}
	if (scanCalendar?.topics.length === 0) {
		return <Text className="text-muted-foreground text-sm">{SCAN_CALENDAR_EMPTY_TEXT}</Text>
	}
	return null
}
