// dated spend rows and the paired writes for owner-billed film costs

import { and, eq, type SQL, sql } from "drizzle-orm"
import type { PgUpdateSetSource } from "drizzle-orm/pg-core"
import { type DbHandle, type DbTransaction, db } from "./index"
import { inspections } from "./schema/inspections"
import { podcastEpisodes, topicVideos } from "./schema/podcast"
import { type SpendKind, spends, type TopicVideoSpendKind } from "./schema/spends"

// what the call paid for, its cost, the user it bills, or none for the platform, and the Topic and the podcast episode
// it was made for, if it had one
export type RecordSpendOptions = {
	// one paid call can keep its id when a worker retries an uncertain database commit
	id?: string
	kind: SpendKind
	dollars: number
	userId?: string | null
	topicId?: string | null
	podcastEpisodeId?: string | null
	costIncurredAt?: Date
}

/**
 * Records a paid call's cost at the time it was incurred. A cost of zero records nothing.
 */
export async function recordSpend(
	{ id, kind, dollars, userId = null, topicId = null, podcastEpisodeId = null, costIncurredAt }: RecordSpendOptions,
	handle: DbHandle = db,
): Promise<void> {
	if (dollars > 0) {
		// Keep the original payer on delayed film charges, even after an episode is removed.
		const isPlatformSponsored = podcastEpisodeId
			? sql`exists(select 1 from ${podcastEpisodes} join ${inspections} on ${inspections.id}=${podcastEpisodes.inspectionId}
			where ${podcastEpisodes.id}=${podcastEpisodeId} and ${inspections.isPlatformSponsored})`
			: undefined
		const insert = handle.insert(spends).values({
			id,
			kind,
			cost: dollars,
			userId,
			topicId,
			podcastEpisodeId,
			isPlatformSponsored,
			createdAt: costIncurredAt,
		})
		await (id ? insert.onConflictDoNothing({ target: spends.id }) : insert)
	}
}

type SaveTopicVideoWithSpendOptions = {
	podcastEpisodeId: string
	billedUserId: string
	kind: TopicVideoSpendKind
	// describe the charge and optional update conditions
	dollars: number
	costIncurredAt?: Date
	columns?: Omit<PgUpdateSetSource<typeof topicVideos>, "cost" | "costInSpendRows">
	where?: SQL
}

/**
 * Saves a film update and its dated owner charge together, returning whether the film matched.
 */
export async function saveTopicVideoWithSpend(
	{
		podcastEpisodeId,
		billedUserId,
		kind,
		dollars,
		costIncurredAt = new Date(),
		columns,
		where,
	}: SaveTopicVideoWithSpendOptions,
	transaction?: DbTransaction,
): Promise<boolean> {
	// round once to the precision stored on the film
	const amount = dollars.toFixed(6)
	const cost = Number(amount)
	if (!Number.isFinite(cost) || cost < 0) {
		throw new Error("Invalid owner-billed film cost")
	}
	if (!columns && cost === 0) {
		return false
	}

	// record only charges applied by the guarded update, inside the same transaction
	const save = async (handle: DbTransaction): Promise<boolean> => {
		const [film] = await handle
			.update(topicVideos)
			.set({
				...columns,
				cost: sql`${topicVideos.cost} + ${amount}`,
				costInSpendRows: sql`${topicVideos.costInSpendRows} + ${amount}`,
			})
			.where(and(eq(topicVideos.podcastEpisodeId, podcastEpisodeId), where))
			.returning({ id: topicVideos.id })
		// skip recording spend if no topic video matched the update
		if (!film) {
			return false
		}
		// record the spend after saving
		await recordSpend({ kind, dollars: cost, userId: billedUserId, podcastEpisodeId, costIncurredAt }, handle)
		return true
	}
	return transaction ? save(transaction) : db.transaction(save)
}
