import { inspectionKinds } from "@carlnotes/contracts/enums"
import {
	INSPECTION_FINDING_IMPACT_NAMES,
	type InspectionDismissalReason,
	type InspectionFinding,
	type InspectionFindingCounts,
	type InspectionFindingStatus,
	MODULE_SYMBOL_NAME,
	toInspectionFindingCountsText,
	toShownLines,
} from "@carlnotes/contracts/inspectionFindings"
import { FINDING_TYPE_SUBJECTS, INSPECTION_KIND_NAMES } from "@carlnotes/contracts/inspections"
import type { PodcastEpisode, PodcastEpisodeChapter } from "@carlnotes/contracts/podcast"
import { toTopicSlug } from "@carlnotes/contracts/seo"
import { type TopicKindFields, toTopicKindDefinition } from "@carlnotes/contracts/topicKinds"
import type { DashboardChoice } from "./dashboardCharts"
import { toInspectionFindingStatusLabel } from "./inspectionFindingFilters"
import { toInspectionSubject, toInspectionSubjectName } from "./inspectionReportCard"

export {
	DEFAULT_FINDING_STATUS_FILTERS,
	FINDING_STATUS_FILTER_CHOICES,
	type InspectionFindingStatusFilter,
	OPEN_FINDING_STATUS_FILTERS,
	toEmptyFilterLine,
	toFilterStatuses,
	toInspectionFindingStatusFiltersLabel,
	toToggledInspectionFindingStatusFilters,
} from "./inspectionFindingFilters"

/** Keep the same pencil action on a Topic and on each of its episodes. */
export function toTopicEditAction(
	topic: TopicKindFields,
	onSelect: (() => void) | null,
): { label: string; onSelect: () => void } | null {
	return onSelect && { label: toTopicKindDefinition(topic).editActionLabel, onSelect }
}

/** Name the existing editor after the saved Topic kind. */
export function toEditTopicTitle(topic: TopicKindFields | undefined): string {
	return topic ? toTopicKindDefinition(topic).editFormTitle : "Your new topic"
}

/**
 * Returns the line of a Topic's empty notes section for a reader who may not write: "No notes on this inspection yet."
 * on an inspection Topic, and "No notes on this topic yet." on any other.
 */
export function toTopicNotesEmptyText(topic: TopicKindFields): string {
	return `No notes on this ${toTopicKindDefinition(topic).topicNoun} yet.`
}

/**
 * Returns whether a topic page's slug reads as an inspection Topic's, whose name ends with its kind's name, then
 * "inspection" or not. Such a page shows the loading line while it loads, in place of a scan Topic's skeleton.
 */
// ponytail: a guess from the slug alone. a renamed inspection Topic shows the skeleton, and a scan Topic whose name
// ends the same shows the loading line. a topic page read of the kind alone if either matters
export function isInspectionTopicSlug(topicSlug: string | undefined): boolean {
	return inspectionKinds.some((inspectionKind) => {
		const kindSlug = toTopicSlug(INSPECTION_KIND_NAMES[inspectionKind])
		return Boolean(topicSlug?.endsWith(`-${kindSlug}`) || topicSlug?.endsWith(`-${kindSlug}-inspection`))
	})
}

// the line beside a finding whose file the latest Inspection left outside what it read, and beside one it first reported
export const NOT_INSPECTED_LABEL = "Not inspected"
const NEW_FINDING_LABEL = "New"

// the dismissal's reasons in customer copy
export const ISSUE_DISMISSAL_REASON_CHOICES: DashboardChoice<InspectionDismissalReason>[] = [
	{ value: "wontFix", label: "Won't fix" },
	{ value: "falsePositive", label: "False positive" },
]

// what a finding's row may offer: the Fix Prompt, mark fixed, dismiss, and restore
export type InspectionFindingAction = "fixPrompt" | "markFixed" | "dismiss" | "restore"

/**
 * Returns the actions a finding's row offers the user: the Fix Prompt and mark fixed and dismiss on an open or reopened
 * finding, and restore on one marked fixed or dismissed, each for whoever the page read says may take it. A finding an
 * Inspection confirmed fixed offers none.
 */
