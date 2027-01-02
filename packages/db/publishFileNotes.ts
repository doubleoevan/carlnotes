import { toChunks } from "@carlnotes/contracts/arrays"
import { and, eq, gt, inArray, isNull, sql } from "drizzle-orm"
import type { DbTransaction } from "./index"
import type { FileNoteScope, FileNoteWrite } from "./inspectionFileNotes"
import { inspectionFileNotes as notes, inspectionFileNoteSources as sources } from "./schema/inspectionFileNotes"
import { inspectionRepositories as repositories } from "./schema/inspectionRepositories"

function toPublicationScope({ scope }: FileNoteWrite): string {
	const { ownerId, githubRepositoryId, inspectionId, topicId, snapshot, expiresAt } = scope
	return JSON.stringify([ownerId, githubRepositoryId, inspectionId, topicId, snapshot, expiresAt])
}

/** Publish in the same transaction as the original receipt. Fence any late result. */
export async function publishFileNotes(handle: DbTransaction, writes: FileNoteWrite[]): Promise<void> {
	// Preserve the first answer for a repeated claim and keep distinct generations separate.
	const groups = Map.groupBy(writes, toPublicationScope)
	for (const key of [...groups.keys()].sort()) {
		const group = groups.get(key)
		if (!group?.length) {
			continue
		}
		// Keep one answer per claim in this scope.
		const claims = new Map<string, FileNoteWrite>()
		for (const write of group) {
			const { id, generation, digest } = write.claim
			const claimKey = JSON.stringify([id, generation, digest])
			// Preserve the first answer in input order.
			if (!claims.has(claimKey)) {
				claims.set(claimKey, write)
			}
		}
		// Acquire locks in the same digest order as claims.
		const ordered = [...claims.values()].sort((a, b) =>
			a.claim.digest < b.claim.digest ? -1 : a.claim.digest > b.claim.digest ? 1 : 0,
		)
		for (const batch of toChunks(ordered, 100)) {
			await publishBatch(handle, batch)
		}
	}
}

async function liveLinks(handle: DbTransaction, scope: FileNoteScope, ids: string[]) {
	// Check and lock only links from this scope at publication time.
	const links = await handle
		.select({ id: sources.noteId })
		.from(sources)
		.innerJoin(repositories, eq(sources.topicId, repositories.topicId))
		.where(
			and(
				inArray(sources.noteId, ids),
				eq(sources.topicId, scope.topicId),
				eq(sources.snapshot, scope.snapshot),
				gt(sources.expiresAt, new Date()),
				eq(repositories.ownerId, scope.ownerId),
				eq(repositories.githubRepositoryId, scope.githubRepositoryId),
				isNull(repositories.pausedAt),
			),
		)
		.for("share")
	return new Set(links.map(({ id }) => id))
}

async function publishBatch(handle: DbTransaction, batch: FileNoteWrite[]): Promise<void> {
	const scope = batch[0]?.scope
	if (!scope) {
		return
	}
	// Encode each answer through the encrypted column's driver before building the values table.
	const { ownerId: owner, githubRepositoryId: repository } = scope
	const allowed = await liveLinks(
		handle,
		scope,
		batch.map(({ claim }) => claim.id),
	)
	// Omit answers without a live snapshot link.
	const values = batch
		.filter(({ claim }) => allowed.has(claim.id))
		.map(({ claim: { id, generation, digest }, note }) => {
			const payload = sql.param({ id, owner, repository, digest, note }, notes.payload)
			return sql`(${id}::text,${generation}::integer,${digest}::text,${payload}::jsonb)`
		})
	// Skip the write when no snapshot authorized a note.
	if (!values.length) {
		return
	}

	// Lock the matching rows in digest order before updating them, regardless of the join plan.
	await handle.execute(sql`
		with eligible as materialized (
			select n.id, answer.payload from ${notes} n
			join (values ${sql.join(values, sql`,`)}) answer(id,generation,digest,payload)
			on n.id=answer.id and n.generation=answer.generation and n.input_digest=answer.digest
			where n.owner_id=${owner} and n.github_repository_id=${repository}
			and n.writer=${scope.inspectionId} and n.payload is null
			order by n.input_digest for update of n
		)
		update ${notes} n set payload=eligible.payload from eligible where n.id=eligible.id`)
}
