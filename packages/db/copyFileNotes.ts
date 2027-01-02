// copies an Inspection's file notes to its next owner, and deletes the links that an ended offer leaves without a use

import { DAY_MS } from "@carlnotes/contracts/time"
import {
	and,
	between,
	desc,
	eq,
	exists,
	gt,
	gte,
	inArray,
	isNotNull,
	isNull,
	max,
	ne,
	notExists,
	or,
	type SQL,
	sql,
} from "drizzle-orm"
import { type AnyPgColumn, alias } from "drizzle-orm/pg-core"
import { type DbHandle, type DbTransaction, db } from "./index"
import { deleteUnlinkedNotes, lockFileNotes, lockNotesByDigest, toVerifiedNotePayload } from "./inspectionFileNotes"
import { inspectionFileNotes as notes, inspectionFileNoteSources as sources } from "./schema/inspectionFileNotes"
import { inspectionRepositories as repositories } from "./schema/inspectionRepositories"
import { topicTransferOffers } from "./schema/topicTransfers"
import { isOpenTransferOffer } from "./topicTransfers"

// how many notes one transaction copies, and how many links one statement of the sweep deletes
const FILE_NOTE_BATCH_SIZE = 500
const NOTE_LINK_BATCH_SIZE = 10_000

// the Topics that get another owner, and the repository that their notes describe
export type FileNoteCopyOptions = {
	topicIds: string[]
	githubRepositoryId: number
	formerOwnerId: string
	nextOwnerId: string
}

// the next owner's notes and their links, beside the former owner's in the same query
const nextOwnerNotes = alias(notes, "copied_notes")
const nextOwnerNoteLinks = alias(sources, "copied_sources")

/**
 * Copies the file notes of these Topics to their next owner, 500 notes in each transaction.
 * It skips a note that has a copy, so a copy that stopped goes on with the next call.
 */
export async function copyFileNotes(copyOptions: FileNoteCopyOptions): Promise<void> {
	let lastInputDigest: string | null = ""
	while (lastInputDigest !== null) {
		const afterInputDigest: string = lastInputDigest
		lastInputDigest = await db.transaction((transaction) =>
			copyFileNoteBatch(transaction, { ...copyOptions, afterInputDigest }),
		)
	}
}

/**
 * Returns true if every file note of these Topics has a copy.
 * A note whose payload fails its own check never gets a copy, and doesn't count.
 */
export async function hasEveryNoteCopy(handle: DbHandle, copyOptions: FileNoteCopyOptions): Promise<boolean> {
	const uncopiedNoteRows = await loadUncopiedNotes(handle, { ...copyOptions, afterInputDigest: "" })
	return !uncopiedNoteRows.some((uncopiedNoteRow) => toVerifiedNotePayload(uncopiedNoteRow))
}

// copies the next batch of notes that have no copy
// returns the last note's digest if another batch can follow, and null after the last batch
async function copyFileNoteBatch(
	transaction: DbTransaction,
	copyOptions: FileNoteCopyOptions & { afterInputDigest: string },
): Promise<string | null> {
	// lock the next owner's notes of this repository, as an Inspection does before it claims a file
	const { topicIds, githubRepositoryId, nextOwnerId } = copyOptions
	await lockFileNotes(transaction, { ownerId: nextOwnerId, githubRepositoryId })

	// copy the notes
	const noteRows = await loadUncopiedNotes(transaction, copyOptions)
	const copiedNoteIdByNoteId = await saveNoteCopies(transaction, { noteRows, nextOwnerId })

	// link each copy to the newest snapshot of each Topic, with the same end date
	// a note has a link for every inspected commit, and the link of an older commit ends sooner. another Inspection of
	// the same commit moves the end date of its links
	if (copiedNoteIdByNoteId.size) {
		const copiedNoteIdsJson = JSON.stringify(Object.fromEntries(copiedNoteIdByNoteId))
		await transaction
			.insert(sources)
			.select(
				transaction
					.selectDistinctOn([sources.noteId, sources.topicId], {
						noteId: sql<string>`copied_note_ids.copied_note_id`.as("copied_note_id"),
						topicId: sources.topicId,
						snapshot: sources.snapshot,
						expiresAt: sources.expiresAt,
					})
					.from(sources)
					.innerJoin(
						sql`jsonb_each_text(${copiedNoteIdsJson}::jsonb) as copied_note_ids (note_id, copied_note_id)`,
						sql`copied_note_ids.note_id = ${sources.noteId}`,
					)
					.where(isUnexpiredNoteLink(topicIds))
					.orderBy(sources.noteId, sources.topicId, desc(sources.expiresAt)),
			)
			.onConflictDoUpdate({
				target: [sources.noteId, sources.topicId, sources.snapshot],
				set: { expiresAt: sql`excluded.expires_at` },
			})
	}
	return noteRows.length === FILE_NOTE_BATCH_SIZE ? (noteRows.at(-1)?.inputDigest ?? null) : null
}

