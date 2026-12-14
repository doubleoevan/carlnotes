// an inspection Topic's page, the same on the web and in the app: the label of its inspection kind, its byline and notes
// section titles, its repository line and the stage of an Inspection under way, the findings list's status labels,
// filter, and dismissal reasons, and which actions each finding offers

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
import type { InspectionRepositoryLineData } from "@carlnotes/contracts/inspectionRepositories"
import { FINDING_TYPE_SUBJECTS, INSPECTION_KIND_NAMES, ROOT_MODULE_PATH } from "@carlnotes/contracts/inspections"
import type { PodcastEpisode, PodcastEpisodeChapter } from "@carlnotes/contracts/podcast"
import { toTopicSlug } from "@carlnotes/contracts/seo"
import { CHANGELOG_TITLE, OPEN_MIC_TITLE } from "@carlnotes/contracts/topicPosts"
import type { TopicDetails, TopicResponse } from "@carlnotes/contracts/topics"
import type { DashboardChoice } from "./dashboardCharts"
import { toInspectionFindingStatusLabel } from "./inspectionFindingFilters"
import { toInspectionSubject, toInspectionSubjectName } from "./inspectionReportCard"
import { TOPIC_POST_LABELS } from "./topicPosts"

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

/**
 * Returns the actions menu's calls that open a topic's edit form: Edit inspection for an inspection Topic, whose form
 * holds its workspaces too, and Edit topic for any other. Each is null if the menu does not offer it.
 */
export function toTopicEditFormCalls(
	topic: Pick<TopicResponse, "inspectionKind">,
	onEditTopicForm: (() => void) | null,
): { onEditTopic: (() => void) | null; onEditInspection: (() => void) | null } {
	const isInspection = isInspectionTopic(topic)
	return { onEditTopic: isInspection ? null : onEditTopicForm, onEditInspection: isInspection ? onEditTopicForm : null }
}

/**
 * Returns the edit form's title: Edit your inspection for an inspection Topic, Edit your topic for any other, and Your
 * new topic before the topic is saved.
 */
