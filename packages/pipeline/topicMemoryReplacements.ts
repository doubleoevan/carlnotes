import { toUtcDay } from "@carlnotes/contracts/time"
import { canModelCombineTopicMemories, hasExactTopicMemoryKey } from "@carlnotes/contracts/topicMemoryWork"
import { type DbHandle, db } from "@carlnotes/db"
import { scans } from "@carlnotes/db/schema/scans"
import { topicMemories } from "@carlnotes/db/schema/topicMemories"
import { topicMemoryCorrection, topicMemoryIsSaved } from "@carlnotes/db/topicMemories"
import { isModelAuthenticationRejection } from "@carlnotes/models/models"
import { PRIVATE_MODEL_OPTIONS } from "@carlnotes/models/privateModelOptions"
import { type BuiltPrompt, fetchPromptTemplate, promptTelemetry } from "@carlnotes/models/prompts/fetch"
import { writePrompt } from "@carlnotes/models/prompts/write"
import { writingCost, writingModel } from "@carlnotes/models/writingModels"
import { runWithConcurrency } from "@carlnotes/server/concurrency"
import { generateText, type LanguageModelUsage, NoObjectGeneratedError, Output } from "ai"
import { and, eq, isNull, sql } from "drizzle-orm"
import { z } from "zod"
import type { ApplyTopicMemoryWriteOptions, EmbeddedTopicMemoryWrite } from "./applyTopicMemoryWrite"
import type { TopicMemoryModelInput } from "./topicMemoryModelCall"
import { normalizeTopicMemoryValue, toTopicMemorySubject } from "./topicMemoryOperations"
import { canSpendOnTopicMemories, chargeTopicMemorySpend } from "./topicMemorySpend"

// a replacement that a write may make, a claim as the review reads it, and the earlier and newer claim of one type
type ReplacementCandidate = NonNullable<ApplyTopicMemoryWriteOptions["replacement"]>
type ReplacementClaim = { text: string; factDate: string | null; observedDay: string }
type ReplacementPair = {
	claimType: EmbeddedTopicMemoryWrite["claimType"]
	earlier: ReplacementClaim
	newer: ReplacementClaim
}
// the review's reply, how long one review may run, and the most pairs it reads
const replacementVerdicts = z.object({ confirmedIndexes: z.array(z.number().int().nonnegative()) })
const REPLACEMENT_REVIEW_TIMEOUT_MS = 20_000
const REPLACEMENT_REVIEW_LIMIT = 12

type ReplacementInput = Pick<ApplyTopicMemoryWriteOptions, "write" | "topicId" | "startedAt">

/** Find a single earlier runtime or air date for the same edition. */
export async function loadTopicMemoryReplacementCandidate(
	{ write, topicId, startedAt }: ReplacementInput,
	handle: DbHandle = db,
): Promise<ReplacementCandidate | undefined> {
	// Limit replacements to a runtime or air date for one dated edition.
	const { claimType, factDate } = write
	if (
		(claimType !== "runtime" && claimType !== "airDate") ||
		!factDate ||
		!hasExactTopicMemoryKey(factDate, claimType)
	) {
		return
	}
	// Match the stored subject and value formats.
	const subject = toTopicMemorySubject(write.subject, write.person)
	const value = normalizeTopicMemoryValue(write.value)

	// Read a second match to rule out ambiguous replacements.
	const candidates = await handle
		.select({
			id: topicMemories.id,
			text: topicMemories.text,
			factDate: topicMemories.factDate,
			subject: topicMemories.subject,
			claimType: topicMemories.claimType,
			value: topicMemories.value,
			lastSeenScanId: topicMemories.lastSeenScanId,
			lastSeenAt: scans.startedAt,
			updatedAt: topicMemories.updatedAt,
			embedding: topicMemories.embedding,
			embeddingModel: topicMemories.embeddingModel,
			isProtected: sql<boolean>`${topicMemoryIsSaved} or ${topicMemoryCorrection} is not null`,
		})
		.from(topicMemories)
		.innerJoin(scans, eq(scans.id, topicMemories.lastSeenScanId))
		.where(
			and(
				eq(topicMemories.topicId, topicId),
				eq(topicMemories.subject, subject),
				eq(topicMemories.claimType, claimType),
				eq(topicMemories.factDate, factDate),
				eq(topicMemories.status, "active"),
				eq(topicMemories.isAtomic, true),
				eq(topicMemories.needsReview, false),
				isNull(topicMemories.replacedById),
			),
		)
		.limit(2)
	// Keep saved facts and reader corrections active even when feedback arrived during review.
	const [candidate] = candidates
	const canReplaceCandidate =
		candidates.length === 1 &&
		candidate &&
		!candidate.isProtected &&
		candidate.value !== value &&
		canModelCombineTopicMemories(candidate, { subject, claimType, value }) &&
		startedAt > candidate.lastSeenAt
	// Keep both claims when the newer one cannot replace the earlier one.
	return canReplaceCandidate ? candidate : undefined
}

