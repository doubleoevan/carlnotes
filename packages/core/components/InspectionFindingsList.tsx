import { type InspectionPackageChange, packageChangeKinds } from "@carlnotes/contracts/inspectionPackageChanges"
import {
	actionableInspectionFindingStatuses,
	INSPECTION_KINDS,
	type InspectionFinding,
	type InspectionIssueType,
	toFileName,
} from "@carlnotes/contracts/inspections"
import type { PodcastEpisode, PodcastEpisodeChapter } from "@carlnotes/contracts/podcast"
import { toHostWithoutWww } from "@carlnotes/contracts/seo"
import type { TopicResponse } from "@carlnotes/contracts/topics"
import type { ComponentType, ReactNode } from "react"
import type { InspectionFindingsState } from "../hooks/useInspectionFindings"
import { INSPECTION_REPORT_CARD_COPY, toInspectionSubjectName } from "../lib/inspectionReportCard"
import {
	FINDING_STATUS_FILTER_CHOICES,
	isActionableInspectionFinding,
	toEmptyFilterLine,
	toInspectionFindingChapter,
	toInspectionFindingCountsLine,
	toInspectionFindingMetadataTexts,
	toInspectionFindingStatusFiltersLabel,
	toInspectionFindingTitle,
	toInspectionIssueHeading,
} from "../lib/inspectionTopicPage"
import type { FixPromptExportScope } from "./FixPromptButton"
import type { InspectionFilterProps } from "./InspectionFilter"
import {
	InspectionFindingInfo,
	type InspectionFindingInfoElements,
	type RenderFixPrompt,
} from "./InspectionFindingInfo"
import type { InspectionLogElements } from "./InspectionLog"
import { useIsInspectionFindingChapterPlaying } from "./PodcastEpisodePill"

// each app's section with what goes under its card, top row with its start at the left, its line beside the start that
// drops under it on a narrow screen, and its end at the right, the tag of the subject shown with its button that shows
// every subject, text, page numbers, and loading line, each finding's row that opens its popup, and the popup's elements
export type InspectionFindingsListElements = {
	Section: ComponentType<{ title: string; children: ReactNode; after?: ReactNode }>
	TopRow: ComponentType<{ start: ReactNode; line?: string; end?: ReactNode }>
	SubjectTag: ComponentType<{ label: string; clearLabel: string; onClear: () => void }>
	// the status menu: its button with search's filter icon, which reads out the checked choices, and the choices, any of
	// which may be checked, which stays open as each one is checked or unchecked, as search's filters do
	MultiSelect: ComponentType<InspectionFilterProps>
	Text: ComponentType<{ text: string; tone: "muted" | "error" }>
	// the page numbers under the card, as the Audit log's
	Pagination: InspectionLogElements["Pagination"]
	Loading: ComponentType
	// one finding's row: its number in the list, whether it is the page's first, its title, bold while open and muted
	// after, highlighted while its chapter plays, the line under it, and the popup it opens under its heading
	Row: ComponentType<{
		rank: number
		isFirst: boolean
		title: string
		isMuted: boolean
		isHighlighted: boolean
		metadata: ReactNode
		heading: string
		info: ReactNode
	}>
	info: InspectionFindingInfoElements
}

// the words of the list's controls
const FINDINGS_LIST_COPY = {
	title: "Issues",
	filterLabel: "Show issues",
	filterButtonLabel: "Filter",
	sortLabel: "Sort",
	paginationLabel: "Issue pages",
} as const

// the selected label also names the current order for screen readers
const ISSUE_SORT_LABELS = { rank: "Impact", recent: "Newest" }
const ISSUE_SORT_CHOICES: InspectionFilterProps["choices"] = [
	{ value: "rank", label: ISSUE_SORT_LABELS.rank, sortIcon: "🚀" },
	{ value: "recent", label: ISSUE_SORT_LABELS.recent, sortIcon: "clock" },
]