export function toInspectionFindingActions({
	status,
	canReadFixPrompts,
	canUpdateInspectionFindings,
}: {
	status: InspectionFindingStatus
	canReadFixPrompts: boolean
	canUpdateInspectionFindings: boolean
}): InspectionFindingAction[] {
	// an open or reopened finding offers its Fix Prompt and the two updates
	if (status === "open" || status === "reopened") {
		return [
			...(canReadFixPrompts ? (["fixPrompt"] as const) : []),
			...(canUpdateInspectionFindings ? (["markFixed", "dismiss"] as const) : []),
		]
	}

	// one marked fixed or dismissed offers its restore
	return (status === "fixedUnverified" || status === "dismissed") && canUpdateInspectionFindings ? ["restore"] : []
}

/**
 * Returns a finding's location as the row shows it: its file path and its line range, as "src/orders.ts, lines 12 to
 * 30".
 */
export function toInspectionFindingLocation({
	filePath,
	startLine,
	endLine,
}: Pick<InspectionFinding, "filePath" | "startLine" | "endLine">): string {
	return startLine === endLine ? `${filePath}, line ${startLine}` : `${filePath}, lines ${startLine} to ${endLine}`
}

/**
 * Returns the label of a finding's link to its code: its symbol name, or the file and the lines shown for top-level
 * code, which no symbol encloses.
 */
export function toInspectionFindingCodeLabel(
	finding: Pick<InspectionFinding, "symbolName" | "filePath" | "startLine" | "endLine" | "focusLine">,
): string {
	return finding.symbolName === MODULE_SYMBOL_NAME
		? toInspectionFindingLocation({ filePath: finding.filePath, ...toShownLines(finding) })
		: finding.symbolName
}

/**
 * Returns the texts after the host under an Inspection Finding's title: its status, then New if the latest Inspection
 * first reported it, then Not inspected if that Inspection left its file out.
 */
export function toInspectionFindingMetadataTexts(
	finding: Pick<InspectionFinding, "status" | "isNew" | "isUnverified" | "isNotInspected" | "proofTest">,
): string[] {
	return [
		toInspectionFindingStatusLabel(finding.status),
		...(finding.status === "fixed" && finding.proofTest?.coverage === "all" ? ["Proof test covers every case"] : []),
		...(finding.isNew ? [NEW_FINDING_LABEL] : []),
		...(finding.isUnverified ? ["Unverified"] : []),
		...(finding.isNotInspected ? [NOT_INSPECTED_LABEL] : []),
	]
}

/**
 * Returns whether a finding is open or reopened, which its row shows bold and the others muted.
 */
export function isActionableInspectionFinding(finding: Pick<InspectionFinding, "status">): boolean {
	return finding.status === "open" || finding.status === "reopened"
}

/**
 * Returns the chapter of a podcast episode that narrates an Inspection Finding, if one does.
 */
export function toInspectionFindingChapter(
	podcastEpisode: Pick<PodcastEpisode, "chapters"> | null | undefined,
	inspectionFindingId: string,
): PodcastEpisodeChapter | undefined {
	return podcastEpisode?.chapters.find((chapter) => chapter.inspectionFindingId === inspectionFindingId)
}

/** Omits the summary line when the latest inspection has no issues to count. */
export function toInspectionFindingCountsLine(counts: InspectionFindingCounts): string | undefined {
	return toInspectionFindingCountsText(counts, " · ") || undefined
}

/** Every issue popup puts the Filter labels between impact and the commit. */
export function toInspectionPopupMetadata(
	finding: Pick<
		InspectionFinding,
		| "status"
		| "isNew"
		| "isUnverified"
		| "isNotInspected"
		| "impact"
		| "subject"
		| "relatedSubjects"
		| "findingType"
		| "packageChange"
		| "proofTest"
	>,
): string[] {
	// Old reads have only a finding type. Use the stored subject when the inspector specified one.
	const subject =
		toInspectionSubject(finding.subject) ??
		(finding.findingType !== "unknown" ? FINDING_TYPE_SUBJECTS[finding.findingType] : undefined)
	const types = finding.packageChange?.packageChangeKinds ?? (subject ? [toInspectionSubjectName(subject)] : [])
	const relatedSubjectLabels =
		finding.relatedSubjects?.map((subject) => `Related to ${toInspectionSubjectName(subject)}`) ?? []
	return [
		...toInspectionFindingMetadataTexts(finding),
		INSPECTION_FINDING_IMPACT_NAMES[finding.impact],
		...types,
		...relatedSubjectLabels,
	]
}