export function toEditTopicTitle(topic: Pick<TopicResponse, "inspectionKind"> | undefined): string {
	if (!topic) {
		return "Your new topic"
	}
	return isInspectionTopic(topic) ? "Edit your inspection" : "Edit your topic"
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
 * Returns an inspection Topic's repository line if its read holds one. A feed's Topic holds none.
 */
export function toInspectionRepositoryLine(topic: TopicDetails | TopicResponse): InspectionRepositoryLineData | null {
	return "inspectionRepository" in topic ? (topic.inspectionRepository ?? null) : null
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

/**
 * The Clipboard card's copy: its title, which takes the place of the Topic roast and Artisanal Blend cards on an
 * inspection Topic's page, and the line of an Inspection Repository whose Inspections read the whole repository.
 */
export const INSPECTION_CLIPBOARD_COPY = { title: "Clipboard", wholeRepositoryLine: "Whole repository" } as const

/**
 * Returns the Clipboard card's workspaces section: its label with the picked workspaces out of the repository's, as
 * "Workspaces · 2 of 5", and their paths, or none if each Inspection reads the whole repository, which picks every
 * workspace. A repository line with no workspace count yet leaves the total out, and one from an api older than the
 * module paths, or no repository line, has no section.
 */
export function toClipboardWorkspaces(
	inspectionRepository: Pick<InspectionRepositoryLineData, "modulePaths" | "moduleCount"> | null | undefined,
): { label: string; paths: string[] } | null {
	if (inspectionRepository?.modulePaths === undefined) {
		return null
	}
	// a pick of none reads the whole repository
	const paths = inspectionRepository.modulePaths ?? []
	const { moduleCount } = inspectionRepository
	if (moduleCount === null || moduleCount === undefined) {
		return { label: paths.length > 0 ? `Workspaces · ${paths.length}` : "Workspaces", paths }
	}
	return { label: `Workspaces · ${paths.length > 0 ? paths.length : moduleCount} of ${moduleCount}`, paths }
}

/**
 * Returns an inspection Topic's repository line with the workspaces that a podcast episode's Inspection read, so the
 * podcast episode's page counts its own workspaces. An api older than the field keeps the Topic's.
 */
export function toPodcastEpisodeRepositoryLine(
	inspectionRepository: InspectionRepositoryLineData,
	podcastEpisode: Pick<PodcastEpisode, "inspectionModulePaths">,
): InspectionRepositoryLineData {
	const { inspectionModulePaths } = podcastEpisode
	return inspectionModulePaths === undefined
		? inspectionRepository
		: { ...inspectionRepository, modulePaths: inspectionModulePaths }
}

// a commit as a link shows it: its SHA at 7 characters, its url on GitHub, and the first line of its message, which the
// web shows as a tooltip, null if GitHub did not return it
export type RepositoryCommit = { label: string; url: string; subject: string | null }

// Each explanation describes a decision already made by the server.
const READ_REASON: Record<string, string> = {
	owner: "You asked Carl to read the full selection again.",
	selection: "The selected workspaces changed.",
	baseline: "Carl couldn’t verify the last inspection against this commit.",
	model: "The inspection model changed.",
	age: "The last full read was at least 90 days ago.",
	change: "More than 30% of the selection changed.",
	coverage: "Following this change requires a wider read.",
}

export function inspectionReadReason(reasons?: string[] | null): string | undefined {
	return reasons?.map((key) => (Object.hasOwn(READ_REASON, key) ? READ_REASON[key] : undefined)).find(Boolean)
}
export function toInspectionReadLabel(read: {
	readMode?: "full" | "incremental"
	readReasons?: string[] | null
	baseCommitSha?: string | null
}): string {
	// Show an incomplete read before its requested mode.
	if (read.readReasons?.includes("incomplete")) {
		return "Partial read"
	}
	// the read's mode, with the base commit of an incremental read
	const mode =
		read.readMode === "incremental"
			? read.baseCommitSha
				? `Incremental read from ${read.baseCommitSha.slice(0, 7)}`
				: "Incremental read"
			: "Full read"
	// the mode with the read's first known reason
	const reason = inspectionReadReason(read.readReasons)
	return reason ? `${mode} · ${reason}` : mode
}

/**
 * Returns the repository line's parts: the repository's name, its GitHub url, the url of its files at the commit of its
 * last Inspection, or at the default branch before the first Inspection pins one, and that commit at 7 characters with
 * its url and subject, null before the first Inspection pins it.
 */
export function toRepositoryLineParts({
	githubOwner,
	githubName,
	commitSha,
	commitSubject,
}: Pick<InspectionRepositoryLineData, "githubOwner" | "githubName" | "commitSha" | "commitSubject">): {
	repositoryName: string
	repositoryUrl: string
	treeUrl: string
	commit: RepositoryCommit | null
} {
	// the repository's url, its files at the pinned commit or the default branch, and the commit linked under it
	const repositoryUrl = `https://github.com/${githubOwner}/${githubName}`
	const treeUrl = `${repositoryUrl}/tree/${commitSha ?? "HEAD"}`
	const commit = commitSha
		? { label: commitSha.slice(0, 7), url: `${repositoryUrl}/commit/${commitSha}`, subject: commitSubject ?? null }
		: null
	return { repositoryName: `${githubOwner}/${githubName}`, repositoryUrl, treeUrl, commit }
}

/**
 * Returns a workspace's url on GitHub under the repository's files at a commit: the files themselves for the root files,
 * and the workspace's folder for any other.
 */
export function toWorkspaceUrl(treeUrl: string, modulePath: string): string {
	return modulePath === ROOT_MODULE_PATH
		? treeUrl
		: `${treeUrl}/${modulePath.split("/").map(encodeURIComponent).join("/")}`
}

// a GitHub permalink's owner and repository name, before its blob path
const GITHUB_PERMALINK_PATTERN = /^https:\/\/github\.com\/([^/]+)\/([^/]+)\/blob\//

// the GitHub repository a finding's permalink opens, or null for a permalink outside GitHub
export function toPermalinkRepository(permalink: string): { githubOwner: string; githubName: string } | null {
	const [, githubOwner, githubName] = GITHUB_PERMALINK_PATTERN.exec(permalink) ?? []
	return githubOwner && githubName ? { githubOwner, githubName } : null
}

/**
 * Returns the commit where a finding was last seen at 7 characters, linked to that commit on GitHub with its subject, or
 * null for a permalink outside GitHub.
 */
export function toInspectionFindingCommit({
	permalink,
	lastSeenCommitSha,
	lastSeenCommitSubject,
}: Pick<InspectionFinding, "permalink" | "lastSeenCommitSha" | "lastSeenCommitSubject">): RepositoryCommit | null {
	const repository = toPermalinkRepository(permalink)
	const commit = { commitSha: lastSeenCommitSha, commitSubject: lastSeenCommitSubject }
	return repository ? toRepositoryLineParts({ ...repository, ...commit }).commit : null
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
export function toTopicKindLabel(inspectionKind: InspectionKind | null | undefined): string {
	return inspectionKind ? INSPECTION_LABEL : "Topic"
}

/**
 * Returns what a podcast episode's row calls it: Inspection for an inspection Topic's, and Podcast for any other.
 */
export function toPodcastEpisodeKindLabel(inspectionKind: InspectionKind | null | undefined): string {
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
	finding: Pick<InspectionFinding, "status" | "isNew" | "isNotInspected">,
): string[] {
	return [
		toInspectionFindingStatusLabel(finding.status),
		...(finding.isNew ? [NEW_FINDING_LABEL] : []),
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
		"status" | "isNew" | "isNotInspected" | "impact" | "subject" | "findingType" | "packageChange"
	>,
): string[] {
	// Old reads have only a finding type. Use the stored subject when the inspector specified one.
	const subject =
		toInspectionSubject(finding.subject) ??
		(finding.findingType !== "unknown" ? FINDING_TYPE_SUBJECTS[finding.findingType] : undefined)
	const types = finding.packageChange?.packageChangeKinds ?? (subject ? [toInspectionSubjectName(subject)] : [])
	return [...toInspectionFindingMetadataTexts(finding), INSPECTION_FINDING_IMPACT_NAMES[finding.impact], ...types]
}