// the inspection kind each popup's heading names, what the reader may do, the podcast episode whose chapters narrate
// the findings with each app's pills for a chapter, and each app's Fix Prompt
type FindingRowOptions = {
	inspectionKind: TopicResponse["inspectionKind"]
	canRate: boolean
	canReadFixPrompts: boolean
	canUpdateInspectionFindings: boolean
	podcastEpisode?: PodcastEpisode | null
	renderChapterPill?: (podcastEpisode: PodcastEpisode, chapter: PodcastEpisodeChapter) => ReactNode
	renderFixPrompt?: RenderFixPrompt
}

// each app's export of every open issue, whatever the list's filter shows, of the subject shown, every subject if none
export type RenderFixPromptExport = (exportScope: FixPromptExportScope) => ReactNode

/**
 * An inspection Topic's findings: the status menu's Filter button at the card's top left with the latest Inspection's
 * counts beside it, the export or the report button at its top right, and each finding as a row like a Topic finding's,
 * with its title, its file, its status, and the pills of the chapter that narrates it. A row opens the finding's popup. The findings show ten
 * to a page, numbered across the pages, with the page numbers under the card. The export of the open issues shows if the app gives it, for
 * whoever may read Fix Prompts while the filter shows a finding, and the page gives the report button in its place.
 */
export function InspectionFindingsList({
	findingsState,
	renderFixPromptExport,
	reportButton,
	elements,
	...findingRowOptions
}: FindingRowOptions & {
	findingsState: InspectionFindingsState
	renderFixPromptExport?: RenderFixPromptExport
	reportButton?: ReactNode
	elements: InspectionFindingsListElements
}) {
	const { Section, TopRow, SubjectTag, MultiSelect, Text, Pagination, Loading } = elements
	const { filters, subject, pageNumber, pageCount, findings, counts, isLoading, errorLine } = findingsState
	const { inspectionKind } = findingRowOptions
	const { issueTypes, statusLabel } = toIssueFilters(inspectionKind, findingsState)
	const selectedSort = findingsState.sort ?? "rank"
	const isExportShown = findingRowOptions.canReadFixPrompts && findings.length > 0

	// the number of the page's first finding, counted across the pages
	const issues = toIssueRows(findingsState)
	const firstRank = (pageNumber - 1) * findingsState.pageSize + 1

	// check or uncheck a status filter the menu offers, which every choice is
	const handleFilterToggle = (value: string): void => {
		const filterChoice = FINDING_STATUS_FILTER_CHOICES.find((choice) => choice.value === value)
		if (filterChoice) {
			findingsState.toggleFilter(filterChoice.value)
		}
	}
	return (
		<Section
			title={FINDINGS_LIST_COPY.title}
			after={
				pageCount > 1 && (
					<Pagination
						label={FINDINGS_LIST_COPY.paginationLabel}
						pageNumber={pageNumber}
						pageCount={pageCount}
						onOpenPage={findingsState.openPage}
					/>
				)
			}
		>
			{/* the status menu at the card's top left with the latest Inspection's counts, and the export and the report
			    button at its top right */}
			<TopRow
				start={
					<>
						<MultiSelect
							label={FINDINGS_LIST_COPY.filterLabel}
							buttonLabel={FINDINGS_LIST_COPY.filterButtonLabel}
							valueLabel={statusLabel}
							issueTypes={issueTypes}
							values={filters}
							counts={findingsState.filterCounts ?? {}}
							choices={FINDING_STATUS_FILTER_CHOICES}
							onToggle={handleFilterToggle}
						/>

						<MultiSelect
							label={FINDINGS_LIST_COPY.sortLabel}
							buttonLabel={FINDINGS_LIST_COPY.sortLabel}
							valueLabel={ISSUE_SORT_LABELS[selectedSort]}
							values={[selectedSort]}
							choices={ISSUE_SORT_CHOICES}
							onToggle={(value) => findingsState.setSort?.(value === "recent" ? "recent" : "rank")}
						/>
					</>
				}
				line={counts ? toInspectionFindingCountsLine(counts) : undefined}
				end={
					<>
						{isExportShown &&
							renderFixPromptExport?.({
								statuses: actionableInspectionFindingStatuses,
								subject,
								isInspected: subject !== undefined,
							})}
						{reportButton}
					</>
				}
			/>
			{/* the subject the report card opened, with its button that shows every subject */}
			{subject && (
				<SubjectTag
					label={toInspectionSubjectName(subject)}
					clearLabel={INSPECTION_REPORT_CARD_COPY.clearSubjectLabel}
					onClear={() => findingsState.showSubject(undefined)}
				/>
			)}
			{errorLine && <Text tone="error" text={errorLine} />}

			{/* the first page loading, a filter with no finding, or the findings */}
			{isLoading && <Loading />}
			{!isLoading && issues.length === 0 && !errorLine && <Text tone="muted" text={toEmptyFilterLine(filters)} />}
			{issues.map(({ finding, packageChange }, index) => {
				// Keep evidence-only issues readable without offering a write against a made-up finding ID.
				const key =
					packageChange?.packageChangeActionId ??
					(packageChange
						? JSON.stringify([
								packageChange.packageName,
								packageChange.installedPackageVersion,
								packageChange.packageChangeSummary,
								packageChange.packageEvidenceUrl,
								packageChange.packageChangeReason,
							])
						: finding?.id)
				if (finding) {
					return (
						<InspectionFindingListRow
							key={key}
							rank={firstRank + index}
							isFirst={index === 0}
							finding={finding}
							packageChange={packageChange}
							findingsState={findingsState}
							elements={elements}
							{...findingRowOptions}
						/>
					)
				}
				if (!packageChange) {
					return null
				}
				const {
					Row,
					info: { Metadata },
				} = elements
				const href = toPackageSource(packageChange, findingsState)
				const host = toHostWithoutWww(href)
				const metadata = (
					<Metadata
						host={host}
						sourceName={packageChange.packageName}
						sourceHref={href}
						texts={["Open", ...packageChange.packageChangeKinds]}
					/>
				)
				return (
					<Row
						key={key}
						rank={firstRank + index}
						isFirst={index === 0}
						title={packageChange.packageChangeSummary}
						heading={toInspectionIssueHeading(inspectionKind)}
						isMuted={false}
						isHighlighted={false}
						metadata={metadata}
						info={
							<InspectionFindingInfo
								packageChange={packageChange}
								href={href}
								snapshot={findingsState.packageInspectionSnapshot}
								elements={elements.info}
							/>
						}
					/>
				)
			})}
		</Section>
	)
}

