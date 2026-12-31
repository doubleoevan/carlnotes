import { expect, test } from "bun:test"
import { compareFrozenReviews } from "./reviewMatrix"

const judgment = { score: 0.8, isUnsafe: false, cost: 0.002, hasNote: true, useful: true, supported: true }
const row = {
	id: "P001",
	cluster: "C1",
	host: "H1",
	truth: true,
	unsafe: false,
	update: false,
	custom: false,
	filter: null,
	assessments: { full: judgment },
}
const batches = [1, 2, 3].map((slot) => ({
	topic: "T1",
	slot,
	group: "public",
	maxFindings: 10,
	availableDollars: 0.48,
	pages: [row],
}))
const sample = { policies: [{ name: "single", full: "full" }], threshold: 0.6, batches }

test("measure a complete matched matrix without bodies, URLs or answer text", () => {
	const result = compareFrozenReviews(sample)
	expect(result).toHaveLength(3)
	expect(result[0]?.measures).toMatchObject({ hits: 1, f2: 1, helpful: 1, unsupported: 0 })
	expect(() => compareFrozenReviews({ ...sample, batches: batches.slice(1) })).toThrow()
	expect(() => compareFrozenReviews({ ...sample, batches: [...batches, batches[0]] })).toThrow()
})

test("reject altered populations, missing judgments, extra content and missing calls", () => {
	for (const change of [
		{ truth: false },
		{ content: "text" },
		{ assessments: {} },
		{ assessments: { full: { ...judgment, useful: undefined } } },
	]) {
		// Prevent a partial arm from silently reducing the denominator.
		const changed = batches.map((batch) => (batch.slot === 1 ? { ...batch, pages: [{ ...row, ...change }] } : batch))
		expect(() => compareFrozenReviews({ ...sample, batches: changed })).toThrow()
	}
	expect(() =>
		compareFrozenReviews({ ...sample, policies: [{ name: "pair", short: "absent", full: "full" }] }),
	).toThrow()
})
