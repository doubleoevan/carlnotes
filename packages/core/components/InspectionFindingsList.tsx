import {
	actionableInspectionFindingStatuses,
	INSPECTION_KINDS,
	type InspectionFinding,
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
const ISSUE_SORT_LABELS = { rank: "Severe", recent: "Recent" }
const ISSUE_SORT_CHOICES = Object.entries(ISSUE_SORT_LABELS).map(([value, label]) => ({ value, label }))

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
	const selectedSort = findingsState.sort ?? "rank"
	const isExportShown = findingRowOptions.canReadFixPrompts && findings.length > 0

	// the number of the page's first finding, counted across the pages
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
							valueLabel={toInspectionFindingStatusFiltersLabel(filters)}
							values={filters}
							choices={FINDING_STATUS_FILTER_CHOICES}
							onToggle={handleFilterToggle}
						/>
						{findingRowOptions.inspectionKind === "quality" && (
							<>
								<MultiSelect
									label={FINDINGS_LIST_COPY.sortLabel}
									buttonLabel={FINDINGS_LIST_COPY.sortLabel}
									valueLabel={ISSUE_SORT_LABELS[selectedSort]}
									values={[selectedSort]}
									choices={ISSUE_SORT_CHOICES}
									onToggle={(value) => findingsState.setSort?.(value === "recent" ? "recent" : "rank")}
								/>
								<MultiSelect
									label="Subject"
									buttonLabel="Subject"
									valueLabel={subject ? toInspectionSubjectName(subject) : "All subjects"}
									values={subject ? [subject] : []}
									choices={INSPECTION_KINDS.quality.subjects.map((value) => ({
										value,
										label: toInspectionSubjectName(value),
									}))}
									onToggle={(value) =>
										findingsState.showSubject(
											INSPECTION_KINDS.quality.subjects.find(
												(candidateSubject) => candidateSubject === value && candidateSubject !== subject,
											),
											"filter",
										)
									}
								/>
							</>
						)}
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
			{!isLoading && findings.length === 0 && !errorLine && <Text tone="muted" text={toEmptyFilterLine(filters)} />}
			{findings.map((finding, index) => (
				<InspectionFindingListRow
					key={finding.id}
					rank={firstRank + index}
					isFirst={index === 0}
					finding={finding}
					findingsState={findingsState}
					elements={elements}
					{...findingRowOptions}
				/>
			))}
		</Section>
	)
}

// one finding's row: its title, its host and status with its chapter's pills, highlighted while the chapter plays,
// and its popup
function InspectionFindingListRow({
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
	rank: number
	isFirst: boolean
	finding: InspectionFinding
	findingsState: InspectionFindingsState
	elements: InspectionFindingsListElements
}) {
	// the chapter that narrates the finding, its pills, and whether it plays
	const chapter = toInspectionFindingChapter(podcastEpisode, finding.id)
	const chapterPill = podcastEpisode && chapter && renderChapterPill?.(podcastEpisode, chapter)
	const isChapterPlaying = useIsInspectionFindingChapterPlaying(podcastEpisode, finding.id)
	return (
		<Row
			rank={rank}
			isFirst={isFirst}
			title={toInspectionFindingTitle(finding)}
			isMuted={!isActionableInspectionFinding(finding)}
			isHighlighted={isChapterPlaying}
			heading={toInspectionIssueHeading(inspectionKind)}
			metadata={
				<>
					<infoElements.Metadata
						host={toHostWithoutWww(finding.permalink)}
						sourceName={toFileName(finding.filePath)}
						texts={toInspectionFindingMetadataTexts(finding)}
					/>
					{chapterPill}
				</>
			}
			info={
				<InspectionFindingInfo
					finding={finding}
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
