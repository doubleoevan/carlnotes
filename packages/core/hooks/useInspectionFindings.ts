// an inspection Topic's findings list: the status filters, the subject shown, the numbered page shown, and the
// updates and thumbs of one finding, each replacing the finding in place with what the api returned
import { readInspectionFindings } from "@carlnotes/client/inspectionClient"
import {
	INSPECTION_FINDINGS_LIST_PAGE_SIZE,
	type InspectionFinding,
	type InspectionFindingCounts,
	type InspectionIssueType,
	type InspectionPackageChangePage,
} from "@carlnotes/contracts/inspectionFindings"
import type { InspectionSubject } from "@carlnotes/contracts/inspections"
import { keepPreviousData, useQuery } from "@tanstack/react-query"
import { useEffect, useState } from "react"
import {
	DEFAULT_FINDING_STATUS_FILTERS,
	type InspectionFindingStatusFilter,
	OPEN_FINDING_STATUS_FILTERS,
	toFilterStatuses,
	toToggledInspectionFindingStatusFilters,
} from "../lib/inspectionTopicPage"
import {
	type InspectionFindingRating,
	type InspectionFindingUpdate,
	toInspectionFindingsQueryKey,
	useInspectionFindingActions,
} from "./useInspectionFindingActions"

// the list as the page shows it: the checked filters, the subject shown, the page shown with its findings, the latest
// Inspection's counts, what the reader may do, what is loading, the line of a failed read or update, and the calls that
// change them
export type InspectionFindingsState = InspectionPackageChangePage & {
	filterCounts?: Record<string, number>
	filters: InspectionFindingStatusFilter[]
	// the one subject whose findings show, every subject's if none
	issueTypes?: InspectionIssueType[]
	setIssueTypes?: (values: InspectionIssueType[]) => void
	sort?: "rank" | "recent"
	setSort?: (sort: "rank" | "recent") => void
	subject?: InspectionSubject
	// the page shown, counted from 1, how many pages the filters' findings fill, and the page's findings
	pageNumber: number
	pageSize: number
	pageCount: number
	findings: InspectionFinding[]
	counts: InspectionFindingCounts | null
	// whether the reader may read the findings' Fix Prompts and update the findings, as the page says
	canReadFixPrompts: boolean
	canUpdateInspectionFindings: boolean
	// whether the first page is loading, the finding an update is under way for, and the line of a failed read or update
	isLoading: boolean
	updatingFindingId: string | null
	errorLine: string | null
	// the calls that check or uncheck a filter, show one subject or every subject, open a page, and update or rate one
	// finding
	toggleFilter: (filter: InspectionFindingStatusFilter) => void
	showSubject: (subject: InspectionSubject | undefined, subjectSelectionSource?: "filter" | "report") => void
	openPage: (pageNumber: number) => void
	updateFinding: (findingId: string, findingUpdate: InspectionFindingUpdate) => Promise<void>
	rateFinding: (finding: InspectionFinding, rating: InspectionFindingRating, note?: string) => Promise<void>
}

// what a failed read says
const READ_FAILED_LINE = "Carl couldn't load the issues. Try again."

/**
 * Reads an inspection Topic's findings one numbered page at a time under the checked status filters and the subject shown,
 * if one, the open findings first, and keeps the page shown until the next one loads. A checked or unchecked filter, and
 * showing one subject or every subject, opens the first page. A new `reloadKey`, as a finished Inspection's commit, reads the page
 * again.
 */
