import { z } from "zod"
import { privatePath } from "../evalPrivate"
import { measureFindings, replayReview } from "./reviewRanking"

const opaqueId = z.string().regex(/^[A-Za-z0-9_.+-]{1,90}$/)
const assessment = z
	.object({
		score: z.number().min(0).max(1),
		isUnsafe: z.boolean().optional(),
		cost: z.number().finite().nonnegative(),
		hasNote: z.boolean(),
		supported: z.boolean().optional(),
		useful: z.boolean().optional(),
		honorsMemory: z.boolean().optional(),
	})
	.strict()
	.transform(({ hasNote, ...value }) => ({ ...value, relevanceExplanation: hasNote ? "present" : "" }))

const page = z
	.object({
		id: opaqueId,
		cluster: opaqueId,
		host: opaqueId,
		truth: z.boolean(),
		unsafe: z.boolean(),
		update: z.boolean(),
		custom: z.boolean(),
		filter: z.enum(["embedding", "duplicate"]).nullable(),
		assessments: z.record(opaqueId, assessment),
	})
	.strict()
const batch = z
	.object({
		topic: opaqueId,
		group: z.enum(["original", "public", "brief", "synthetic"]),
		slot: z.number().int().min(1).max(3),
		maxFindings: z.number().int().positive(),
		availableDollars: z.number().nonnegative(),
		pages: z.array(page).min(1),
	})
	.strict()
const policy = z.object({ name: opaqueId, short: opaqueId.optional(), full: opaqueId }).strict()
const matrix = z
	.object({
		policies: z.array(policy).min(1),
		batches: z.array(batch).min(1),
		threshold: z.number().min(0).max(1),
	})
	.strict()

function selectAssessment({ assessments, ...row }: z.infer<typeof page>, arm: z.infer<typeof policy>) {
	const short = arm.short ? assessments[arm.short] : undefined
	const full = assessments[arm.full]
	if (!full || (arm.short && !short)) {
		throw Error("Missing review assessment")
	}
	// Only judge a note the writer produced.
	if (full.relevanceExplanation && (full.supported === undefined || full.useful === undefined)) {
		throw Error("Missing note judgment")
	}
	return { ...row, short, full }
}

/** Reject a partial repeat or a different population before replaying saved scores. */
export function compareFrozenReviews(input: unknown) {
	const parsed = matrix.safeParse(input)
	if (!parsed.success) {
		throw Error("Invalid de-identified review matrix")
	}
	// Reject ambiguous names before grouping the results.
	const { policies, batches, threshold } = parsed.data
	const samples = new Map<string, { inputs: string; slots: Set<number> }>()
	if (new Set(policies.map((row) => row.name)).size !== policies.length) {
		throw Error("Duplicate policy")
	}

	// Keep labels, order, filters and constraints identical across all three repeats.
	for (const { pages, slot, ...context } of batches) {
		const inputs = JSON.stringify([context, pages.map(({ assessments: _, ...row }) => row)])
		const sample = samples.get(context.topic) ?? { inputs, slots: new Set<number>() }
		// Reject duplicate IDs, repeat slots and shifted evidence.
		if (
			sample.inputs !== inputs ||
			sample.slots.has(slot) ||
			new Set(pages.map((row) => row.id)).size !== pages.length
		) {
			throw Error("Changed review population or duplicate result")
		}
		// Track repeat completeness by Topic.
		sample.slots.add(slot)
		samples.set(context.topic, sample)
	}
	if ([...samples.values()].some((sample) => sample.slots.size !== 3)) {
		throw Error("Incomplete review repeats")
	}

	return policies.flatMap((arm) =>
		batches.map(({ topic, slot, group, pages, maxFindings, availableDollars }) => {
			// Match by deployment and immutable page ID, independent of response arrival order.
			const candidates = pages.map((page) => selectAssessment(page, arm))
			// Apply spend only to the calls this policy makes.
			const review = replayReview(candidates, { maxResources: 30, threshold, maxFindings, availableDollars })
			return {
				name: arm.name,
				topic,
				slot,
				group,
				measures: measureFindings(candidates, review.delivered),
				historical: measureFindings(candidates, review.historical),
				delivered: review.delivered.map((row) => row.id),
				scoringDollars: review.spend,
				scored: review.scored,
				missedPromotions: review.missedPromotions,
				incomplete: review.incomplete,
				missedUnsafe: review.unsafeMisses,
				falseFlags: review.falseFlags,
				deferred: review.deferred,
			}
		}),
	)
}

/** Read a private redacted data file and print only case counts and rates. */
export async function printReviewMatrix(name?: string): Promise<void> {
	if (!name?.endsWith(".json")) {
		throw Error("Supply a private matrix filename")
	}
	// Print only the anonymous aggregate measures.
	const results = compareFrozenReviews(await Bun.file(privatePath(name)).json())
	for (const result of results) {
		const { hits, misses, falsePositives, f1, f2, precision, recall, ndcg, helpful, unsupported } = result.measures
		console.log(
			JSON.stringify({
				policy: result.name,
				topic: result.topic,
				group: result.group,
				slot: result.slot,
				hits,
				misses,
				falsePositives,
				f1,
				f2,
				precision,
				recall,
				ndcg,
				helpful,
				unsupported,
				missedUnsafe: result.missedUnsafe.length,
				incomplete: result.incomplete.length,
				scoringDollars: result.scoringDollars,
			}),
		)
	}
	if (results.some((result) => result.incomplete.length)) {
		process.exitCode = 1
	}
}
