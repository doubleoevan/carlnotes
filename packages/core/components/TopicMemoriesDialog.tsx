import { fetchRepositoryTakeaways, rateRepositoryTakeaway } from "@carlnotes/client/topicMemoriesClient"
import { BINDER_COPY, JOURNAL_COPY, type JournalCopy } from "@carlnotes/contracts/journalCopy"
import {
	type RepositoryTakeawayTag,
	TOPIC_MEMORY_NOTE_LIMIT,
	TOPIC_MEMORY_PAGE_SIZE,
	type TopicMemory,
	type TopicMemoryFeedback,
	toTopicMemoryDisplayText,
} from "@carlnotes/contracts/topicMemories"
import { type ComponentType, type ReactNode, useState } from "react"
import { type TopicMemoriesClient, useTopicMemories } from "../hooks/useTopicMemories"
import { useVisitAction, visitAction } from "../lib/visitActions"
import type { InspectionFilterProps } from "./InspectionFilter"
import type { Rating } from "./RatingThumbs"
import { type RatingWithFeedbackProps, toRatingFeedback } from "./RatingWithFeedback"

/** Only an active inspection can still produce new notes. */
export function toInspectionBinderCopy(isInspectionRunning: boolean): JournalCopy {
	return isInspectionRunning
		? { ...BINDER_COPY, isInspectionRunning, emptyJournalText: "Still inspecting..." }
		: BINDER_COPY
}
const CODEBASE_COPY: JournalCopy = {
	isEmptyTextRightAligned: true,
	...JOURNAL_COPY,
	journalTitle: "Codebase checklist",
	singularJournalTitle: "Codebase checklist",
	topicMemoryName: "codebase note",
	topicMemoriesName: "codebase notes",
	pagesLabel: "Codebase notes pages",
	emptyJournalText: "Nothing yet.",
}
const codebaseFilters: { value: RepositoryTakeawayTag; label: string }[] = [
	{ value: "performance", label: "Performance" },
	{ value: "product", label: "Product" },
	{ value: "upgrades", label: "Tech Stack" },
	{ value: "security", label: "Security" },
]
const allCodebaseTags = codebaseFilters.map((choice) => choice.value)
// the dialog's content uses the same slots for platform controls and announcements
export type TopicMemoriesDialogElements = {
	NoteTabs: ComponentType<{
		labels: readonly string[]
		selectedIndex: number
		onSelect: (index: number) => void
		children: ReactNode
	}>
	NoteFilter: ComponentType<InspectionFilterProps>
	List: ComponentType<{ children: ReactNode; isLoading: boolean }>
	Row: ComponentType<{ text: string; itemNumber: number; isLast: boolean; children?: ReactNode }>
	Skeleton: ComponentType<{ text?: string; itemNumber: number; isLast: boolean; canRate?: boolean }>
	Rating: ComponentType<RatingWithFeedbackProps>
	Message: ComponentType<{ children: string; isError?: boolean; isRightAligned?: boolean; isInspecting?: boolean }>
	Retry: ComponentType<{ onPress: () => void }>
	Pagination: ComponentType<{
		label: string
		pageNumber: number
		pageCount: number
		onOpenPage: (page: number) => void
	}>
}

/** Formats the visible total for the Journal heading on web and mobile. */
export function toTopicMemoriesTitle(topicMemoryCount = 0, copy: JournalCopy = JOURNAL_COPY): string {
	// The Inspection log’s count applies only to the first tab.
	if (copy.isInspectionJournal) {
		return copy.buttonLabel
	}
	// name a single item in the singular
	const title = topicMemoryCount === 1 ? copy.singularJournalTitle : copy.journalTitle
	return `${topicMemoryCount} ${title}`
}

/** Show the history counts for ordinary Topics, Skills and Inspections. */
export function toScanHistoryCounts(
	entryCount: number,
	topicMemoryCount = 0,
	copy: JournalCopy = JOURNAL_COPY,
): string {
	// The Inspection log counts the inspection notes for this Topic.
	if (copy.isInspectionJournal) {
		return `${topicMemoryCount} ${topicMemoryCount === 1 ? "note" : "notes"}`
	}
	// format each count in the singular when it is one
	const entryCountText = `${entryCount} ${entryCount === 1 ? copy.historyEntryName : copy.historyEntriesName}`
	return `${entryCountText} · ${topicMemoryCount} ${topicMemoryCount === 1 ? copy.topicMemoryName : copy.topicMemoriesName}`
}

/** Reads and renders the Journal content inside the web dialog or native sheet. */
export function TopicMemoriesDialog(journalProps: Parameters<typeof JournalEntries>[0]) {
	useVisitAction("visit_journal_opened", true, { kind: journalProps.copy?.isInspectionJournal ? "binder" : "journal" })
	const [selectedIndex, setSelectedIndex] = useState(0)
	const [tags, setTags] = useState(allCodebaseTags)
	const { NoteTabs, NoteFilter } = journalProps.elements
	if (!journalProps.copy?.isInspectionJournal) {
		return <JournalEntries {...journalProps} />
	}

	// Mount only the selected source. Its own query, pager and feedback must never carry over to the other tab.
	const showAll = tags.length === allCodebaseTags.length
	const source = `repository-journal-${tags.join(",")}`
	// Keep selections in menu order so the same choices share a cache key.
	function toggleTag(value: string): void {
		setTags((current) => {
			const selected = allCodebaseTags.filter((tag) => (tag === value ? !current.includes(tag) : current.includes(tag)))
			return selected.length ? selected : allCodebaseTags
		})
	}
	const client: TopicMemoriesClient = {
		source,
		read: (input) => fetchRepositoryTakeaways({ ...input, tag: showAll ? undefined : tags }),
		rate: rateRepositoryTakeaway,
	}
	return (
		<NoteTabs
			labels={[journalProps.copy.journalTitle, CODEBASE_COPY.journalTitle]}
			selectedIndex={selectedIndex}
			onSelect={setSelectedIndex}
		>
			{selectedIndex === 0 ? (
				<JournalEntries key={journalProps.copy.isInspectionRunning ? "running" : "inspection"} {...journalProps} />
			) : (
				<>
					<NoteFilter
						label="Filter codebase checklist"
						buttonLabel="Filter"
						valueLabel={codebaseFilters
							.filter((option) => tags.includes(option.value))
							.map((option) => option.label)
							.join(", ")}
						values={tags}
						choices={codebaseFilters}
						onToggle={toggleTag}
					/>
					<JournalEntries
						key={source}
						topicId={journalProps.topicId}
						userId={journalProps.userId}
						elements={journalProps.elements}
						copy={
							showAll ? CODEBASE_COPY : { ...CODEBASE_COPY, emptyJournalText: "No codebase notes match these filters." }
						}
						client={client}
					/>
				</>
			)}
		</NoteTabs>
	)
}

