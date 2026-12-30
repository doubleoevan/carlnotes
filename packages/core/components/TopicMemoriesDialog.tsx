import { fetchRepositoryTakeaways, rateRepositoryTakeaway } from "@carlnotes/client/topicMemoriesClient"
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

// Inspection Binders open on the Topic’s notes. Ordinary Topics keep their single list of takeaways.
export type JournalCopy = {
	isInspection?: boolean
	isInspecting?: boolean
	isEmptyRightAligned?: boolean
	buttonIcon: string
	buttonLabel: string
	title: string
	titleIcon?: string
	singularTitle: string
	entryName: string
	entriesName: string
	itemName: string
	itemsName: string
	ratingItemName?: string
	pagesLabel: string
	emptyLine: string
}
export const JOURNAL_COPY: JournalCopy = {
	buttonIcon: "📙",
	buttonLabel: "Journal",
	title: "Topic Takeaways 🧠",
	singularTitle: "Topic Takeaway 🧠",
	entryName: "entry",
	entriesName: "entries",
	itemName: "takeaway",
	itemsName: "takeaways",
	pagesLabel: "Takeaways pages",
	emptyLine: "Carl hasn’t written any takeaways yet. Check back after a brew.",
}
// Give Skill Topics their own Notebook labels while keeping the same Journal data and actions.
const SKILL_JOURNAL_COPY: JournalCopy = {
	...JOURNAL_COPY,
	buttonLabel: "Notebook",
	title: "Release notes",
	titleIcon: "💻",
	singularTitle: "Release note",
	entryName: "update",
	entriesName: "updates",
	itemName: "note",
	itemsName: "notes",
	ratingItemName: "release note",
	pagesLabel: "Release notes pages",
	emptyLine: "No release notes yet. Check back after the next update.",
}

/** Keep the history title, page controls and Journal wording together on both clients. */
export function toScanHistoryCopy(isSkillTopic: boolean) {
	return isSkillTopic
		? { title: "Checkpoints", journalCopy: SKILL_JOURNAL_COPY }
		: { title: "Brew diary", journalCopy: JOURNAL_COPY }
}

export const BINDER_COPY: JournalCopy = {
	...JOURNAL_COPY,
	buttonLabel: "Binder",
	isInspection: true,
	title: "Inspection checklist",
	singularTitle: "Inspection checklist",
	itemName: "inspection note",
	itemsName: "inspection notes",
	pagesLabel: "Inspection notes pages",
	emptyLine: "Nothing yet.",
}
/** Only an active inspection can still produce new notes. */
export function toInspectionBinderCopy(isInspecting: boolean): JournalCopy {
	return isInspecting ? { ...BINDER_COPY, isInspecting, emptyLine: "Still inspecting..." } : BINDER_COPY
}
const CODEBASE_COPY: JournalCopy = {
	isEmptyRightAligned: true,
	...JOURNAL_COPY,
	title: "Codebase checklist",
	singularTitle: "Codebase checklist",
	itemName: "codebase note",
	itemsName: "codebase notes",
	pagesLabel: "Codebase notes pages",
	emptyLine: "Nothing yet.",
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
	if (copy.isInspection) {
		return copy.buttonLabel
	}
	// name a single item in the singular
	const title = topicMemoryCount === 1 ? copy.singularTitle : copy.title
	return `${topicMemoryCount} ${title}`
}

/** Show the history counts for ordinary Topics, Skills and Inspections. */
export function toScanHistoryCounts(
	entryCount: number,
	topicMemoryCount = 0,
	copy: JournalCopy = JOURNAL_COPY,
): string {
	// The Inspection log counts the inspection notes for this Topic.
	if (copy.isInspection) {
		return `${topicMemoryCount} ${topicMemoryCount === 1 ? "note" : "notes"}`
	}
	// format each count in the singular when it is one
	const entries = `${entryCount} ${entryCount === 1 ? copy.entryName : copy.entriesName}`
	return `${entries} · ${topicMemoryCount} ${topicMemoryCount === 1 ? copy.itemName : copy.itemsName}`
}

/** Reads and renders the Journal content inside the web dialog or native sheet. */
export function TopicMemoriesDialog(journalProps: Parameters<typeof JournalEntries>[0]) {
	useVisitAction("visit_journal_opened", true, { kind: journalProps.copy?.isInspection ? "binder" : "journal" })
	const [selectedIndex, setSelectedIndex] = useState(0)
	const [tags, setTags] = useState(allCodebaseTags)
	const { NoteTabs, NoteFilter } = journalProps.elements
	if (!journalProps.copy?.isInspection) {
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
			labels={[journalProps.copy.title, CODEBASE_COPY.title]}
			selectedIndex={selectedIndex}
			onSelect={setSelectedIndex}
		>
			{selectedIndex === 0 ? (
				<JournalEntries key={journalProps.copy.isInspecting ? "running" : "inspection"} {...journalProps} />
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
						copy={showAll ? CODEBASE_COPY : { ...CODEBASE_COPY, emptyLine: "No codebase notes match these filters." }}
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
			<Message isRightAligned={copy.isEmptyRightAligned} isInspecting={copy.isInspecting}>
				{copy.emptyLine}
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
										itemName={copy.ratingItemName ?? copy.itemName}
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
