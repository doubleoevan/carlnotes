// preserve old private-inflected outputs before making Topic sharing available
import { encryptPrivateText } from "@carlnotes/server/privateText"
import { and, eq, gt, gte, inArray, isNull, ne, or, sql } from "drizzle-orm"
import { type DbTransaction, db } from "./index"
import { lockPersonalSourcesTopic } from "./personalSourcesLocks"
import {
	findingPersonalAnnotations,
	personalSourcesLegacyOutputs,
	topicPersonalSourceContexts,
} from "./schema/personalSources"
import { findings, scans } from "./schema/scans"
import { sources, topics } from "./schema/topics"

const CONTEXT_PAGE_SIZE = 100
const FINDING_PAGE_SIZE = 500
const SCAN_REPORT_PAGE_SIZE = 100
type SenderKey = { topicId: string; userId: string }
type LegacyContext = SenderKey & { activatedAt: Date }
const contextKeys = { topicId: topicPersonalSourceContexts.topicId, userId: topicPersonalSourceContexts.userId }

/**
 * Preserves original senders and quarantines old generated text before releasing legacy privacy guards.
 */
export async function migratePersonalSourcesPrivacy(): Promise<void> {
	// assign legacy Sources to their original Topic owner before ownership can change
	await db
		.update(sources)
		.set({ personalSourcesUserId: sql`${topics.ownerId}` })
		.from(topics)
		.where(
			and(
				eq(sources.topicId, topics.id),
				isNull(sources.personalSourcesUserId),
				sql`${sources.personalSourcesIdentity} is not null`,
			),
		)
	// Page only the sender keys and finish each Topic in a single transaction.
	let last: SenderKey | undefined
	for (;;) {
		const after = last
			? sql`(${contextKeys.topicId},${contextKeys.userId}) > (${last.topicId},${last.userId})`
			: undefined
		// Ignore contexts already converted by an earlier run.
		const page: SenderKey[] = await db
			.select(contextKeys)
			.from(topicPersonalSourceContexts)
			.where(and(eq(topicPersonalSourceContexts.publicOutputsVersion, 0), after))
			.orderBy(contextKeys.topicId, contextKeys.userId)
			.limit(CONTEXT_PAGE_SIZE)

		// A Topic spanning two pages is already complete when the next page starts.
		for (const topicId of new Set(page.map((row) => row.topicId))) {
			await db.transaction((transaction) => convertTopicContexts(transaction, topicId))
		}
		// Resume after the last sender key on a full page.
		if (page.length < CONTEXT_PAGE_SIZE) {
			return
		}
		last = page.at(-1)
	}
}

async function convertTopicContexts(transaction: DbTransaction, topicId: string) {
	// Recheck unconverted senders under the same lock as confirmation and publication.
	await lockPersonalSourcesTopic(transaction, topicId)
	const pending = and(eq(contextKeys.topicId, topicId), eq(topicPersonalSourceContexts.publicOutputsVersion, 0))
	for (;;) {
		// Load only the activation times and identities needed to preserve outputs.
		const contexts = await transaction
			.select({ ...contextKeys, activatedAt: topicPersonalSourceContexts.activatedAt })
			.from(topicPersonalSourceContexts)
			.where(pending)
			.orderBy(contextKeys.userId)
			.limit(CONTEXT_PAGE_SIZE)
		// Stop when another run has already converted these senders.
		if (!contexts.length) {
			return
		}

		// Preserve the original attribution. The first eligible sender clears each shared field.
		for (const context of contexts) {
			await preserveLegacyFindings(transaction, context)
			await preserveLegacyScanReports(transaction, context)
		}

		// Remove completed senders from the next read while keeping all batches in the Topic transaction.
		const senderIds = contexts.map((context) => context.userId)
		await transaction
			.update(topicPersonalSourceContexts)
			.set({ publicOutputsVersion: 1 })
			.where(and(pending, inArray(contextKeys.userId, senderIds)))
		// Finish the Topic once no more full groups remain.
		if (contexts.length < CONTEXT_PAGE_SIZE) {
			return
		}
	}
}

