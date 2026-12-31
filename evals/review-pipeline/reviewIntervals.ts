import type { PairedDifference } from "./reviewDecision"

type PairedTopic = {
	topic: string
	// retain the aligned per-repeat observations for both policies
	differences: number[]
}
type IntervalOptions = { topics: PairedTopic[]; comparisons?: number; seed?: number }

/** Bootstrap the same Topics and repeat slots for both sides of a comparison. */
export function pairedTopicInterval({ topics, comparisons = 1, seed = 2560 }: IntervalOptions): PairedDifference {
	// reject partial repeats or duplicate Topics before claiming a paired estimate
	if (
		!topics.length ||
		new Set(topics.map((row) => row.topic)).size !== topics.length ||
		!Number.isInteger(comparisons) ||
		comparisons < 1
	) {
		throw Error("Expected distinct paired Topics")
	}
	// Give every Topic the same number of paired repeats.
	for (const { differences } of topics) {
		if (differences.length !== 3 || differences.some((value) => !Number.isFinite(value))) {
			throw Error("Missing paired repeat")
		}
	}

	// draw one Topic at a time and keep a Topic's repeated measurements together
	let state = seed
	function draw(length: number): number {
		state = (Math.imul(1664525, state) + 1013904223) >>> 0
		return Math.floor((state / 4294967296) * length)
	}
	// Resample whole Topics before drawing their three attempts.
	const samples = Array.from({ length: 10000 }, () => {
		let total = 0
		for (let index = 0; index < topics.length; index++) {
			const { differences } = topics[draw(topics.length)] as PairedTopic
			// Keep each difference paired across writers.
			for (let slot = 0; slot < 3; slot++) {
				total += Number(differences[draw(3)])
			}
		}
		return total / (topics.length * 3)
	}).sort((a, b) => a - b)

	// adjust both tails when reporting simultaneous contrasts
	const margin = Math.floor((samples.length * 0.025) / comparisons)
	const total = topics.flatMap((row) => row.differences).reduce((sum, change) => sum + change, 0)
	return {
		mean: total / (3 * topics.length),
		low: Number(samples[margin]),
		high: Number(samples[samples.length - 1 - margin]),
	}
}

// One row per exchangeable evidence group. Sample it once for both arms and all three repeat slots.
type Counts = { hits: number; retained: number; positives: number }
type PairedCluster = { candidate: Counts[]; reference: Counts[] }
type PairedList = { topic: string; clusters: PairedCluster[] }

/** Account for shared evidence within each Topic when comparing delivered F2 or precision. */
export function pairedDeliveryInterval(
	lists: PairedList[],
	metric: "f2" | "precision",
	comparisons = 1,
): PairedDifference {
	// Reject partial lists before sampling, including a missing repeat on either side.
	if (
		!lists.length ||
		new Set(lists.map((list) => list.topic)).size !== lists.length ||
		!Number.isSafeInteger(comparisons) ||
		comparisons < 1
	) {
		throw Error("Invalid comparison")
	}
	// Refuse partial repeats before drawing any samples.
	for (const list of lists) {
		if (
			!list.clusters.length ||
			list.clusters.some((pair) => pair.reference.length !== 3 || pair.candidate.length !== 3)
		) {
			throw Error("Missing review cluster")
		}
	}

	// Draw Topic, evidence and repeat positions once per paired contrast.
	let state = 2560
	function sampleIndex(size: number): number {
		state = (Math.imul(1664525, state) + 1013904223) >>> 0
		return Math.floor((state / 4294967296) * size)
	}
	// Convert each draw to the same metric used for selection.
	function score(hits: number, retained: number, positives: number): number {
		return metric === "f2" ? (5 * hits) / (4 * positives + retained) : hits / retained
	}
	function repeatDifference(sampled: PairedCluster[], repeat: number): number {
		let candidateHits = 0,
			candidateRetained = 0,
			referenceHits = 0,
			referenceRetained = 0,
			positives = 0
		for (const pair of sampled) {
			const first = pair.candidate[repeat] as Counts
			const second = pair.reference[repeat] as Counts
			if (first.positives !== second.positives) {
				throw Error("Different paired labels")
			}
			// Count the same evidence before converting to rates.
			positives += first.positives
			candidateHits += first.hits
			candidateRetained += first.retained
			referenceHits += second.hits
			referenceRetained += second.retained
		}
		return score(candidateHits, candidateRetained, positives) - score(referenceHits, referenceRetained, positives)
	}
	// Preserve the original draw for the reported mean.
	function difference(randomize: boolean): number {
		let total = 0
		for (let topic = 0; topic < lists.length; topic++) {
			const { clusters } = lists[randomize ? sampleIndex(lists.length) : topic] as PairedList
			const sampled = randomize ? clusters.map(() => clusters[sampleIndex(clusters.length)] as PairedCluster) : clusters
			for (let slot = 0; slot < 3; slot++) {
				// Sum counts before converting to rates. Do not average row-level precision.
				const repeat = randomize ? sampleIndex(3) : slot
				total += repeatDifference(sampled, repeat)
			}
		}
		return total / (lists.length * 3)
	}
	// Undefined denominators stay undefined. Never credit them as a perfect outcome.
	const mean = difference(false)
	const samples = Array.from({ length: 10000 }, () => difference(true))
		.filter(Number.isFinite)
		.sort((a, b) => a - b)
	// Refuse an interval when no paired denominator survives.
	if (!Number.isFinite(mean) || !samples.length) {
		throw Error("No comparable delivery rate")
	}
	const margin = Math.floor((samples.length * 0.025) / comparisons)
	return { mean, low: Number(samples[margin]), high: Number(samples[samples.length - 1 - margin]) }
}
