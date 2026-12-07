// one Inspection Finding read by its id, as a podcast chapter's row and popup read it
import { readInspectionFinding } from "@carlnotes/client/inspectionClient"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { findCachedInspectionFinding, toInspectionFindingsQueryKey } from "./useInspectionFindingActions"

// how long a finding read alone stays fresh, because every update on the page writes it in place
const FINDING_FRESH_MS = 60_000

/**
 * Reads one Inspection Finding of a Topic by its id, null if the reader may not see it. A finding the Topic's findings
 * list already holds shows without a read of its own. The read sits under the Topic's findings key, so an update or
 * thumbs from anywhere on the page shows in it.
 */
export function useInspectionFinding({
	topicId,
	inspectionFindingId,
	isEnabled = true,
}: {
	topicId: string
	inspectionFindingId: string
	isEnabled?: boolean
}) {
	const queryClient = useQueryClient()
	return useQuery({
		queryKey: [...toInspectionFindingsQueryKey(topicId), "finding", inspectionFindingId],
		queryFn: () => readInspectionFinding({ topicId, inspectionFindingId }),
		initialData: () => findCachedInspectionFinding(queryClient, topicId, inspectionFindingId),
		staleTime: FINDING_FRESH_MS,
		enabled: isEnabled,
	})
}