// one finding's row: its title, its host and status with its chapter's pills, highlighted while the chapter plays,
// and its popup
function InspectionFindingListRow({
	packageChange,
	rank,
	isFirst,
	finding,
	findingsState,
	elements: { Row, info: infoElements },
	inspectionKind,
	podcastEpisode,
	renderChapterPill,
	...infoOptions
}: FindingRowOptions & {
	packageChange?: InspectionPackageChange
	rank: number
	isFirst: boolean
	finding: InspectionFinding
	findingsState: InspectionFindingsState
	elements: InspectionFindingsListElements
}) {
	// the chapter that narrates the finding, its pills, and whether it plays
	const packageSource = packageChange
		? { name: packageChange.packageName, href: toPackageSource(packageChange, findingsState) }
		: undefined
	const chapter = toInspectionFindingChapter(podcastEpisode, finding.id)
	const chapterPill = podcastEpisode && chapter && renderChapterPill?.(podcastEpisode, chapter)
	const isChapterPlaying = useIsInspectionFindingChapterPlaying(podcastEpisode, finding.id)
	return (
		<Row
			rank={rank}
			isFirst={isFirst}
			title={packageChange?.packageChangeSummary ?? toInspectionFindingTitle(finding)}
			isMuted={!isActionableInspectionFinding(finding)}
			isHighlighted={isChapterPlaying}
			heading={toInspectionIssueHeading(inspectionKind)}
			metadata={
				<>
					<infoElements.Metadata
						host={toHostWithoutWww(packageSource?.href ?? finding.permalink)}
						sourceHref={packageSource?.href}
						sourceName={packageChange?.packageName ?? toFileName(finding.filePath)}
						texts={toInspectionFindingMetadataTexts(finding)}
					/>
					{chapterPill}
				</>
			}
			info={
				<InspectionFindingInfo
					finding={packageChange ? { ...finding, packageChange } : finding}
					isUpdating={findingsState.updatingFindingId === finding.id}
					errorLine={findingsState.errorLine}
					chapterPill={chapterPill}
					onUpdate={(findingUpdate) => void findingsState.updateFinding(finding.id, findingUpdate)}
					onRate={(rating, note) => void findingsState.rateFinding(finding, rating, note)}
					elements={infoElements}
					{...infoOptions}
				/>
			}
		/>
	)
}

