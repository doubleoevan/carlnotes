import { toChunks } from "@carlnotes/contracts/arrays"
import { and, desc, eq, exists, gt, inArray, isNull, lte, notExists, sql } from "drizzle-orm"
import { type DbHandle, type DbTransaction, db } from "./index"
import { inspectionFileNotes as notes, inspectionFileNoteSources as sources } from "./schema/inspectionFileNotes"
import { inspectionRepositories as repositories } from "./schema/inspectionRepositories"
import { inspectionModelCalls, inspections } from "./schema/inspections"

export type FileNoteScope = {
	ownerId: string
	githubRepositoryId: number
	inspectionId: string
	topicId: string
	snapshot: string
	expiresAt: Date
}
export type FileClaim = { id: string; generation: number; digest: string }
/** Carry a complete note and its writer generation into the receipt transaction. */
export type FileNoteWrite = { scope: FileNoteScope; claim: FileClaim; note: unknown }
type ClaimResult = { status: "hit"; note: unknown } | { status: "wait" } | { status: "claim"; claim: FileClaim }

// Lock the current owner and access grant before binding a new reference.
async function authorize(handle: DbTransaction, scope: FileNoteScope): Promise<void> {
	const [allowed] = await handle
		.select({ id: repositories.topicId })
		.from(repositories)
		.where(
			and(
				eq(repositories.topicId, scope.topicId),
				eq(repositories.ownerId, scope.ownerId),
				eq(repositories.githubRepositoryId, scope.githubRepositoryId),
				isNull(repositories.pausedAt),
			),
		)
		.for("share")
	if (!allowed || scope.expiresAt.getTime() <= Date.now()) {
		throw Error("File evidence unavailable")
	}
}

/** Refuse to take a second dispatch from the same payer before settlement. */
export function mayTakeFileClaim(writer: string, inspectionId: string, ended: boolean, expired: boolean): boolean {
	return writer !== inspectionId && (ended || expired)
}

type NoteRow = typeof notes.$inferSelect

// the owner of the notes, and the repository that the notes describe
type OwnedRepository = Pick<NoteRow, "ownerId" | "githubRepositoryId">

/**
 * Returns a note's payload if the payload names the note's own row, owner, repository and input.
 */
export function toVerifiedNotePayload(
	noteRow: Pick<NoteRow, "id" | "ownerId" | "githubRepositoryId" | "inputDigest" | "payload">,
): NoteRow["payload"] | undefined {
	const { payload, id, ownerId, githubRepositoryId, inputDigest } = noteRow
	// Validate the encrypted binding before exposing a note.
	return payload?.owner === ownerId &&
		payload.repository === githubRepositoryId &&
		payload.digest === inputDigest &&
		payload.id === id
		? payload
		: undefined
}

/**
 * Locks the inserts of one owner's notes about one repository until the transaction ends.
 */
export async function lockFileNotes(
	handle: DbTransaction,
	{ ownerId, githubRepositoryId }: OwnedRepository,
): Promise<void> {
	const ownerRepositoryKey = JSON.stringify([ownerId, githubRepositoryId])
	await handle.execute(sql`select pg_advisory_xact_lock(hashtextextended(${ownerRepositoryKey},0))`)
}

/**
 * Locks one owner's notes about these inputs and returns them by digest.
 * It locks the rows in the order of their digests, as a publication does, because another order can cause a deadlock.
 */
export async function lockNotesByDigest(
	handle: DbTransaction,
	{ ownerId, githubRepositoryId, inputDigests }: OwnedRepository & { inputDigests: string[] },
): Promise<Map<string, NoteRow>> {
	const noteRows = await handle
		.select()
		.from(notes)
		.where(
			and(
				eq(notes.ownerId, ownerId),
				eq(notes.githubRepositoryId, githubRepositoryId),
				inArray(notes.inputDigest, inputDigests),
			),
		)
		.orderBy(notes.inputDigest)
		.for("update")
	return new Map(noteRows.map((noteRow) => [noteRow.inputDigest, noteRow]))
}

