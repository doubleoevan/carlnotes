import { countInspectionMetric, inspectionAttempt } from "@carlnotes/server/inspectionRetry"
import { warnCheckpointFailure } from "@carlnotes/server/monitoring"
import type { InspectionCheckpoint } from "./inspectionCheckpoint"

export const INSPECTION_CHECKPOINT_INTERVAL_MS = 30_000
type InspectionCheckpointWrite = { checkpoint: InspectionCheckpoint; revision: number }
type InspectionCheckpointWriterOptions = {
	save: (entry: InspectionCheckpointWrite) => Promise<number>
	now?: () => number
}

/** Coalesces immutable revisions and drains one writer when the pass leaves. */
export function createInspectionCheckpointWriter({ save, now = Date.now }: InspectionCheckpointWriterOptions): {
	enqueue: (entry: InspectionCheckpointWrite) => void
	flush: () => Promise<void>
} {
	let pendingWrite: InspectionCheckpointWrite | undefined
	let activeWrite: Promise<void> | undefined
	let timer: ReturnType<typeof setTimeout> | undefined
	let lastSaveStartedAtMs = -Infinity
	// track the newest requested and confirmed progress separately.
	let savedStep = 0
	let newestWrite: InspectionCheckpointWrite | undefined
	let savedRevision = 0
	let isDraining = false

	// run a single upload outside the caller's step
	async function uploadCheckpoint(entry: InspectionCheckpointWrite): Promise<void> {
		lastSaveStartedAtMs = now()
		try {
			const uploadedBytes = await save(entry)
			countInspectionMetric("checkpointBytes", uploadedBytes)
			savedStep = entry.checkpoint.pass.step
			savedRevision = entry.revision
			// Recompute lag against the latest pending work.
			const metrics = inspectionAttempt.getStore()?.metrics
			if (metrics) {
				metrics.checkpointLag = Math.max(0, (newestWrite?.checkpoint.pass.step ?? 0) - savedStep)
			}
		} catch {
			// report a cache failure without interrupting the finder.
			countInspectionMetric("checkpointFailures")
			warnCheckpointFailure()
		} finally {
			countInspectionMetric("checkpointMs", now() - lastSaveStartedAtMs)
		}
	}

	// select the newest pending revision only when it can start
	function scheduleCheckpointUpload(): void {
		if (!pendingWrite || activeWrite || timer) {
			return
		}
		// measure the interval from the last upload start.
		const saveDelayMs = lastSaveStartedAtMs + INSPECTION_CHECKPOINT_INTERVAL_MS - now()
		if (!isDraining && saveDelayMs > 0) {
			timer = setTimeout(() => {
				timer = undefined
				scheduleCheckpointUpload()
			}, saveDelayMs)
			return
		}

		// serialize even a final save behind the current one
		const nextWrite = pendingWrite
		pendingWrite = undefined
		activeWrite = uploadCheckpoint(nextWrite).finally(() => {
			activeWrite = undefined
			scheduleCheckpointUpload()
		})
	}

	return {
		enqueue(entry: InspectionCheckpointWrite): void {
			// copy mutable tool arrays before the pass advances
			if (entry.revision <= (newestWrite?.revision ?? 0)) {
				return
			}
			// Snapshot the newest mutable pass for the writer.
			newestWrite = structuredClone(entry)
			pendingWrite = newestWrite
			const metrics = inspectionAttempt.getStore()?.metrics
			if (metrics) {
				metrics.checkpointLag = Math.max(0, entry.checkpoint.pass.step - savedStep)
				metrics.checkpointPeakLag = Math.max(metrics.checkpointPeakLag ?? 0, metrics.checkpointLag)
			}
			scheduleCheckpointUpload()
		},
		async flush(): Promise<void> {
			// bypass only the normal interval
			isDraining = true
			if (!activeWrite && newestWrite && newestWrite.revision > savedRevision) {
				pendingWrite = newestWrite
			}
			// cancel the interval timer before draining pending work.
			clearTimeout(timer)
			timer = undefined
			scheduleCheckpointUpload()
			while (activeWrite) {
				await activeWrite
			}
			isDraining = false
		},
	}
}

/** Bound the last write by the time left before shutdown, even if shutdown starts during the flush. */
export async function flushInspectionCheckpoint(
	flush: (() => Promise<void>) | undefined,
	signal: AbortSignal | undefined,
	graceMs: number,
): Promise<void> {
	if (!flush) {
		return
	}
	if (!signal) {
		await flush()
		return
	}
	// race only after cancellation, and release the timer when a successful upload wins.
	const timeout = Promise.withResolvers<void>()
	let timer: ReturnType<typeof setTimeout> | undefined
	const startShutdownTimer = (): void => {
		timer = setTimeout(timeout.resolve, Math.max(0, graceMs))
	}
	// handle a cancellation that preceded the flush.
	if (signal.aborted) {
		startShutdownTimer()
	} else {
		signal.addEventListener("abort", startShutdownTimer, { once: true })
	}
	// Dispose of the listener and timer after either outcome.
	try {
		await Promise.race([flush(), timeout.promise])
	} finally {
		clearTimeout(timer)
		signal.removeEventListener("abort", startShutdownTimer)
	}
}