// returns the next batch of notes that lack a copy for one of these Topics, in the order of their digests
function loadUncopiedNotes(
	handle: DbHandle,
	{
		topicIds,
		githubRepositoryId,
		formerOwnerId,
		nextOwnerId,
		afterInputDigest,
	}: FileNoteCopyOptions & { afterInputDigest: string },
): Promise<(typeof notes.$inferSelect)[]> {
	// each Topic's newest link to a note, which says how long the note is kept for the Topic
	const newestNoteLinks = handle
		.select({ topicId: sources.topicId, expiresAt: max(sources.expiresAt).as("newest_expires_at") })
		.from(sources)
		.where(and(eq(sources.noteId, notes.id), isUnexpiredNoteLink(topicIds)))
		.groupBy(sources.topicId)
		.as("newest_links")

	// a link has a copy if the next owner's complete note is kept for the same Topic for at least as long
	const copiedNoteLinkQuery = handle
		.select({ id: nextOwnerNoteLinks.noteId })
		.from(nextOwnerNoteLinks)
		.innerJoin(nextOwnerNotes, eq(nextOwnerNotes.id, nextOwnerNoteLinks.noteId))
		.where(
			and(
				eq(nextOwnerNotes.ownerId, nextOwnerId),
				eq(nextOwnerNotes.githubRepositoryId, githubRepositoryId),
				eq(nextOwnerNotes.inputDigest, notes.inputDigest),
				isNotNull(nextOwnerNotes.payload),
				eq(nextOwnerNoteLinks.topicId, newestNoteLinks.topicId),
				gte(nextOwnerNoteLinks.expiresAt, newestNoteLinks.expiresAt),
			),
		)

	// one batch of the former owner's complete notes with a newest link that has no copy
	return handle
		.select()
		.from(notes)
		.where(
			and(
				eq(notes.ownerId, formerOwnerId),
				eq(notes.githubRepositoryId, githubRepositoryId),
				gt(notes.inputDigest, afterInputDigest),
				isNotNull(notes.payload),
				exists(
					handle
						.select({ topicId: newestNoteLinks.topicId })
						.from(newestNoteLinks)
						.where(notExists(copiedNoteLinkQuery)),
				),
			),
		)
		.orderBy(notes.inputDigest)
		.limit(FILE_NOTE_BATCH_SIZE)
}

// returns the filter for the links of these Topics that haven't expired
function isUnexpiredNoteLink(topicIds: string[]): SQL | undefined {
	return and(inArray(sources.topicId, topicIds), gt(sources.expiresAt, new Date()))
}

