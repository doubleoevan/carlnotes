import { expect, test } from "bun:test"
import { reviewInBatches } from "./topicMemoryReviewProgress"

test("a rejected claim preserves paid siblings and retries only missing decisions in order", async () => {
	const calls: number[] = []
	const saved: number[][] = []
	const results: Record<number, number> = {}
	const save = async () => {
		saved.push(Object.values(results))
	}
	// Fail before the last two siblings and leave a skipped input out of the checkpoint.
	const run = (fail: boolean) =>
		reviewInBatches(
			[1, 2, 3, 4, 5, 6, 7, 8],
			() => true,
			async (n) => {
				calls.push(n)
				if (fail && n === 6) {
					throw Error("split")
				}
				return fail && n === 7 ? 0 : n
			},
			{ results, save, complete: (value) => value > 0 },
		)
	await expect(run(true)).rejects.toThrow("split")
	expect(saved).toEqual([
		[1, 2, 3, 4],
		[1, 2, 3, 4, 5, 8],
	])
	// The retry fills only the two missing positions.
	calls.length = 0
	expect(await run(false)).toEqual([1, 2, 3, 4, 5, 6, 7, 8])
	expect(calls).toEqual([6, 7])
})