// Lock the contributing links so a concurrent purge cannot turn an expired copy into a live hit.
async function authorizedNoteIds(handle: DbTransaction, scope: FileNoteScope, ids: string[]): Promise<Set<string>> {
	if (!ids.length) {
		return new Set()
	}
	// Reject sources that are paused, expired or bound to another owner.
	const rows = await handle
		.select({ id: sources.noteId })
		.from(sources)
		.innerJoin(repositories, eq(repositories.topicId, sources.topicId))
		.where(
			and(
				inArray(sources.noteId, ids),
				gt(sources.expiresAt, new Date()),
				eq(repositories.ownerId, scope.ownerId),
				eq(repositories.githubRepositoryId, scope.githubRepositoryId),
				isNull(repositories.pausedAt),
			),
		)
		.for("share")
	return new Set(rows.map((row) => row.id))
}

/** Lock only a bounded prefix. Never hold an open transaction while waiting for another reader. */
export async function claimFileNotes(
	scope: FileNoteScope,
	digests: string[],
	deadline: Date,
): Promise<Map<string, ClaimResult>> {
	return db.transaction(async (handle) => {
		await authorize(handle, scope)
		const { ownerId, githubRepositoryId, inspectionId, expiresAt } = scope
		// Serialize simultaneous cold inserts for this numeric repository and owner.
		await lockFileNotes(handle, { ownerId, githubRepositoryId })
		const notesByDigest = await lockNotesByDigest(handle, { ownerId, githubRepositoryId, inputDigests: digests })
		const rows = [...notesByDigest.values()]
		const activeNoteIds = await authorizedNoteIds(
			handle,
			scope,
			[...notesByDigest.values()].map((noteRow) => noteRow.id),
		)
		// Read other writers once. Check this Inspection's pending calls only if we reach its first empty note.
		const runningWriters = await loadRunningWriters(handle, rows, inspectionId)
		const { reclaimedIds, results, inserts, links, needsInvoiceCheck } = planFileClaims(
			scope,
			digests,
			deadline,
			rows,
			activeNoteIds,
			runningWriters,
		)
		if (needsInvoiceCheck) {
			await assertNoPendingCall(handle, inspectionId)
		}
		// Fence stale publications for the accepted prefix in one update.
		if (reclaimedIds.length) {
			await handle
				.update(notes)
				.set({ writer: inspectionId, generation: sql`${notes.generation}+1`, deadline, payload: null })
				.where(inArray(notes.id, reclaimedIds))
		}

		// Batch cold claims and warm links independently of the number of files.
		await saveClaimRows(handle, inserts, links, expiresAt)
		return results
	})
}

function planFileClaims(
	scope: FileNoteScope,
	digests: string[],
	deadline: Date,
	rows: NoteRow[],
	activeNoteIds: Set<string>,
	runningWriters: Set<string>,
) {
	// Decide on the locked rows in the caller's requested order.
	const { ownerId, githubRepositoryId, inspectionId, topicId, snapshot, expiresAt } = scope
	const notesByDigest = new Map(rows.map((row) => [row.inputDigest, row]))
	const reclaimedIds: string[] = []
	let needsInvoiceCheck = false
	// Stop at the first blocked key to keep all concurrent readers in digest order.
	const results = new Map<string, ClaimResult>()
	const inserts: (typeof notes.$inferInsert)[] = []
	const links: (typeof sources.$inferInsert)[] = []
	for (const digest of digests) {
		const row = notesByDigest.get(digest)
		const id = row?.id ?? crypto.randomUUID()
		const payload = row && activeNoteIds.has(id) && toVerifiedNotePayload(row)
		// Reuse only complete notes with matching ciphertext and a live source.
		if (payload) {
			results.set(digest, { status: "hit", note: payload.note })
		} else if (row) {
			// Record only a retry reached before the first wait.
			needsInvoiceCheck ||= !row.payload && row.writer === inspectionId
			if (!canReclaim(row, inspectionId, runningWriters)) {
				results.set(digest, { status: "wait" })
				break
			}
			// Use the locked generation until the batch update advances it.
			const generation = row.generation + 1
			reclaimedIds.push(id)
			results.set(digest, { status: "claim", claim: { id, generation, digest } })
		} else {
			// Reserve new keys in a single insert.
			inserts.push({ id, ownerId, githubRepositoryId, inputDigest: digest, writer: inspectionId, deadline })
			results.set(digest, { status: "claim", claim: { id, generation: 1, digest } })
		}
		// Retain only the selected snapshot's remaining lifetime.
		links.push({ noteId: id, topicId, snapshot, expiresAt })
	}

	return { reclaimedIds, results, inserts, links, needsInvoiceCheck }
}