// saves each note for the next owner, but keeps the next owner's own complete note about the same input
// returns the id of the next owner's note by the id of the former owner's note
async function saveNoteCopies(
	transaction: DbTransaction,
	{ noteRows, nextOwnerId }: { noteRows: (typeof notes.$inferSelect)[]; nextOwnerId: string },
): Promise<Map<string, string>> {
	const copiedNoteIdByNoteId = new Map<string, string>()
	const [firstNoteRow] = noteRows
	if (!firstNoteRow) {
		return copiedNoteIdByNoteId
	}

	// the next owner's own notes about the same inputs, for example of another Inspection of the same repository
	const nextOwnerNoteRowByDigest = await lockNotesByDigest(transaction, {
		ownerId: nextOwnerId,
		githubRepositoryId: firstNoteRow.githubRepositoryId,
		inputDigests: noteRows.map(({ inputDigest }) => inputDigest),
	})

	// give a copy its own id and a payload that names the next owner. skip a note that fails its own check
	const noteRowsToInsert: (typeof notes.$inferInsert)[] = []
	for (const noteRow of noteRows) {
		const notePayload = toVerifiedNotePayload(noteRow)
		if (!notePayload) {
			continue
		}

		// reuse the row that the next owner has for this input, or create a row
		const nextOwnerNoteRow = nextOwnerNoteRowByDigest.get(noteRow.inputDigest)
		const copiedNoteId = nextOwnerNoteRow?.id ?? crypto.randomUUID()
		copiedNoteIdByNoteId.set(noteRow.id, copiedNoteId)

		// keep the next owner's note if it is complete already
		if (nextOwnerNoteRow && toVerifiedNotePayload(nextOwnerNoteRow)) {
			continue
		}

		// the payload names its row and its owner
		const copiedPayload = { ...notePayload, id: copiedNoteId, owner: nextOwnerId }
		if (nextOwnerNoteRow) {
			await transaction.update(notes).set({ payload: copiedPayload }).where(eq(notes.id, copiedNoteId))
		} else {
			noteRowsToInsert.push({
				...noteRow,
				id: copiedNoteId,
				ownerId: nextOwnerId,
				generation: 1,
				payload: copiedPayload,
			})
		}
	}

	// write the new rows together
	if (noteRowsToInsert.length) {
		await transaction.insert(notes).values(noteRowsToInsert)
	}
	return copiedNoteIdByNoteId
}

/**
 * Deletes the links that nobody needs after an offer ended in the last day. These are a former owner's links after a
 * takeover, and the links of the copies if no takeover followed. An open offer keeps its copies.
 */
export async function deleteLeftoverNoteLinks(now: Date): Promise<void> {
	// the Topics whose offer ended in the last day, without the Topics that are offered again
	const endedTransferOffers = alias(topicTransferOffers, "ended_offers")
	const oneDayAgo = new Date(now.getTime() - DAY_MS)
	const endedOfferTopicRows = await db
		.selectDistinct({ topicId: endedTransferOffers.topicId })
		.from(endedTransferOffers)
		.where(
			and(
				or(
					between(endedTransferOffers.endedAt, oneDayAgo, now),
					and(isNull(endedTransferOffers.endedAt), between(endedTransferOffers.expiresAt, oneDayAgo, now)),
				),
				hasNoOpenOffer(endedTransferOffers.topicId),
			),
		)
	if (!endedOfferTopicRows.length) {
		return
	}

	// the links of these Topics to notes that don't belong to the Topic's owner. each batch leaves out a Topic that was
	// offered again meanwhile
	const leftoverNoteLinks = db
		.select({ noteId: sources.noteId, topicId: sources.topicId, snapshot: sources.snapshot })
		.from(sources)
		.innerJoin(notes, eq(notes.id, sources.noteId))
		.innerJoin(repositories, and(eq(repositories.topicId, sources.topicId), ne(repositories.ownerId, notes.ownerId)))
		.where(
			and(
				inArray(
					sources.topicId,
					endedOfferTopicRows.map(({ topicId }) => topicId),
				),
				hasNoOpenOffer(sources.topicId),
			),
		)
		.limit(NOTE_LINK_BATCH_SIZE)

	// delete the links in batches, because a large repository has a link for each file, kind and commit
	let deletedLinkCount = NOTE_LINK_BATCH_SIZE
	while (deletedLinkCount === NOTE_LINK_BATCH_SIZE) {
		deletedLinkCount = await db.transaction(async (transaction) => {
			// Collect note IDs as the obsolete links are removed.
			const deleted = await transaction
				.delete(sources)
				.where(sql`(${sources.noteId}, ${sources.topicId}, ${sources.snapshot}) in ${leftoverNoteLinks}`)
				.returning({ noteId: sources.noteId })
			// Delete each note only if no other Topic or snapshot still uses it.
			await deleteUnlinkedNotes(transaction, [...new Set(deleted.map(({ noteId }) => noteId))])
			return deleted.length
		})
	}
}

// whether nobody has an open offer of a Topic
function hasNoOpenOffer(topicId: AnyPgColumn): SQL {
	return notExists(
		db
			.select({ id: topicTransferOffers.id })
			.from(topicTransferOffers)
			.where(and(eq(topicTransferOffers.topicId, topicId), isOpenTransferOffer())),
	)
}
