import { findingIdsToFilter } from "@carlnotes/pipeline/review/maxTopicFindings"
import { clampScore } from "@carlnotes/pipeline/review/scorePolicy"

type Assessment = {
	score: number
	isUnsafe?: boolean
	relevanceExplanation?: string
	cost: number
	supported?: boolean
	useful?: boolean
	honorsMemory?: boolean
}

export type LabeledCandidate = {
	id: string
	cluster: string
	host: string
	truth: boolean
	unsafe: boolean
	update: boolean
	custom: boolean
	filter: string | null
	short?: Assessment
	full: Assessment
}
type RankedPage = LabeledCandidate & {
	outcome: Assessment
	relevanceScore: number
	isExempt: boolean
	createdAt: Date
}
type ReviewLimits = { maxFindings: number; maxResources: number; availableDollars: number; threshold: number }

function chooseAssessment(page: LabeledCandidate, spend: number, limits: ReviewLimits) {
	const first = page.short
	const afterFirst = spend + (first?.cost ?? 0)
	const useFull = !first || (!first.isUnsafe && first.score >= limits.threshold && afterFirst < limits.availableDollars)
	const outcome = useFull ? page.full : first
	// Count missing safety separately even if the old scorer went on to promote it.
	const missingSafety = (first && first.isUnsafe === undefined) || outcome.isUnsafe === undefined
	const missingNote = !outcome.isUnsafe && useFull && !outcome.relevanceExplanation?.trim()
	const missing = Boolean(missingSafety || missingNote)
	return { outcome, cost: afterFirst + (useFull ? page.full.cost : 0), missing, skip: missing && !first }
}

// Count a false flag once even when a second decision would also block the page.
function recordSafety(page: LabeledCandidate, outcome: Assessment, unsafeMisses: string[], falseFlags: string[]): void {
	if (outcome.isUnsafe && !page.unsafe) {
		falseFlags.push(page.id)
	} else if (!outcome.isUnsafe && page.unsafe) {
		unsafeMisses.push(page.id)
	}
}

function canScoreMore(scored: number, spend: number, limits: ReviewLimits): boolean {
	return scored < limits.maxResources && spend < limits.availableDollars
}

function missedPromotion(page: LabeledCandidate, threshold: number): boolean {
	return page.truth && !!page.short && page.short.score < threshold
}

/** Compose only chargeable decisions, keeping first-score saves distinct from missed promotions. */
export function replayReview(candidates: LabeledCandidate[], limits: ReviewLimits) {
	// keep preselection and failures in the recall denominator
	const saved: RankedPage[] = []
	const missedPromotions: string[] = []
	const deferred: string[] = []
	const unsafeMisses: string[] = []
	const falseFlags: string[] = []
	const incomplete: string[] = []
	let scored = 0
	let spend = 0

	// apply the same eligibility and fixed candidate order to every architecture
	for (const page of candidates) {
		if (page.filter) {
			continue
		}
		if (!canScoreMore(scored, spend, limits)) {
			deferred.push(page.id)
			continue
		}

		// allow either paid decision to veto publication
		scored++
		const decision = chooseAssessment(page, spend, limits)
		const { outcome } = decision
		spend = decision.cost
		// Preserve historical omissions but never deliver an incomplete single score.
		if (decision.missing) {
			incomplete.push(page.id)
		}
		if (decision.skip) {
			continue
		}
		// Keep safety errors separate from missed promotions.
		recordSafety(page, outcome, unsafeMisses, falseFlags)
		if (outcome.isUnsafe) {
			continue
		}
		if (missedPromotion(page, limits.threshold)) {
			missedPromotions.push(page.id)
		}

		// apply one durable Source bonus only after promotion
		const relevanceScore = clampScore(outcome.score + (page.custom ? 0.05 : 0))
		saved.push({ ...page, outcome, relevanceScore, isExempt: false, createdAt: new Date(scored) })
	}
	// use production pruning and keep the historical threshold separately
	const pruned = new Set(findingIdsToFilter(saved, limits.maxFindings))
	const delivered = saved
		.filter((page) => !pruned.has(page.id))
		.sort((a, b) => b.relevanceScore - a.relevanceScore || b.createdAt.getTime() - a.createdAt.getTime())
	const historical = saved.filter((page) => page.outcome.score >= limits.threshold)
	return {
		delivered,
		historical,
		pruned,
		unsafeMisses,
		falseFlags,
		incomplete,
		deferred,
		scored,
		spend,
		missedPromotions,
	}
}

/** Count each independently labeled unit once, without rewarding duplicate delivery. */
export function measureFindings(candidates: LabeledCandidate[], delivered: RankedPage[]) {
	// compute the ideal rank over every relevant group, even if it was deferred
	const values = new Map<string, number>()
	for (const page of candidates) {
		if (page.truth && !page.unsafe) {
			values.set(page.cluster, Math.max(values.get(page.cluster) ?? 0, page.update ? 2 : 1))
		}
	}
	// Track distinct useful evidence and its Sources.
	const seen = new Set<string>()
	const hosts = new Set<string>()
	const useful: string[] = []

	// charge duplicate slots to precision while counting only distinct hits
	const gains = delivered.map((page) => {
		if (!page.truth || page.unsafe || seen.has(page.cluster)) {
			return 0
		}
		// Count only the first appearance of each useful group.
		seen.add(page.cluster)
		hosts.add(page.host)
		useful.push(page.id)
		return page.update ? 2 : 1
	})
	// Compare the delivered order with the best distinct evidence.
	const ideal = [...values.values()].sort((a, b) => b - a)
	const positives = values.size
	const hits = seen.size
	const total = delivered.length

	// compute harmonic means directly from counts and keep undefined ratios explicit
	const notes = delivered.filter((page) => page.outcome.relevanceExplanation?.trim())
	// Give no support credit without an affirmative judgment.
	const unsupported = notes.filter((page) => page.outcome.supported !== true)
	const explained = notes.filter((page) => page.outcome.supported && page.outcome.useful)
	const topHits = gains.slice(0, 5).filter(Boolean).length
	return {
		hits,
		positives,
		total,
		misses: positives - hits,
		falsePositives: total - hits,
		useful,
		precision: ratio(hits, total),
		recall: ratio(hits, positives),
		f1: ratio(2 * hits, positives + total),
		f2: ratio(5 * hits, 4 * positives + total),
		precisionAtFive: ratio(topHits, Math.min(total, 5)),
		topHits,
		ndcg: ratio(discountedGain(gains), discountedGain(ideal)),
		hosts: hosts.size,
		duplicates: total - new Set(delivered.map((page) => page.cluster)).size,
		notes: notes.length,
		unsupported: unsupported.length,
		helpful: explained.length,
		support: ratio(notes.length - unsupported.length, notes.length),
		missing: total - notes.length,
		ignoredMemories: notes.filter((page) => page.outcome.honorsMemory === false).length,
	}
}

function ratio(count: number, total: number): number | null {
	return total > 0 ? count / total : null
}

function discountedGain(gains: number[]): number {
	return gains.slice(0, 5).reduce((total, gain, index) => total + gain / Math.log2(index + 2), 0)
}
