// the updates and thumbs of an inspection Topic's findings, from its findings list or a podcast chapter's popup. each
// write keeps the finding the api returned in every findings read of the Topic
import {
	sendInspectionFindingDismissal,
	sendInspectionFindingMarkFixed,
	sendInspectionFindingRating,
	sendInspectionFindingRestore,
} from "@carlnotes/client/inspectionClient"
import type { ratings } from "@carlnotes/contracts/enums"
import type {
	InspectionDismissalReason,
	InspectionFinding,
	InspectionFindingResponse,
	InspectionFindingsResponse,
	InspectionFindingUpdateRefusalResponse,
} from "@carlnotes/contracts/inspectionFindings"
import { type Query, type QueryClient, useQueryClient } from "@tanstack/react-query"
import { useState } from "react"
import { toInspectionFindingStatusLabel } from "../lib/inspectionFindingFilters"

// an update to one finding: mark it fixed, dismiss it with a reason, or restore it
export type InspectionFindingUpdate =
	| { action: "markFixed" }
	| { action: "dismiss"; issueDismissalReason: InspectionDismissalReason }
	| {
			action: "restore"
	  }

// a reader's thumbs on a finding, null once cleared
export type InspectionFindingRating = (typeof ratings)[number] | null

// a findings read the cache holds: a list's page or a chapter list's read, which both hold findings, or one finding
// read alone
type CachedFindingsRead = InspectionFindingsResponse | InspectionFinding | null

// the finding an update is under way for, the line of a failed update, and the calls that clear the line, update a
// finding, and rate one
type InspectionFindingActions = {
	updatingFindingId: string | null
	errorLine: string | null
	clearErrorLine: () => void
	updateFinding: (inspectionFindingId: string, inspectionFindingUpdate: InspectionFindingUpdate) => Promise<void>
	rateFinding: (finding: InspectionFinding, rating: InspectionFindingRating, note?: string) => Promise<void>
}

// what a failed update says
const UPDATE_FAILED_LINE = "That didn't go through. Try again."

/**
 * Returns the key every findings read of a Topic sits under: its list's pages under each filter, and each finding read
 * alone.
 */
export function toInspectionFindingsQueryKey(topicId: string): string[] {
	return ["inspection-findings", topicId]
}

// the key segments of a finding read alone and of a chapter list's read, beside the list's pages under the Topic's key
const FINDING_KEY_SEGMENT = "finding"
const CHAPTER_FINDINGS_KEY_SEGMENT = "chapter-findings"

// share the cache entry between the popup and every chapter linked to this Inspection Finding
export function toInspectionFindingQueryKey(topicId: string, inspectionFindingId: string): string[] {
	return [...toInspectionFindingsQueryKey(topicId), FINDING_KEY_SEGMENT, inspectionFindingId]
}

/**
 * Returns the key of a chapter list's read of the findings its chapters narrate.
 */
export function toChapterInspectionFindingsQueryKey(topicId: string, inspectionFindingIds: string[]): string[] {
	return [...toInspectionFindingsQueryKey(topicId), CHAPTER_FINDINGS_KEY_SEGMENT, ...inspectionFindingIds]
}

// whether a cached findings read is one of the list's pages, not a finding read alone or a chapter list's read
function isFindingsListPageQuery({ queryKey }: Query): boolean {
	return queryKey[2] !== FINDING_KEY_SEGMENT && queryKey[2] !== CHAPTER_FINDINGS_KEY_SEGMENT
}

/**
 * Sends one update of a finding to the api: mark it fixed, dismiss it with its reason, or restore it.
 */
function sendInspectionFindingUpdate(
	topicId: string,
	inspectionFindingId: string,
	inspectionFindingUpdate: InspectionFindingUpdate,
): Promise<InspectionFindingResponse | InspectionFindingUpdateRefusalResponse> {
	if (inspectionFindingUpdate.action === "markFixed") {
		return sendInspectionFindingMarkFixed(topicId, inspectionFindingId)
	}

	// a dismissal names its reason, and a restore names none
	if (inspectionFindingUpdate.action === "dismiss") {
		return sendInspectionFindingDismissal(topicId, inspectionFindingId, inspectionFindingUpdate.issueDismissalReason)
	}
	return sendInspectionFindingRestore(topicId, inspectionFindingId)
}

/**
 * Returns the finding of that id from any findings read of the Topic the cache holds, or undefined if none holds it.
 */