function JournalEntries({
	topicId,
	userId,
	elements,
	canRateTopicMemories,
	onTopicMemoryRemoved,
	client,
	copy = JOURNAL_COPY,
}: {
	topicId: string
	userId: string | null
	elements: TopicMemoriesDialogElements
	canRateTopicMemories?: boolean
	onTopicMemoryRemoved?: () => void
	client?: TopicMemoriesClient
	copy?: JournalCopy
}) {
	// read the open dialog's page and show any feedback errors
	const journal = useTopicMemories({ topicId, userId, onTopicMemoryRemoved, client })
	const { List, Row, Rating, Skeleton, Message, Retry, Pagination } = elements
	const { data, isPending, isPlaceholderData, isError, refetch } = journal.query
	const isLoading = isPending || isPlaceholderData
	const pageCount = data?.pageCount ?? 0
	const canShowLoadingFeedback = data?.canRate ?? canRateTopicMemories

	// a failed refresh keeps existing rows. a failed initial read offers a retry
	if (!data && !isLoading) {
		return <Retry onPress={() => void refetch()} />
	}
	if (!isLoading && pageCount === 0) {
		return (
			<Message isRightAligned={copy.isEmptyTextRightAligned} isInspecting={copy.isInspectionRunning}>
				{copy.emptyJournalText}
			</Message>
		)
	}
	// keep the old page's row heights and the pager while the next page loads
	const skeletons =
		data?.items.map(({ id, text, factDate }) => ({ id, text: toTopicMemoryDisplayText(text, factDate) })) ??
		Array.from({ length: TOPIC_MEMORY_PAGE_SIZE }, (_, index) => ({ id: String(index), text: undefined }))
	const firstItemNumber = ((data?.pageNumber ?? journal.pageNumber) - 1) * TOPIC_MEMORY_PAGE_SIZE + 1
	return (
		<>
			{/* show one page of topic memories or its loading shapes */}
			<List isLoading={isLoading}>
				{isLoading
					? skeletons.map(({ id, text }, index) => (
							<Skeleton
								key={id}
								text={text}
								itemNumber={firstItemNumber + index}
								isLast={index === skeletons.length - 1}
								canRate={canShowLoadingFeedback}
							/>
						))
					: data?.items.map((item, index) => (
							<Row
								key={item.id}
								text={toTopicMemoryDisplayText(item.text, item.factDate)}
								itemNumber={firstItemNumber + index}
								isLast={index === data.items.length - 1}
							>
								{data.canRate && (
									<TopicMemoryRating
										key={item.note ?? ""}
										item={item}
										isSaving={journal.isSaving}
										itemName={copy.ratedTopicMemoryName ?? copy.topicMemoryName}
										RatingControl={Rating}
										onRate={journal.handleRate}
									/>
								)}
							</Row>
						))}
			</List>
			{journal.hasSaveError && <Message isError>Carl couldn’t save that feedback. Try again.</Message>}
			{isError && <Retry onPress={() => void refetch()} />}
			{pageCount > 1 && (
				<Pagination
					label={copy.pagesLabel}
					pageNumber={journal.pageNumber}
					pageCount={pageCount}
					onOpenPage={(journalPageNumber) => {
						visitAction("visit_list_action", { action: "page", kind: "journal", page: journalPageNumber })
						journal.handleOpenPage(journalPageNumber)
					}}
				/>
			)}
		</>
	)
}

// keep each draft beside its own topic memory until the reader submits it
function TopicMemoryRating({
	item,
	isSaving,
	itemName,
	RatingControl,
	onRate,
}: {
	item: TopicMemory
	isSaving: boolean
	itemName: string
	RatingControl: ComponentType<RatingWithFeedbackProps>
	onRate: (item: TopicMemory, feedback: TopicMemoryFeedback) => void
}) {
	const [note, setNote] = useState(item.note ?? "")
	// pressing an already selected thumb saves an edit or clears the unchanged vote
	const handleRate = (rating: Rating): void => {
		onRate(item, toRatingFeedback({ rating: item.rating, pressed: rating, savedNote: item.note, note }))
	}
	return (
		<RatingControl
			label="Feedback for Carl (optional)"
			value={note}
			maxLength={TOPIC_MEMORY_NOTE_LIMIT}
			rating={item.rating}
			isDisabled={isSaving}
			isInputDisabled={isSaving}
			ariaLabelSuffix={` for ${itemName}: ${item.text}`}
			onChange={setNote}
			onRate={handleRate}
		/>
	)
}