export function useInspectionFindings({
	topicId,
	reloadKey,
	pageSize = INSPECTION_FINDINGS_LIST_PAGE_SIZE,
}: {
	topicId: string
	reloadKey: string
	pageSize?: number
}): InspectionFindingsState {
	// the checked filters, the subject, the page shown, and the updates and thumbs, which keep each finding the api
	// returns in the page
	const [issueTypes, setIssueTypes] = useState<InspectionIssueType[]>([])
	const [filters, setFilters] = useState(DEFAULT_FINDING_STATUS_FILTERS)
	const [sort, setSort] = useState<"rank" | "recent">("rank")
	const [shouldShowLatestReadOnly, setShouldShowLatestReadOnly] = useState(false)
	const [subject, setSubject] = useState<InspectionSubject>()
	const [pageNumber, setPageNumber] = useState(1)
	const findingActions = useInspectionFindingActions({ topicId })

	// the page under the filters, with the page before kept on screen while it loads. a subject from a report card's row
	// shows the findings that row counts, which the latest Inspection read
	const findingsQuery = useQuery({
		queryKey: [
			...toInspectionFindingsQueryKey(topicId),
			reloadKey,
			issueTypes,
			filters,
			subject,
			shouldShowLatestReadOnly,
			sort,
			pageSize,
			pageNumber,
		],
		queryFn: () =>
			readInspectionFindings(topicId, {
				statuses: toFilterStatuses(filters),
				issueTypes: issueTypes.length ? issueTypes : undefined,
				subject,
				isInspected: shouldShowLatestReadOnly,
				sort,
				pageNumber,
				pageSize,
			}),
		placeholderData: keepPreviousData,
	})

	// the page's findings, how many pages the filters' findings fill, the counts, and the permissions
	const findingsPage = findingsQuery.data
	const pageCount = Math.ceil((findingsPage?.findingCount ?? 0) / pageSize)
	// A status change can remove the last issue on this page. Wait for the new filter counts before moving back.
	useEffect(() => {
		if (findingsPage && !findingsQuery.isPlaceholderData && pageNumber > Math.max(1, pageCount)) {
			setPageNumber(Math.max(1, pageCount))
		}
	}, [findingsPage, findingsQuery.isPlaceholderData, pageNumber, pageCount])
	return {
		filters,
		issueTypes,
		setIssueTypes: (values) => {
			// A manual selection replaces the single subject chosen from Report.
			setSubject(undefined)
			setShouldShowLatestReadOnly(false)
			setIssueTypes(values)
			setPageNumber(1)
		},
		sort,
		setSort: (value) => {
			setSort(value)
			setPageNumber(1)
		},
		subject,
		pageNumber,
		pageSize,
		filterCounts: findingsPage?.filterCounts,
		pageCount,
		inspectionPackageChanges: findingsPage?.inspectionPackageChanges,
		isPackageCoverageIncomplete: findingsPage?.isPackageCoverageIncomplete,
		packageInspectionSnapshot: findingsPage?.packageInspectionSnapshot,
		findings: findingsPage?.findings ?? [],
		counts: findingsPage?.counts ?? null,
		canReadFixPrompts: findingsPage?.canReadFixPrompts ?? false,
		canUpdateInspectionFindings: findingsPage?.canUpdateInspectionFindings ?? false,
		isLoading: findingsQuery.isPending,
		updatingFindingId: findingActions.updatingFindingId,
		errorLine: findingsQuery.isError ? READ_FAILED_LINE : findingActions.errorLine,
		toggleFilter: (filter) => {
			findingActions.clearErrorLine()
			setFilters((currentFilters) => toToggledInspectionFindingStatusFilters(currentFilters, filter))
			setPageNumber(1)
		},
		// a subject from a report card's row shows its open findings, the ones the row counts, and clearing it keeps the
		// filters
		showSubject: (shownSubject, subjectSelectionSource = "report") => {
			// clear the error line, and the issue types for a shown subject
			findingActions.clearErrorLine()
			if (shownSubject) {
				setIssueTypes([])
			}
			// show the subject, with the latest read's open findings for a report card's row, from the first page
			setSubject(shownSubject)
			setShouldShowLatestReadOnly(!!shownSubject && subjectSelectionSource === "report")
			if (shownSubject && subjectSelectionSource === "report") {
				setFilters(OPEN_FINDING_STATUS_FILTERS)
			}
			setPageNumber(1)
		},
		openPage: setPageNumber,
		updateFinding: findingActions.updateFinding,
		rateFinding: findingActions.rateFinding,
	}
}
