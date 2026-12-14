import type { InspectionFindingStatus } from "@carlnotes/contracts/inspectionFindings"
import type { DashboardChoice } from "./dashboardCharts"

// share the same status labels across filters, Inspection Findings and podcast chapters
const INSPECTION_FINDING_STATUS_LABELS: Record<InspectionFindingStatus, string> = {
	open: "Open",
	reopened: "Reopened",
	fixedUnverified: "Fix marked",
	fixed: "Fix verified",
	dismissed: "Dismissed",
}

/**
 * Returns the status of one Inspection Finding, including reopened issues grouped under Open in the filter.
 */
export function toInspectionFindingStatusLabel(status: InspectionFindingStatus): string {
	return INSPECTION_FINDING_STATUS_LABELS[status]
}

// the findings list's filters, any of which may be checked: the open findings and each other status
export type InspectionFindingStatusFilter = "actionable" | "fixedUnverified" | "fixed" | "dismissed"

// the filters in the order the menu shows them, and the statuses each one reads
export const FINDING_STATUS_FILTER_CHOICES: DashboardChoice<InspectionFindingStatusFilter>[] = [
	{ value: "actionable", label: INSPECTION_FINDING_STATUS_LABELS.open },
	{ value: "fixedUnverified", label: INSPECTION_FINDING_STATUS_LABELS.fixedUnverified },
	{ value: "fixed", label: INSPECTION_FINDING_STATUS_LABELS.fixed },
	{ value: "dismissed", label: INSPECTION_FINDING_STATUS_LABELS.dismissed },
]
const FILTER_STATUSES: Record<InspectionFindingStatusFilter, InspectionFindingStatus[]> = {
	actionable: ["open", "reopened"],
	fixedUnverified: ["fixedUnverified"],
	fixed: ["fixed"],
	dismissed: ["dismissed"],
}

// the filters the list starts with, every status, and the filter a report card's subject row opens the list on, the
// open findings that the row counts
export const DEFAULT_FINDING_STATUS_FILTERS = FINDING_STATUS_FILTER_CHOICES.map((choice) => choice.value)
export const OPEN_FINDING_STATUS_FILTERS: InspectionFindingStatusFilter[] = ["actionable"]

// what the list says if one filter, every filter, or several filters hold no finding
const EMPTY_FILTER_LINES: Record<InspectionFindingStatusFilter, string> = {
	actionable: "No open issues.",
	fixedUnverified: "No issues marked fixed.",
	fixed: "No fixed issues yet.",
	dismissed: "No dismissed issues.",
}
const EMPTY_LINE = "None yet."
const EMPTY_FILTERS_LINE = "No issues with these statuses."

/**
 * Whether every filter is checked, which reads every status.
 */
function isEveryFilter(filters: InspectionFindingStatusFilter[]): boolean {
	return filters.length === FINDING_STATUS_FILTER_CHOICES.length
}

/**
 * Returns the filters with one checked or unchecked, in the menu's order. Unchecking the last one checks them all, as
 * the feed's resource kinds do.
 */
export function toToggledInspectionFindingStatusFilters(
	filters: InspectionFindingStatusFilter[],
	filter: InspectionFindingStatusFilter,
): InspectionFindingStatusFilter[] {
	const toggledFilters = filters.includes(filter) ? filters.filter((value) => value !== filter) : [...filters, filter]
	return FINDING_STATUS_FILTER_CHOICES.map((choice) => choice.value).filter(
		(value) => toggledFilters.length === 0 || toggledFilters.includes(value),
	)
}

/**
 * Returns the checked filters as the menu's button reads them out: "All" if every filter is checked, or their labels.
 */
export function toInspectionFindingStatusFiltersLabel(filters: InspectionFindingStatusFilter[]): string {
	if (isEveryFilter(filters)) {
		return "All"
	}
	return FINDING_STATUS_FILTER_CHOICES.filter((choice) => filters.includes(choice.value))
		.map((choice) => choice.label)
		.join(", ")
}

/**
 * Returns what the list says if the checked filters hold no finding.
 */
export function toEmptyFilterLine(filters: InspectionFindingStatusFilter[]): string {
	const [onlyFilter] = filters
	if (filters.length === 1 && onlyFilter) {
		return EMPTY_FILTER_LINES[onlyFilter]
	}
	return isEveryFilter(filters) ? EMPTY_LINE : EMPTY_FILTERS_LINE
}

/**
 * Returns the statuses the checked filters read, or none if every filter is checked, which reads every status.
 */
export function toFilterStatuses(filters: InspectionFindingStatusFilter[]): InspectionFindingStatus[] | undefined {
	return isEveryFilter(filters) ? undefined : filters.flatMap((filter) => FILTER_STATUSES[filter])
}