// keep the old note private and let the next Scan regenerate its public explanation
async function preserveLegacyFindings(transaction: DbTransaction, context: LegacyContext): Promise<void> {
	const { topicId, userId, activatedAt } = context
	let lastId: string | undefined
	for (;;) {
		// Keep only the keys and private text needed by this batch.
		const filter = and(
			eq(findings.topicId, topicId),
			gte(findings.updatedAt, activatedAt),
			lastId ? gt(findings.id, lastId) : undefined,
		)
		// Skip all preceding IDs even when an update changes its timestamp.
		const page: { id: string; relevanceExplanation: string }[] = await transaction
			.select({ id: findings.id, relevanceExplanation: findings.relevanceExplanation })
			.from(findings)
			.where(filter)
			.orderBy(findings.id)
			.limit(FINDING_PAGE_SIZE)
		// Stop without writing when the preceding batch filled the page exactly.
		if (!page.length) {
			return
		}

		// Encrypt each explanation once for both private copies.
		const saved = page.flatMap(({ id, relevanceExplanation }) =>
			relevanceExplanation ? [{ id, encryptedText: encryptPrivateText(relevanceExplanation) }] : [],
		)
		// Write both sets only when this page contains private text.
		if (saved.length) {
			const outputs = saved.map(({ id, encryptedText }) => ({
				topicId,
				userId,
				kind: "finding" as const,
				referenceId: id,
				encryptedText,
			}))
			// Keep the annotation and the archival copy in the same transaction.
			const annotations = saved.map(({ id, encryptedText }) => ({ findingId: id, topicId, userId, encryptedText }))
			await transaction.insert(personalSourcesLegacyOutputs).values(outputs).onConflictDoNothing()
			await transaction.insert(findingPersonalAnnotations).values(annotations).onConflictDoNothing()
		}

		// Reset the context hash even for rows without an explanation.
		const findingIds = page.map(({ id }) => id)
		await transaction
			.update(findings)
			.set({ relevanceExplanation: "", reviewedContextHash: null })
			.where(inArray(findings.id, findingIds))
		// Stop after the last partial batch.
		if (page.length < FINDING_PAGE_SIZE) {
			return
		}
		lastId = page.at(-1)?.id
	}
}

// retain historical reports encrypted while removing them from shared report readers
async function preserveLegacyScanReports(transaction: DbTransaction, context: LegacyContext): Promise<void> {
	const { topicId, userId, activatedAt } = context
	const overlaps = or(gte(scans.startedAt, activatedAt), gte(scans.finishedAt, activatedAt), isNull(scans.finishedAt))
	let lastId: string | undefined
	for (;;) {
		// Skip empty and null summaries before transferring report text.
		const filter = and(
			eq(scans.topicId, topicId),
			overlaps,
			ne(scans.scanSummary, ""),
			lastId ? gt(scans.id, lastId) : undefined,
		)
		// Read reports in a stable order as earlier summaries are cleared.
		const page: { id: string; text: string | null }[] = await transaction
			.select({ id: scans.id, text: scans.scanSummary })
			.from(scans)
			.where(filter)
			.orderBy(scans.id)
			.limit(SCAN_REPORT_PAGE_SIZE)
		// Stop without writing when the preceding batch filled the page exactly.
		if (!page.length) {
			return
		}

		// Archive the reports before removing them from the public rows.
		const outputs = page.flatMap(({ id, text }) =>
			text
				? [{ topicId, userId, kind: "scan" as const, referenceId: id, encryptedText: encryptPrivateText(text) }]
				: [],
		)
		// Clear only the reports with an encrypted copy.
		if (outputs.length) {
			await transaction.insert(personalSourcesLegacyOutputs).values(outputs).onConflictDoNothing()
			const ids = outputs.map((output) => output.referenceId)
			await transaction.update(scans).set({ scanSummary: null }).where(inArray(scans.id, ids))
		}

		// Resume in ID order under the same Topic lock.
		if (page.length < SCAN_REPORT_PAGE_SIZE) {
			return
		}
		lastId = page.at(-1)?.id
	}
}
