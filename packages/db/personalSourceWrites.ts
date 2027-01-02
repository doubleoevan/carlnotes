// Store one sender's authorized deliveries and their replay metadata together.
import { encryptPrivateText } from "@carlnotes/server/privateText"
import { and, countDistinct, eq, inArray, ne, sql } from "drizzle-orm"
import type { DbTransaction } from "./index"
import { invalidatePersonalSourcesContexts } from "./personalSourcesLifecycle"
import { toPersonalSourcesLinkFingerprint } from "./personalSourcesLinkQueue"
import type { ReceivePersonalSourceEntryOptions } from "./personalSourcesReceive"
import {
	personalSourceEntries,
	personalSourcesDailyCounts,
	personalSourcesDeliveries,
	personalSourcesLinks,
	topicPersonalSourceContexts,
} from "./schema/personalSources"
import { sources } from "./schema/topics"

type Delivery = Omit<ReceivePersonalSourceEntryOptions, "topicId">
type PendingEntry = { topicId: string; requestId: string; payloadDigest: string; entryId: string }

/** Match receipts by sender and request even after an entry is deleted. */
export async function loadPriorDeliveries(
	transaction: DbTransaction,
	userId: string,
	senderIdentity: string,
	requestIds: string[],
) {
	const prior = await transaction
		.select({ delivery: personalSourcesDeliveries, encryptedPayload: personalSourceEntries.encryptedPayload })
		.from(personalSourcesDeliveries)
		.leftJoin(personalSourceEntries, eq(personalSourceEntries.id, personalSourcesDeliveries.entryId))
		.where(
			and(
				eq(personalSourcesDeliveries.userId, userId),
				eq(personalSourcesDeliveries.senderIdentity, senderIdentity),
				inArray(personalSourcesDeliveries.requestId, requestIds),
			),
		)
	return new Map(prior.map((row) => [row.delivery.requestId, row]))
}

/** Keep imports and direct deliveries under the database parameter limit. */
export async function writePersonalSourceLinks(
	transaction: DbTransaction,
	links: (typeof personalSourcesLinks.$inferInsert)[],
): Promise<void> {
	for (let offset = 0; offset < links.length; offset += 1000) {
		await transaction
			.insert(personalSourcesLinks)
			.values(links.slice(offset, offset + 1000))
			.onConflictDoNothing()
	}
}

/** Reuse active sources and create only the missing destinations for this sender. */
export async function resolvePersonalSources(transaction: DbTransaction, delivery: Delivery, topicIds: string[]) {
	const { userId, senderIdentity, existingSourceId } = delivery
	const match = existingSourceId
		? eq(sources.id, existingSourceId)
		: eq(sources.personalSourcesIdentity, senderIdentity)
	// Look up existing destinations together.
	const columns = { id: sources.id, topicId: sources.topicId }
	const stored = await transaction
		.select(columns)
		.from(sources)
		.where(and(inArray(sources.topicId, topicIds), eq(sources.personalSourcesUserId, userId), match))
	const byTopic = new Map(stored.map((row) => [row.topicId, row.id]))

	// Never recreate a removed provider Source.
	const missing = topicIds.filter((topicId) => !byTopic.has(topicId))
	if (missing.length && !existingSourceId) {
		// Share the sender identity and configuration across new Sources.
		const values = missing.map((topicId) => ({
			topicId,
			kind: delivery.origin === "email" ? ("email" as const) : ("ai_agent" as const),
			config: delivery.config,
			personalSourcesIdentity: senderIdentity,
			personalSourcesUserId: userId,
			status: "ready" as const,
		}))
		// Match returned IDs by destination independently of insertion order.
		const created = await transaction.insert(sources).values(values).returning(columns)
		for (const row of created) {
			byTopic.set(row.topicId, row.id)
		}
	}
	return byTopic
}

