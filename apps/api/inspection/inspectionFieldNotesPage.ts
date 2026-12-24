// an inspection Topic's Binder as its Journal reads it: how many active field notes the reader may read, and a page
// of them newest first, each in the shape of a topic memory with the reader's own thumb
import {
	TOPIC_MEMORY_PAGE_SIZE,
	type TopicMemoriesPage,
	toTopicMemoryPageNumber,
} from "@carlnotes/contracts/topicMemories"
import { db } from "@carlnotes/db"
import { toActivatedAfterFilter } from "@carlnotes/db/contentFilters"
import { inspectionFieldNoteCorrection } from "@carlnotes/db/inspectionFieldNoteFeedback"
import {
	inspectionFieldNoteFeedback,
	inspectionFieldNotes,
	inspectionFindings,
	inspections,
} from "@carlnotes/db/schema/inspections"
import { podcastEpisodes } from "@carlnotes/db/schema/podcast"
import { topics } from "@carlnotes/db/schema/topics"
import {
	hasServerPlaceholder,
	restoreServerNames,
	type ServerNames,
	toSpokenServerNames,
} from "@carlnotes/pipeline/inspections/serverPlaceholders"
import { and, count, desc, eq, isNotNull, sql } from "drizzle-orm"

// the reader, null for a visitor, the inspection Topic, and the one-based page
type LoadInspectionFieldNotesPageOptions = { topicId: string; userId: string | null; page: number }

/**
 * Loads how many of an inspection Topic's active field notes the reader may read.
 */
export async function loadInspectionFieldNoteCount(topicId: string, userId: string | null): Promise<number> {
	const [countRow] = await db.select({ fieldNoteCount: count() }).from(toReadableFieldNotes(topicId, userId))
	return countRow?.fieldNoteCount ?? 0
}

/**
 * Loads one page of an inspection Topic's active field notes that the reader may read, newest first, each as a topic
 * memory: a fact, or a correction once a rater corrected it, with no date and no person, its first Inspection's start,
 * that Inspection's published podcast episode number, and the reader's own thumb and note. A page past the end reads
 * the last page.
 */
export async function loadInspectionFieldNotesPage({
	topicId,
	userId,
	page,
}: LoadInspectionFieldNotesPageOptions): Promise<Omit<TopicMemoriesPage, "canRate">> {
	// the count first, so a page past the end reads the last one
	const pageCount = Math.ceil((await loadInspectionFieldNoteCount(topicId, userId)) / TOPIC_MEMORY_PAGE_SIZE)
	if (pageCount === 0) {
		return { items: [], pageCount }
	}

	// the page's field notes, newest first
	const readableFieldNotes = toReadableFieldNotes(topicId, userId)
	const fieldNoteRows = await db
		.select()
		.from(readableFieldNotes)
		.orderBy(desc(readableFieldNotes.createdAt), desc(readableFieldNotes.id))
		.limit(TOPIC_MEMORY_PAGE_SIZE)
		.offset((toTopicMemoryPageNumber(page, pageCount) - 1) * TOPIC_MEMORY_PAGE_SIZE)

	// load the real names of private servers only for a page that holds a placeholder. most Topics have none
	const hasNoteWithPlaceholder = fieldNoteRows.some(({ text }) => hasServerPlaceholder(text))
	const serverNames = hasNoteWithPlaceholder ? await loadTopicServerNames(topicId) : null

	// each field note as a topic memory with the reader's own thumb. the text says "your private package server" for an
	// placeholder that no finding holds, such as one from the architecture
	const items = fieldNoteRows.map(
		({ id, text, correction, firstInspectionStartedAt, episodeNumber, rating, note }) => ({
			id,
			kind: correction === null ? ("fact" as const) : ("correction" as const),
			text: toSpokenServerNames(restoreServerNames(text, serverNames)),
			factDate: null,
			person: null,
			firstScanAt: firstInspectionStartedAt.toISOString(),
			episodeNumber,
			rating,
			note,
		}),
	)
	return { items, pageCount }
}

// the real name of each server placeholder in the Topic's findings. a reader of the Topic may read every finding
async function loadTopicServerNames(topicId: string): Promise<ServerNames> {
	const findingRows = await db
		.select({ serverNames: inspectionFindings.privateServerPlaceholders })
		.from(inspectionFindings)
		.where(and(eq(inspectionFindings.topicId, topicId), isNotNull(inspectionFindings.privateServerPlaceholders)))
	return Object.assign({}, ...findingRows.map(({ serverNames }) => serverNames))
}

// a Topic's active field notes that the reader may read, those whose first Inspection started after the reader's
// subscription to an invite Topic activated, each with its latest correction, that start, that Inspection's published
// podcast episode number, and the reader's own thumb and note. a field note whose first Inspection is gone uses the
// time the note was written
// biome-ignore lint/nursery/useExplicitReturnType: drizzle's subquery type is generated, and naming it here would break on an upgrade
function toReadableFieldNotes(topicId: string, userId: string | null) {
	const firstInspectionStartedAt = sql<Date>`coalesce(${inspections.startedAt}, ${inspectionFieldNotes.createdAt})`
	return db
		.select({
			id: inspectionFieldNotes.id,
			text: inspectionFieldNotes.text,
			correction: inspectionFieldNoteCorrection.as("correction"),
			createdAt: inspectionFieldNotes.createdAt,
			firstInspectionStartedAt: firstInspectionStartedAt
				.mapWith(inspections.startedAt)
				.as("first_inspection_started_at"),
			episodeNumber: podcastEpisodes.episodeNumber,
			rating: inspectionFieldNoteFeedback.rating,
			note: inspectionFieldNoteFeedback.note,
		})
		.from(inspectionFieldNotes)
		.innerJoin(topics, eq(topics.id, inspectionFieldNotes.topicId))
		.leftJoin(inspections, eq(inspections.id, inspectionFieldNotes.firstInspectionId))
		.leftJoin(
			podcastEpisodes,
			and(eq(podcastEpisodes.inspectionId, inspections.id), eq(podcastEpisodes.status, "published")),
		)
		.leftJoin(
			inspectionFieldNoteFeedback,
			userId
				? and(
						eq(inspectionFieldNoteFeedback.fieldNoteId, inspectionFieldNotes.id),
						eq(inspectionFieldNoteFeedback.userId, userId),
					)
				: sql`false`,
		)
		.where(
			and(
				eq(inspectionFieldNotes.topicId, topicId),
				eq(inspectionFieldNotes.status, "active"),
				toActivatedAfterFilter(userId, firstInspectionStartedAt),
			),
		)
		.as("readable_field_notes")
}