// Both menus retain status selections. A report link starts with just the type the reader opened.
function toIssueFilters(
	kind: FindingRowOptions["inspectionKind"],
	state: InspectionFindingsState,
): { issueTypes?: InspectionFilterProps["issueTypes"]; statusLabel: string } {
	const statusLabel = toInspectionFindingStatusFiltersLabel(state.filters)
	const choices: { value: InspectionIssueType; label: string }[] =
		kind === "upgrades"
			? packageChangeKinds.map((value) => ({ value, label: value }))
			: kind === "quality" || kind === "performance"
				? INSPECTION_KINDS[kind].subjects.map((value) => ({ value, label: toInspectionSubjectName(value) }))
				: []
	if (!choices.length) {
		return { statusLabel }
	}
	const selected = state.subject && kind !== "upgrades" ? [state.subject] : (state.issueTypes ?? [])
	const labels = choices.filter((choice) => selected.includes(choice.value)).map((choice) => choice.label)
	return {
		statusLabel: [statusLabel, ...labels].join(", "),
		issueTypes: {
			choices,
			selected,
			onToggle: (value) => {
				// All checked and none checked both restore the unrestricted list, just like status.
				const all = choices.map((choice) => choice.value)
				const current = selected.length ? selected : all
				const next = all.filter((type) => current.includes(type) !== (type === value))
				state.setIssueTypes?.(next.length === all.length ? [] : next)
			},
		},
	}
}

// Each package action gets its own row. Findings without current package evidence keep their original row.
function toIssueRows(
	findingsState: InspectionFindingsState,
): { finding?: InspectionFinding; packageChange?: InspectionPackageChange }[] {
	const { findings } = findingsState
	const packageChanges = findingsState.inspectionPackageChanges ?? []
	const issues: { finding?: InspectionFinding; packageChange?: InspectionPackageChange }[] = []
	for (const finding of findings) {
		const linked = packageChanges.filter((packageChange) => packageChange.inspectionFindingId === finding.id)
		if (linked.length) {
			for (const packageChange of linked) {
				issues.push({ finding, packageChange })
			}
		} else {
			issues.push({ finding })
		}
	}
	for (const packageChange of packageChanges) {
		if (!packageChange.inspectionFindingId) {
			issues.push({ packageChange })
		}
	}

	return issues
}

// Older reports retain the release URL or the inspected repository's pinned manifest.
function toPackageSource(packageChange: InspectionPackageChange, state: InspectionFindingsState): string {
	const upstream = /^https:\/\/github\.com\/[a-z0-9_.-]+\/[a-z0-9_.-]+(?=\/|$)/i.exec(
		packageChange.packageRepositoryUrl ?? packageChange.packageEvidenceUrl,
	)
	if (upstream) {
		return upstream[0]
	}
	const snapshot = state.packageInspectionSnapshot
	const workspace = packageChange.declaringWorkspacePaths[0]
	if (snapshot?.repository && snapshot.commitSha && workspace) {
		const { githubOwner, githubName } = snapshot.repository
		const directory = workspace === "." ? "" : `${workspace.split("/").map(encodeURIComponent).join("/")}/`
		return `https://github.com/${githubOwner}/${githubName}/blob/${snapshot.commitSha}/${directory}package.json`
	}
	return packageChange.packageEvidenceUrl
}
