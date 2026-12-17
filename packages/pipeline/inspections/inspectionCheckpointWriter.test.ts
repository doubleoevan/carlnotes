import { expect, test } from "bun:test"
import { toFreshInspectionFindingPass } from "./inspectionCheckpoint"
import {
	createInspectionCheckpointWriter,
	flushInspectionCheckpoint,
	INSPECTION_CHECKPOINT_INTERVAL_MS,
} from "./inspectionCheckpointWriter"

function toCheckpointEntry(
	revision: number,
): Parameters<ReturnType<typeof createInspectionCheckpointWriter>["enqueue"]>[0] {
	const findingPass = toFreshInspectionFindingPass(30)
	return { revision, checkpoint: { pass: { ...findingPass, step: revision }, architecture: null, rechecks: null } }
}

test("a slow upload advances independently and the shutdown drain awaits only the newest revision", async () => {
	const started: number[] = []
	const ready = Promise.withResolvers<void>()
	const writer = createInspectionCheckpointWriter({
		now: () => 0,
		save: async ({ revision }) => {
			started.push(revision)
			await ready.promise
			return 17
		},
	})
	// replace a pending revision while the first request is still active.
	for (const revision of [1, 2, 3, 2]) {
		writer.enqueue(toCheckpointEntry(revision))
	}
	// drain the newest queued revision after the active save.
	const drained = writer.flush()
	expect(started).toEqual([1])
	ready.resolve()
	await drained
	await writer.flush()
	expect(started).toEqual([1, 3])
})

test("ordinary saves wait thirty seconds, and a failed upload never stops a later save", async () => {
	let time = 0
	const started: number[] = []
	const writer = createInspectionCheckpointWriter({
		now: () => time,
		save: async ({ revision }) => {
			started.push(revision)
			if (revision === 1) {
				throw new Error("storage unavailable")
			}
			return 12
		},
	})
	// Permit a second ordinary save exactly at the interval.
	writer.enqueue(toCheckpointEntry(1))
	await Bun.sleep(0)
	expect(INSPECTION_CHECKPOINT_INTERVAL_MS).toBe(30_000)
	time = 30_000
	// leave an ordinary save queued just before the next interval.
	writer.enqueue(toCheckpointEntry(2))
	await Bun.sleep(0)
	time += 29_999
	writer.enqueue(toCheckpointEntry(3))
	expect(started).toEqual([1, 2])
	await writer.flush()
	expect(started).toEqual([1, 2, 3])
})

test("shutdown bounds an in-flight flush and a completed flush releases the timer", async () => {
	// Trigger shutdown after the activity started waiting for its last write.
	const controller = new AbortController()
	const ready = Promise.withResolvers<void>()
	const pending = flushInspectionCheckpoint(() => ready.promise, controller.signal, 5)
	controller.abort()
	await pending
	ready.resolve()

	// preserve a successful shutdown flush within the remaining grace.
	let hasSavedCheckpoint = false
	await flushInspectionCheckpoint(
		async () => {
			await Bun.sleep(1)
			hasSavedCheckpoint = true
		},
		controller.signal,
		1000,
	)
	expect(hasSavedCheckpoint).toBe(true)
}, 2000)
