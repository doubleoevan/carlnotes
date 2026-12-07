// an inspection Topic's report card read, which its page's Inspection report button opens
import { readInspectionReportCard } from "@carlnotes/client/inspectionClient"
import type { InspectionReportCardResponse } from "@carlnotes/contracts/inspectionReportCards"
import { useQuery } from "@tanstack/react-query"

/**
 * Returns the Topic's report card read, undefined while it is read or if it failed, read again once the reload key
 * changes.
 */
export function useInspectionReportCard({
	topicId,
	reloadKey,
}: {
	topicId: string
	reloadKey: string
}): InspectionReportCardResponse | undefined {
	return useQuery({
		queryKey: ["inspection-report-card", topicId, reloadKey],
		queryFn: () => readInspectionReportCard(topicId),
	}).data
}