/** Reviews the possible replacements before the write takes the Topic lock. */
export async function reviewTopicMemoryReplacements({
	writes,
	topicId,
	scanStartedAt,
	litellmApiKey,
	signal,
	spend,
}: Pick<TopicMemoryModelInput, "litellmApiKey" | "signal" | "spend"> & {
	writes: EmbeddedTopicMemoryWrite[]
	topicId: string
	scanStartedAt: Date
}): Promise<Map<EmbeddedTopicMemoryWrite, ReplacementCandidate>> {
	// Respect the same update limit as extraction and reconciliation.
	if (!canSpendOnTopicMemories(spend)) {
		return new Map()
	}
	const additions = writes.filter((write) => write.reconciliation?.operation !== "update")
	// Find earlier values that each new claim could replace.
	const possibleMatches = await runWithConcurrency(additions, 4, async (write) => ({
		write,
		candidate: await loadTopicMemoryReplacementCandidate({ write, topicId, startedAt: scanStartedAt }),
	}))
	const candidates = possibleMatches
		.flatMap(({ write, candidate }) => (candidate ? [{ write, candidate }] : []))
		.slice(0, REPLACEMENT_REVIEW_LIMIT)
	if (!candidates.length) {
		return new Map()
	}

	// Compare both claims and their dates. Keep both if review fails.
	const pairs = candidates.map(({ write, candidate }) => ({
		claimType: write.claimType,
		earlier: { text: candidate.text, factDate: candidate.factDate, observedDay: toUtcDay(candidate.lastSeenAt) },
		newer: { text: write.text, factDate: write.factDate, observedDay: toUtcDay(scanStartedAt) },
	}))
	try {
		const { output, usage } = await confirmTopicMemoryReplacements(pairs, litellmApiKey, signal)
		chargeTopicMemorySpend(spend, writingCost("memoryReplacement", usage))
		if (output.confirmedIndexes.some((index) => !candidates[index])) {
			return new Map()
		}
		// Accept only indexes belonging to this batch.
		const confirmed = new Set(output.confirmedIndexes)
		return new Map(
			candidates.flatMap(({ write, candidate }, index) => (confirmed.has(index) ? [[write, candidate] as const] : [])),
		)
	} catch (error) {
		// Stop on cancellation or a rejected key.
		signal.throwIfAborted()
		if (isModelAuthenticationRejection(error)) {
			throw error
		}
		// Charge for an unreadable reply and decline the replacement.
		if (NoObjectGeneratedError.isInstance(error)) {
			chargeTopicMemorySpend(spend, writingCost("memoryReplacement", error.usage ?? {}))
		}
		return new Map()
	}
}

/** Review the same bounded claim pairs during a Memory write and its isolated controls. */
export async function confirmTopicMemoryReplacements(
	pairs: ReplacementPair[],
	litellmApiKey: string | undefined,
	signal: AbortSignal,
): Promise<{ output: z.infer<typeof replacementVerdicts>; usage: LanguageModelUsage }> {
	const prompt = await buildTopicMemoryReplacementPrompt(pairs)
	return generateText({
		model: writingModel("memoryReplacement", litellmApiKey),
		prompt: prompt.prompt,
		output: Output.object({ schema: replacementVerdicts }),
		maxOutputTokens: 300,
		maxRetries: 0,
		abortSignal: AbortSignal.any([signal, AbortSignal.timeout(REPLACEMENT_REVIEW_TIMEOUT_MS)]),
		...promptTelemetry(prompt),
		...PRIVATE_MODEL_OPTIONS,
	})
}

/** Builds a fenced review of prior and proposed event claims. */
export async function buildTopicMemoryReplacementPrompt(pairs: ReplacementPair[]): Promise<BuiltPrompt> {
	const { template, name, registryPrompt } = await fetchPromptTemplate("confirm-topic-memory-replacements")
	return {
		prompt: writePrompt(template, { pairs: JSON.stringify(pairs.map((pair, index) => ({ index, ...pair }))) }),
		name,
		registryPrompt,
	}
}