async function saveClaimRows(
	handle: DbTransaction,
	inserts: (typeof notes.$inferInsert)[],
	links: (typeof sources.$inferInsert)[],
	expiresAt: Date,
): Promise<void> {
	if (inserts.length) {
		await handle.insert(notes).values(inserts)
	}
	// Extend only the link for the current live snapshot.
	if (links.length) {
		await handle
			.insert(sources)
			.values(links)
			.onConflictDoUpdate({ target: [sources.noteId, sources.topicId, sources.snapshot], set: { expiresAt } })
	}
}

export { publishFileNotes } from "./publishFileNotes"

/**
 * Releases the claims on files that an Inspection has given up, so that another Inspection can read them.
 */
export async function releaseFileClaims(
	{ ownerId, githubRepositoryId, inspectionId }: FileNoteScope,
	digests: string[],
): Promise<void> {
	// Lock one row at a time. Several locks at once could block the claim or the save of another Inspection.
	for (const digest of digests) {
		// End the claim now and keep its generation. The next claim counts it up, which fences a late answer.
		await db
			.update(notes)
			.set({ deadline: new Date() })
			.where(
				and(
					eq(notes.ownerId, ownerId),
					eq(notes.githubRepositoryId, githubRepositoryId),
					eq(notes.writer, inspectionId),
					eq(notes.inputDigest, digest),
					isNull(notes.payload),
				),
			)
	}
}

/** Remove expired, purged or revoked links and then orphaned encrypted facts. */
export async function retireFileNotes(
	handle: DbHandle,
	filter: { topicId: string } | { keys: string[] } | { now: Date },
): Promise<void> {
	const condition =
		"topicId" in filter
			? eq(sources.topicId, filter.topicId)
			: "keys" in filter
				? sql`${sources.snapshot}=any(${sql.param(filter.keys.map((key) => Bun.SHA256.hash(key, "hex")))}::text[])`
				: lte(sources.expiresAt, filter.now)
	// Commit one page at a time unless the caller owns an enclosing transaction.
	if ("keys" in filter && !filter.keys.length) {
		return
	}
	while (true) {
		const removedCount = await handle.transaction(async (transaction) => {
			// Lock at most one page, even when one snapshot covers the whole repository.
			const removed = await transaction.execute<{ id: string }>(sql`with batch as materialized (
                select ctid,note_id,topic_id,snapshot from ${sources} where ${condition}
                limit ${NOTE_RETIREMENT_BATCH_SIZE} for update
            ) delete from ${sources} as source using batch
            where source.ctid=any(array(select ctid from batch))
			and (source.note_id,source.topic_id,source.snapshot)=(batch.note_id,batch.topic_id,batch.snapshot)
            returning source.note_id as id`)
			// Roll back these links if their orphan cleanup fails.
			await deleteUnlinkedNotes(transaction, [...new Set(removed.rows.map((row) => row.id))])
			return removed.rows.length
		})
		if (!removedCount) {
			return
		}
	}
}

const NOTE_RETIREMENT_BATCH_SIZE = 1000

/** Remove only the notes that lost their final link in the caller's transaction. */
export async function deleteUnlinkedNotes(handle: DbHandle, ids: string[]): Promise<void> {
	// Recheck independent links after the selected links have been deleted.
	for (const batch of toChunks(ids, NOTE_RETIREMENT_BATCH_SIZE)) {
		// Keep the subquery correlated for indexed note ID lookups.
		const links = sql`(select 1 from ${sources} where ${sources.noteId}=${notes.id} offset 0)`
		await handle.delete(notes).where(and(inArray(notes.id, batch), notExists(links)))
	}
}

/** Check one page for orphans left by repository cascades or interrupted older sweeps. */
export async function sweepUnlinkedFileNotes(afterId: string): Promise<string> {
	// Advance through linked notes too so an entirely live page cannot stall the sweep.
	const rows = await db
		.select({ id: notes.id })
		.from(notes)
		.where(gt(notes.id, afterId))
		.orderBy(notes.id)
		.limit(NOTE_RETIREMENT_BATCH_SIZE)
	await deleteUnlinkedNotes(
		db,
		rows.map(({ id }) => id),
	)
	return rows.length === NOTE_RETIREMENT_BATCH_SIZE ? (rows.at(-1)?.id ?? "") : ""
}