/** Store new destinations only and return their current queue counts by Topic. */
export async function writePersonalSourceEntries(
	transaction: DbTransaction,
	delivery: Delivery,
	pending: PendingEntry[],
	now: Date,
) {
	const { userId, origin, payload, senderIdentity } = delivery
	const topicIds = pending.map((entry) => entry.topicId)
	const sourceIds = await resolvePersonalSources(transaction, delivery, topicIds)
	if (sourceIds.size !== topicIds.length) {
		return null
	}

	// Retain a context after the last entry or Source is deleted.
	await transaction
		.insert(topicPersonalSourceContexts)
		.values(topicIds.map((topicId) => ({ topicId, userId, publicOutputsVersion: 1 })))
		.onConflictDoNothing()
	// Serialize the common payload once.
	const plaintext = JSON.stringify(payload)
	const entries = pending.map(({ topicId, entryId }) => {
		const sourceId = sourceIds.get(topicId)
		if (!sourceId) {
			throw new Error("Missing Personal source for an accepted Topic")
		}

		// Encrypt each copy separately and keep its assigned ID through every write.
		return {
			id: entryId,
			topicId,
			sourceId,
			userId,
			origin,
			// Bind the original receipt time to every encrypted entry.
			encryptedPayload: encryptPrivateText(plaintext),
			omittedLinkCount: delivery.omittedLinkCount ?? 0,
			receivedAt: now,
		}
	})
	await transaction.insert(personalSourceEntries).values(entries)

	// Compute each fingerprint once and preserve its position within the encrypted payload.
	const fingerprints = payload.links.map((url, position) => ({
		position,
		fingerprint: toPersonalSourcesLinkFingerprint(url),
	}))
	const links = pending.flatMap(({ entryId }) => fingerprints.map((link) => ({ ...link, entryId })))
	await writePersonalSourceLinks(transaction, links)
	await invalidatePersonalSourcesContexts(transaction, userId, topicIds)

	// Pin each confirmation's original queue count for future retries.
	const counts =
		origin === "import" ? new Map<string, number>() : await loadWaitingLinkCounts(transaction, userId, topicIds)
	// Retain the original charge and queue receipt through deletion.
	await transaction.insert(personalSourcesDeliveries).values(
		pending.map((entry) => ({
			...entry,
			userId,
			senderIdentity,
			queuedLinkCount: counts.get(entry.topicId) ?? 0,
		})),
	)
	return counts
}

/** Keep the charge even if the sender later removes an entry. */
export async function chargePersonalSourcesConfirmation(
	transaction: DbTransaction,
	{ userId, origin }: Delivery,
	day: string,
) {
	if (origin === "import") {
		return
	}
	// Count accepted sends and mail separately under the same daily limit.
	await transaction
		.insert(personalSourcesDailyCounts)
		.values({ userId, day, kind: origin, acceptedCount: 1 })
		.onConflictDoUpdate({
			target: [personalSourcesDailyCounts.userId, personalSourcesDailyCounts.day, personalSourcesDailyCounts.kind],
			set: { acceptedCount: sql`${personalSourcesDailyCounts.acceptedCount} + 1` },
		})
}

/** Count distinct waiting URLs across the sender's Sources on each Topic. */
export async function loadWaitingLinkCounts(transaction: DbTransaction, userId: string, topicIds: string[]) {
	const filter = and(
		inArray(personalSourceEntries.topicId, topicIds),
		eq(personalSourceEntries.userId, userId),
		ne(personalSourcesLinks.state, "considered"),
	)
	// Group the pending fingerprints by Topic.
	const rows = await transaction
		.select({ topicId: personalSourceEntries.topicId, count: countDistinct(personalSourcesLinks.fingerprint) })
		.from(personalSourcesLinks)
		.innerJoin(personalSourceEntries, eq(personalSourceEntries.id, personalSourcesLinks.entryId))
		.where(filter)
		.groupBy(personalSourceEntries.topicId)
	return new Map(rows.map((row) => [row.topicId, row.count]))
}