export function findCachedInspectionFinding(
	queryClient: QueryClient,
	topicId: string,
	inspectionFindingId: string,
): InspectionFinding | undefined {
	for (const [, data] of queryClient.getQueriesData<CachedFindingsRead>({
		queryKey: toInspectionFindingsQueryKey(topicId),
	})) {
		// the finding, if the read holds it
		const finding = toCachedFindings(data).find((cachedFinding) => cachedFinding.id === inspectionFindingId)
		if (!finding) {
			continue
		}

		// the finding, with the package change a list's page holds for it
		const packageChanges = data && "findings" in data ? data.inspectionPackageChanges : undefined
		const packageChange = packageChanges?.find((change) => change.inspectionFindingId === inspectionFindingId)
		return packageChange ? { ...finding, packageChange } : finding
	}
	return undefined
}

// the findings a cached findings read holds: a list's page or a chapter list's read holds many, and a finding read
// alone holds one
function toCachedFindings(cachedFindingsRead: CachedFindingsRead | undefined): InspectionFinding[] {
	if (!cachedFindingsRead) {
		return []
	}
	return "findings" in cachedFindingsRead ? cachedFindingsRead.findings : [cachedFindingsRead]
}

// put the finding in place of its older copy in every findings read of the Topic
function keepInspectionFinding(queryClient: QueryClient, topicId: string, finding: InspectionFinding): void {
	queryClient.setQueriesData<CachedFindingsRead>({ queryKey: toInspectionFindingsQueryKey(topicId) }, (data) => {
		// a finding read alone takes the finding if it is the same one
		if (!data || !("findings" in data)) {
			return data?.id === finding.id ? finding : data
		}

		// a list's page takes it wherever it holds it
		return {
			...data,
			findings: data.findings.map((pageFinding) => (pageFinding.id === finding.id ? finding : pageFinding)),
		}
	})
}

/**
 * Updates and rates an inspection Topic's findings. An update shows the finding as it now is, or the status that
 * refused it with a line that names it. The thumbs show at once and go back if the write fails.
 */
export function useInspectionFindingActions({ topicId }: { topicId: string }): InspectionFindingActions {
	// the finding an update is under way for, and the line of a failed update
	const queryClient = useQueryClient()
	const [updatingFindingId, setUpdatingFindingId] = useState<string | null>(null)
	const [errorLine, setErrorLine] = useState<string | null>(null)

	// send an update, and keep the finding it returns
	const updateFinding = async (
		inspectionFindingId: string,
		inspectionFindingUpdate: InspectionFindingUpdate,
	): Promise<void> => {
		setUpdatingFindingId(inspectionFindingId)
		setErrorLine(null)
		try {
			// a returned finding replaces the one shown
			const result = await sendInspectionFindingUpdate(topicId, inspectionFindingId, inspectionFindingUpdate)
			if ("finding" in result) {
				// update the chapter even if its popup has never loaded the Inspection Finding
				queryClient.setQueryData(toInspectionFindingQueryKey(topicId, inspectionFindingId), result.finding)
				keepInspectionFinding(queryClient, topicId, result.finding)

				// read the list's pages again, whose counts change and which the finding can leave. every other finding keeps
				// its own read
				void queryClient.invalidateQueries({
					queryKey: toInspectionFindingsQueryKey(topicId),
					predicate: isFindingsListPageQuery,
				})
				return
			}

			// a refusal says the status the finding has now, and reads the findings again to show it
			setErrorLine(`The current issue status is “${toInspectionFindingStatusLabel(result.findingStatus)}”.`)
			void queryClient.invalidateQueries({ queryKey: toInspectionFindingsQueryKey(topicId) })
		} catch {
			// any other failure says to try again
			setErrorLine(UPDATE_FAILED_LINE)
		} finally {
			setUpdatingFindingId(null)
		}
	}

	// show the thumbs and the note at once, then keep the finding the api returns, or the finding as it was if the write
	// failed. a cleared vote clears the note, and a note left out keeps the saved one
	const rateFinding = async (
		finding: InspectionFinding,
		rating: InspectionFindingRating,
		note?: string,
	): Promise<void> => {
		const ratingNote = rating === null ? null : (note ?? finding.ratingNote ?? null)
		keepInspectionFinding(queryClient, topicId, { ...finding, rating, ratingNote: ratingNote || null })

		// the write, whose failure keeps the finding as it was
		const ratingRequest = { topicId, inspectionFindingId: finding.id, rating, note }
		const ratedFinding = await sendInspectionFindingRating(ratingRequest).catch(() => null)
		keepInspectionFinding(queryClient, topicId, ratedFinding ?? finding)
	}
	return { updatingFindingId, errorLine, clearErrorLine: () => setErrorLine(null), updateFinding, rateFinding }
}