/** Look up only live notes owned by the caller's authorized numeric repository. Never extend retention on preview. */
export async function previewFileNotes(ownerId: string, githubRepositoryId: number, digests: string[]) {
	const notesByDigest = new Map<string, unknown>()
	for (let offset = 0; offset < digests.length; offset += 1000) {
		const digestBatch = digests.slice(offset, offset + 1000)
		// Authorize the digest once, however many snapshots still link to it.
		const liveLink = db
			.select({ id: sources.noteId })
			.from(sources)
			.innerJoin(repositories, eq(sources.topicId, repositories.topicId))
			.where(
				and(
					eq(sources.noteId, notes.id),
					eq(repositories.ownerId, ownerId),
					eq(repositories.githubRepositoryId, githubRepositoryId),
					isNull(repositories.pausedAt),
					gt(sources.expiresAt, new Date()),
				),
			)

		// Read each encrypted note at most once in this batch.
		const rows = await db
			.select({
				id: notes.id,
				ownerId: notes.ownerId,
				githubRepositoryId: notes.githubRepositoryId,
				inputDigest: notes.inputDigest,
				payload: notes.payload,
			})
			.from(notes)
			.where(
				and(
					eq(notes.ownerId, ownerId),
					eq(notes.githubRepositoryId, githubRepositoryId),
					inArray(notes.inputDigest, digestBatch),
					exists(liveLink),
				),
			)
		// Reject a swapped ciphertext even inside the same owner's repository.
		for (const row of rows) {
			const payload = toVerifiedNotePayload(row)
			// Expose only an authorized input digest.
			if (payload) {
				notesByDigest.set(row.inputDigest, payload.note)
			}
		}
	}
	return notesByDigest
}

/** Calibrate only from complete Inspections with matching payer and deployed roles. */
export async function fileReadSamples(topicId: string, route: string) {
	const rows = await db
		.select({ usage: inspections.findingUsage })
		.from(inspections)
		.where(
			and(
				eq(inspections.topicId, topicId),
				eq(inspections.status, "succeeded"),
				isNull(inspections.reportGaps),
				sql`${inspections.findingUsage}->>'fileRoute'=${route}`,
				sql`coalesce((${inspections.findingUsage}->>'unresolvedLeads')::int,0)=0`,
			),
		)
		.orderBy(desc(inspections.startedAt))
		.limit(3)
	return rows.flatMap((row) => (row.usage ? [row.usage] : []))
}

async function loadRunningWriters(handle: DbTransaction, rows: NoteRow[], inspectionId: string): Promise<Set<string>> {
	// Only an unfilled note from another writer can block a claim.
	const writers = [
		...new Set(rows.filter((row) => !row.payload && row.writer !== inspectionId).map((row) => row.writer)),
	]
	if (!writers.length) {
		return new Set()
	}
	// Resolve all distinct writers in one query.
	const active = await handle
		.select({ id: inspections.id })
		.from(inspections)
		.where(and(inArray(inspections.id, writers), eq(inspections.status, "running")))
	return new Set(active.map((row) => row.id))
}

function canReclaim(row: NoteRow, inspectionId: string, runningWriters: Set<string>): boolean {
	return (
		Boolean(row.payload) ||
		row.writer === inspectionId ||
		mayTakeFileClaim(row.writer, inspectionId, !runningWriters.has(row.writer), row.deadline.getTime() <= Date.now())
	)
}

async function assertNoPendingCall(handle: DbTransaction, inspectionId: string): Promise<void> {
	// Permit resuming an undispatched range only when no prior invoice is outstanding.
	const [pending] = await handle
		.select({ id: inspectionModelCalls.id })
		.from(inspectionModelCalls)
		.where(
			and(
				eq(inspectionModelCalls.inspectionId, inspectionId),
				sql`(${inspectionModelCalls.pendingCents} > 0 or ${inspectionModelCalls.measurement}->>'status'='pending')`,
			),
		)
		.limit(1)
	// Never retry an unknown provider outcome.
	if (pending) {
		throw Error("Inspection outcome unconfirmed")
	}
}
