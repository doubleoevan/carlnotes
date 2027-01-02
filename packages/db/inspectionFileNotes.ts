import { and, desc, eq, gt, inArray, isNull, lte, notExists, sql } from "drizzle-orm"
import { type DbHandle, type DbTransaction, db } from "./index"
import { inspectionFileNotes as notes, inspectionFileNoteSources as sources } from "./schema/inspectionFileNotes"
import { inspectionModelCalls, inspections, inspectionRepositories as repositories } from "./schema/inspections"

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
		const { ownerId, githubRepositoryId, inspectionId, topicId, snapshot, expiresAt } = scope
		// Serialize simultaneous cold inserts for this numeric repository and owner.
		await lockFileNotes(handle, { ownerId, githubRepositoryId })
		const notesByDigest = await lockNotesByDigest(handle, { ownerId, githubRepositoryId, inputDigests: digests })
		const activeNoteIds = await authorizedNoteIds(
			handle,
			scope,
			[...notesByDigest.values()].map((noteRow) => noteRow.id),
		)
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
				if (!(await mayReclaim(handle, row, inspectionId))) {
					results.set(digest, { status: "wait" })
					break
				}
				// Fence any stale publication before changing writer.
				const generation = row.generation + 1
				await handle
					.update(notes)
					.set({ writer: inspectionId, generation, deadline, payload: null })
					.where(eq(notes.id, id))
				results.set(digest, { status: "claim", claim: { id, generation, digest } })
			} else {
				// Reserve new keys in a single insert.
				inserts.push({ id, ownerId, githubRepositoryId, inputDigest: digest, writer: inspectionId, deadline })
				results.set(digest, { status: "claim", claim: { id, generation: 1, digest } })
			}
			// Retain only the selected snapshot's remaining lifetime.
			links.push({ noteId: id, topicId, snapshot, expiresAt })
		}
		// Batch cold claims and warm links independently of the number of files.
		await saveClaimRows(handle, inserts, links, expiresAt)
		return results
	})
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

/** Publish in the same transaction as the original receipt. Fence any late result. */
export async function publishFileNotes(handle: DbTransaction, writes: FileNoteWrite[]): Promise<void> {
	// Lock the rows in digest order, as a claim does.
	const sortedWrites = writes.toSorted((firstWrite, secondWrite) =>
		firstWrite.claim.digest < secondWrite.claim.digest ? -1 : 1,
	)
	for (const { scope, claim, note } of sortedWrites) {
		const { id, generation, digest } = claim
		const { ownerId: owner, githubRepositoryId: repository } = scope
		// Revalidate the snapshot link at commit time.
		const [snapshotLink] = await handle
			.select({ id: sources.noteId })
			.from(sources)
			.innerJoin(repositories, eq(sources.topicId, repositories.topicId))
			.where(
				and(
					eq(sources.noteId, id),
					eq(sources.topicId, scope.topicId),
					eq(sources.snapshot, scope.snapshot),
					gt(sources.expiresAt, new Date()),
					eq(repositories.ownerId, owner),
					eq(repositories.githubRepositoryId, repository),
					isNull(repositories.pausedAt),
				),
			)
			.for("share")
		if (!snapshotLink) {
			continue
		}
		// Match the attempt generation and authorized input before exposing the result.
		await handle
			.update(notes)
			.set({ payload: { id, owner, repository, digest, note } })
			.where(
				and(
					eq(notes.id, id),
					eq(notes.writer, scope.inspectionId),
					eq(notes.generation, generation),
					eq(notes.ownerId, owner),
					eq(notes.githubRepositoryId, repository),
					eq(notes.inputDigest, digest),
					isNull(notes.payload),
				),
			)
	}
}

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
				? inArray(
						sources.snapshot,
						filter.keys.map((key) => Bun.SHA256.hash(key, "hex")),
					)
				: lte(sources.expiresAt, filter.now)
	const removed = await handle.delete(sources).where(condition).returning({ id: sources.noteId })
	// Keep notes with an independent authorization on another Topic.
	if (removed.length || "now" in filter) {
		await handle
			.delete(notes)
			.where(notExists(handle.select({ id: sources.noteId }).from(sources).where(eq(sources.noteId, notes.id))))
	}
}

/** Look up only live notes owned by the caller's authorized numeric repository. Never extend retention on preview. */
export async function previewFileNotes(ownerId: string, githubRepositoryId: number, digests: string[]) {
	const notesByDigest = new Map<string, unknown>()
	for (let offset = 0; offset < digests.length; offset += 1000) {
		const digestBatch = digests.slice(offset, offset + 1000)
		// Load live sources in bounded slices.
		const rows = await db
			.select({
				id: notes.id,
				ownerId: notes.ownerId,
				githubRepositoryId: notes.githubRepositoryId,
				inputDigest: notes.inputDigest,
				payload: notes.payload,
			})
			.from(notes)
			.innerJoin(sources, eq(sources.noteId, notes.id))
			.innerJoin(repositories, eq(sources.topicId, repositories.topicId))
			.where(
				and(
					eq(notes.ownerId, ownerId),
					eq(notes.githubRepositoryId, githubRepositoryId),
					eq(repositories.ownerId, ownerId),
					eq(repositories.githubRepositoryId, githubRepositoryId),
					isNull(repositories.pausedAt),
					gt(sources.expiresAt, new Date()),
					inArray(notes.inputDigest, digestBatch),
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

async function mayReclaim(
	handle: DbTransaction,
	row: typeof notes.$inferSelect,
	inspectionId: string,
): Promise<boolean> {
	const { payload } = row
	const [active] = await handle
		.select({ id: inspections.id })
		.from(inspections)
		.where(and(eq(inspections.id, row.writer), eq(inspections.status, "running")))
	if (!payload && row.writer === inspectionId) {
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
	} else if (!payload && !mayTakeFileClaim(row.writer, inspectionId, !active, row.deadline.getTime() <= Date.now())) {
		return false
	}

	return true
}
