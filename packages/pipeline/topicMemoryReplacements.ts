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
	return (await loadReplacementCandidates([write], topicId, startedAt, handle)).get(write)
}

// Limit replacements to a runtime or air date for one dated edition.
function replacementKey(write: EmbeddedTopicMemoryWrite) {
	const { claimType, factDate } = write
	// Require a date with enough precision to identify the edition.
	if (
		(claimType !== "runtime" && claimType !== "airDate") ||
		!factDate ||
		!hasExactTopicMemoryKey(factDate, claimType)
	) {
		return
	}
	// Compare against the normalized subject used for stored claims.
	return { subject: toTopicMemorySubject(write.subject, write.person), claimType, factDate }
}

async function loadReplacementCandidates(
	writes: EmbeddedTopicMemoryWrite[],
	topicId: string,
	startedAt: Date,
	handle: DbHandle,
) {
	// Deduplicate lookup keys without merging different proposals for the same edition.
	const eligible = writes.flatMap((write) => {
		const key = replacementKey(write)
		return key ? [{ write, key, identity: JSON.stringify(key) }] : []
	})
	const matches = new Map<EmbeddedTopicMemoryWrite, ReplacementCandidate>()
	if (!eligible.length) {
		return matches
	}
	// Bind each distinct proposal key once.
	const keys = new Map(eligible.map(({ identity, key }) => [identity, key]))
	const values = [...keys].map(
		([identity, key]) => sql`(${identity}::text,${key.subject}::text,${key.claimType}::text,${key.factDate}::text)`,
	)
	// Let the indexed read return a second row to expose ambiguous editions.
	const lookup = handle
		.select({
			identity: sql<string>`identity_key`.as("identity_key"),
			subject: sql<string>`edition`.as("edition"),
			claimType: sql<"runtime" | "airDate">`edition_kind`.as("edition_kind"),
			factDate: sql<string>`day`.as("day"),
		})
		.from(sql`(values ${sql.join(values, sql`,`)}) as editions(identity_key,edition,edition_kind,day)`)
		.as("lookup")
	const earlier = handle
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
			isProtected: sql<boolean>`${topicMemoryIsSaved} or ${topicMemoryCorrection} is not null`.as("protected"),
		})
		.from(topicMemories)
		.innerJoin(scans, eq(scans.id, topicMemories.lastSeenScanId))
		.where(
			and(
				eq(topicMemories.topicId, topicId),
				eq(topicMemories.subject, lookup.subject),
				eq(topicMemories.claimType, lookup.claimType),
				eq(topicMemories.factDate, lookup.factDate),
				eq(topicMemories.status, "active"),
				eq(topicMemories.isAtomic, true),
				eq(topicMemories.needsReview, false),
				isNull(topicMemories.replacedById),
			),
		)
		.limit(2)
		.as("earlier")

	const rows = await handle.select().from(lookup).crossJoinLateral(earlier)
	const byKey = Map.groupBy(rows, (row) => row.lookup.identity)
	// Evaluate each proposal against the same two-row snapshot in write order.
	for (const { write, key, identity } of eligible) {
		const candidates = byKey.get(identity) ?? []
		const candidate = candidates[0]?.earlier
		const value = normalizeTopicMemoryValue(write.value)
		// Reject ambiguous editions, saved rows and unchanged values.
		if (
			candidates.length === 1 &&
			candidate &&
			!candidate.isProtected &&
			candidate.value !== value &&
			canModelCombineTopicMemories(candidate, { ...key, value }) &&
			startedAt > candidate.lastSeenAt
		) {
			// Retain the exact snapshot for the write-time recheck.
			matches.set(write, candidate)
		}
	}
	return matches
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
	const matches = await loadReplacementCandidates(additions, topicId, scanStartedAt, db)
	const possibleMatches = additions.map((write) => ({ write, candidate: matches.get(write) }))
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
