// one Inspection Finding read by its id, as a podcast chapter's row and popup read it, and a chapter list's read of the
// findings its shown chapters narrate, in one request that puts each finding in its own read
import { readInspectionFinding, readInspectionFindingsById } from "@carlnotes/client/inspectionClient"
import type { InspectionFinding } from "@carlnotes/contracts/inspectionFindings"
import { type QueryClient, type UseQueryResult, useQuery, useQueryClient } from "@tanstack/react-query"
import { createContext, useContext } from "react"
import {
	findCachedInspectionFinding,
	toChapterInspectionFindingsQueryKey,
	toInspectionFindingQueryKey,
} from "./useInspectionFindingActions"

// how long a finding read alone stays fresh, because every update on the page writes it in place
const FINDING_FRESH_MS = 60_000

// whether a chapter list's read holds each row's own read of its finding: while that read is under way and once it has
// loaded. A row outside a chapter list, or in one whose read failed, reads its finding itself
export const ChapterInspectionFindingsReadContext = createContext(false)

/**
 * Reads one Inspection Finding of a Topic by its id, null if the reader may not see it. A finding the Topic's findings
 * list already holds shows without a read of its own, and so does one a chapter list's read holds. The read sits under
 * the Topic's findings key, so an update or thumbs from anywhere on the page shows in it.
 */
export function useInspectionFinding({
	topicId,
	inspectionFindingId,
	isEnabled = true,
}: {
	topicId: string
	inspectionFindingId: string
	isEnabled?: boolean
}): UseQueryResult<InspectionFinding | null> {
	// the chapter list's read that holds this one, and the cache the finding may already be in
	const isHeldByChapterRead = useContext(ChapterInspectionFindingsReadContext)
	const queryClient = useQueryClient()
	return useQuery({
		queryKey: toInspectionFindingQueryKey(topicId, inspectionFindingId),
		queryFn: () => readInspectionFinding({ topicId, inspectionFindingId }),
		initialData: () => findCachedInspectionFinding(queryClient, topicId, inspectionFindingId),
		staleTime: FINDING_FRESH_MS,
		enabled: isEnabled && !isHeldByChapterRead,
	})
}

/**
 * Reads the Inspection Findings of a Topic that a podcast episode's shown chapters narrate in one request, and puts
 * each in its own read, null for one the reader may not see. Returns whether the read holds each row's own read: while
 * it is under way and once it has loaded. With no Topic, or once the read fails, each row reads its own finding.
 */
export function useChapterInspectionFindingsRead({
	topicId = "",
	inspectionFindingIds,
}: {
	topicId?: string
	inspectionFindingIds: string[]
}): boolean {
	// the read, for an inspection Topic's chapters that narrate a finding
	const queryClient = useQueryClient()
	const isReadEnabled = topicId !== "" && inspectionFindingIds.length > 0
	const chapterFindingsQuery = useQuery({
		queryKey: toChapterInspectionFindingsQueryKey(topicId, inspectionFindingIds),
		queryFn: async () => {
			// the findings, read from the time the read starts, each put in its own read
			const readStartedAt = Date.now()
			const chapterInspectionFindings = await readInspectionFindingsById({ topicId, inspectionFindingIds })
			keepChapterInspectionFindings({
				queryClient,
				topicId,
				inspectionFindingIds,
				chapterInspectionFindings,
				readStartedAt,
			})
			return { findings: chapterInspectionFindings }
		},
		staleTime: FINDING_FRESH_MS,
		retry: false,
		enabled: isReadEnabled,
	})
	return isReadEnabled && !chapterFindingsQuery.isError
}

// the cache to write to, the Topic and the ids its chapter list read, the findings the read returned, and when it started
type KeepChapterInspectionFindingsOptions = {
	queryClient: QueryClient
	topicId: string
	inspectionFindingIds: string[]
	chapterInspectionFindings: InspectionFinding[]
	readStartedAt: number
}

/**
 * Puts each finding of a chapter list's read in its own read, null for an id the reader may not see, and keeps a
 * finding written since the read started, such as one marked fixed.
 */
export function keepChapterInspectionFindings({
	queryClient,
	topicId,
	inspectionFindingIds,
	chapterInspectionFindings,
	readStartedAt,
}: KeepChapterInspectionFindingsOptions): void {
	for (const inspectionFindingId of inspectionFindingIds) {
		// a finding written since the read started is newer, so it stays
		const inspectionFindingQueryKey = toInspectionFindingQueryKey(topicId, inspectionFindingId)
		if ((queryClient.getQueryState(inspectionFindingQueryKey)?.dataUpdatedAt ?? 0) > readStartedAt) {
			continue
		}

		// the read's finding, or null for an id the reader may not see
		const chapterFinding =
			chapterInspectionFindings.find((inspectionFinding) => inspectionFinding.id === inspectionFindingId) ?? null
		queryClient.setQueryData(inspectionFindingQueryKey, chapterFinding)
	}
}
