import { type InspectionKind, inspectionKinds, type UnknownCase } from "@carlnotes/contracts/enums"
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
import { CHANGELOG_TITLE, OPEN_MIC_TITLE } from "@carlnotes/contracts/topicPosts"
import type { TopicResponse } from "@carlnotes/contracts/topics"
import type { DashboardChoice } from "./dashboardCharts"
import { toInspectionFindingStatusLabel } from "./inspectionFindingFilters"
import { toInspectionSubject, toInspectionSubjectName } from "./inspectionReportCard"
import { REPOSITORY_ACTIONS_COPY } from "./inspectionRepositoryActions"
import { TOPIC_POST_LABELS } from "./topicPosts"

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

// a Topic's inspection kind as the page reads it, an unknown one included
type ShownInspectionKind = InspectionKind | UnknownCase

/**
 * Returns whether a Topic is an inspection Topic, which its page shows with its repository and its findings in place of
 * its Sources and its Scans. A kind this release does not know is still an inspection Topic.
 */
export function isInspectionTopic(
	topic: Pick<TopicResponse, "inspectionKind"> | null | undefined,
): topic is Pick<TopicResponse, "inspectionKind"> & { inspectionKind: ShownInspectionKind } {
	return topic?.inspectionKind != null
}

type TopicEditTarget = Pick<TopicResponse, "inspectionKind" | "packageSkill">
const EDIT_SKILL_LABEL = "Edit skill"

/** Open saved Skills and Inspections in their forms even before the first result is published. */
export function opensTopicEditFormDirectly(topic: TopicEditTarget): boolean {
	return isInspectionTopic(topic) || topic.packageSkill != null
}

/** Keep the same pencil action on a Topic and on each of its episodes. */
export function toTopicEditAction(
	topic: TopicEditTarget,
	onSelect: (() => void) | null,
): { label: string; onSelect: () => void } | null {
	if (!onSelect) {
		return null
	}
	// Choose the menu label from the saved Topic, independent of the latest episode.
	const label = isInspectionTopic(topic)
		? REPOSITORY_ACTIONS_COPY.editInspection
		: topic.packageSkill
			? EDIT_SKILL_LABEL
			: "Edit topic"
	return { label, onSelect }
}

/** Name the existing editor after the saved Topic kind. */
export function toEditTopicTitle(topic: TopicEditTarget | undefined): string {
	if (!topic) {
		return "Your new topic"
	}
	// Keep the Inspection title and use the exact menu label on a saved Skill.
	if (isInspectionTopic(topic)) {
		return "Edit your inspection"
	}
	return topic.packageSkill ? EDIT_SKILL_LABEL : "Edit your topic"
}

/**
 * Returns the words before a Topic's byline name: "Inspection by" on an inspection Topic and "Brewed by" on any other.
 */
export function toTopicBylineLabel(topic: Pick<TopicResponse, "inspectionKind">): string {
	return isInspectionTopic(topic) ? "Inspection by" : "Brewed by"
}

/**
 * Returns a Topic's notes section title: its inspection kind's notes on an inspection Topic, as "Performance Notes",
 * and "Tasting Notes" on any other. A kind this release does not know reads "Inspection Notes".
 */
export function toTopicNotesTitle(topic: Pick<TopicResponse, "inspectionKind"> | null | undefined): string {
	if (!isInspectionTopic(topic)) {
		return "Tasting Notes"
	}
	return topic.inspectionKind === "unknown"
		? "Inspection Notes"
		: `${INSPECTION_KIND_NAMES[topic.inspectionKind]} Notes`
}

/**
 * Returns an Inspection Finding's popup heading: its inspection kind's issue, as "Performance issue". A kind this
 * release does not know reads "Inspection issue".
 */
export function toInspectionIssueHeading(inspectionKind: ShownInspectionKind | null | undefined): string {
	return inspectionKind && inspectionKind !== "unknown"
		? `${INSPECTION_KIND_NAMES[inspectionKind]} issue`
		: "Inspection issue"
}

/**
 * Returns a Topic's Topic Posts section title: "Changelog 🚀" on an inspection Topic and "Open Mic 🎤" on any other.
 */
export function toTopicPostsTitle(topic: Pick<TopicResponse, "inspectionKind">): string {
	return isInspectionTopic(topic) ? CHANGELOG_TITLE : OPEN_MIC_TITLE
}

/**
 * Returns the line of a Topic's empty Topic Posts section: "No one posted yet." on an inspection Topic, and the Open
 * Mic's own line on any other.
 */
export function toTopicPostsEmptyText(topic: Pick<TopicResponse, "inspectionKind">): string {
	return isInspectionTopic(topic) ? "No one posted yet." : TOPIC_POST_LABELS.empty
}

/**
 * Returns the line of a Topic's empty notes section for a reader who may not write: "No notes on this inspection yet."
 * on an inspection Topic, and "No notes on this topic yet." on any other.
 */
export function toTopicNotesEmptyText(topic: Pick<TopicResponse, "inspectionKind">): string {
	return `No notes on this ${isInspectionTopic(topic) ? "inspection" : "topic"} yet.`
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

/**
 * Returns the label above a Topic's owner in its info: "Inspection by" on an inspection Topic and "Carl's Barista" on
 * any other.
 */
export function toTopicOwnerLabel(topic: Pick<TopicResponse, "inspectionKind">): string {
	return isInspectionTopic(topic) ? "Inspection by" : "Carl's Barista"
}

/**
 * Returns the title of a Topic's info popup: its inspection kind's inspection on an inspection Topic, as "Performance
 * inspection", and "Topic roast" on any other. A kind this release does not know reads "Inspection".
 */
export function toTopicInfoTitle(topic: Pick<TopicResponse, "inspectionKind"> | null | undefined): string {
	if (!isInspectionTopic(topic)) {
		return "Topic roast"
	}
	return topic.inspectionKind === "unknown" ? "Inspection" : `${INSPECTION_KIND_NAMES[topic.inspectionKind]} inspection`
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

// what a row calls an inspection Topic or its podcast episode, in place of Topic or Podcast
const INSPECTION_LABEL = "Inspection"

/**
 * Returns what a Topic's row calls it: Inspection for an inspection Topic, and Topic for any other.
 */
export function toTopicKindLabel(inspectionKind: InspectionKind | null | undefined, skill?: unknown): string {
	if (skill) {
		return "Skill"
	}
	return inspectionKind ? INSPECTION_LABEL : "Topic"
}

/**
 * Returns what a podcast episode's row calls it: Inspection for an inspection Topic's, and Podcast for any other.
 */
export function toPodcastEpisodeKindLabel(inspectionKind: InspectionKind | null | undefined, skill?: unknown): string {
	if (skill) {
		return "Skill"
	}
	return inspectionKind ? INSPECTION_LABEL : "Podcast"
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
 * Returns an Inspection Finding's title as its row and popup read it: the few plain words a model wrote for it, or its
 * mechanism until then.
 */
export function toInspectionFindingTitle(finding: Pick<InspectionFinding, "title" | "mechanism">): string {
	return finding.title ?? finding.mechanism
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
