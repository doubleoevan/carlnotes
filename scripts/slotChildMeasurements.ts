// measure the child processes that a benchmark slot starts
import { AsyncLocalStorage } from "node:async_hooks"
import { readFileSync } from "node:fs"
import { basename } from "node:path"
import { readLinuxPeakResidentBytes } from "@carlnotes/pipeline/inspections/readerTreeMemory"
import type { ReaderMeasurements } from "./inspectionReaderBenchmark"

// each process that a slot starts, by its script, and the field prefix that its measurements take
const MEASURED_CHILD_NAMES: Readonly<Record<string, string>> = {
	"inspectionSnapshotChild.ts": "snapshotChild",
	"incrementalCloneReaderChild.ts": "cloneSearchChild",
	"qualityReaderChild.ts": "staticCheckChild",
	"securityReaderChild.ts": "staticCheckChild",
}

// how often a child's high-water mark is read
const CHILD_SAMPLE_INTERVAL_MS = 20

// the measurements of the children that the current slot starts
const slotChildMeasurements = new AsyncLocalStorage<Promise<ReaderMeasurements>[]>()

/**
 * Runs a slot and adds the measurements of each known child that the slot starts to the list.
 */
export function measureSlotChildren<SlotResult>(
	childMeasurements: Promise<ReaderMeasurements>[],
	runSlot: () => Promise<SlotResult>,
): Promise<SlotResult> {
	measureSpawnedChildren()
	return slotChildMeasurements.run(childMeasurements, runSlot)
}

let isMeasuringSpawns = false

// wrap the spawn once. a slot's children are measured with no change to the code that starts the children
function measureSpawnedChildren(): void {
	if (isMeasuringSpawns) {
		return
	}

	// measure a known child for the slot that starts the child
	isMeasuringSpawns = true
	const spawnProcess = Bun.spawn
	Bun.spawn = ((spawnCommand: string[], spawnOptions: Parameters<typeof Bun.spawn>[1]) => {
		const childProcess = spawnProcess(spawnCommand, spawnOptions)

		// Match the script after Bun's optional heap flag so a compact child is still measured.
		const script = spawnCommand[spawnCommand[1] === "--smol" ? 2 : 1]
		const childName = MEASURED_CHILD_NAMES[basename(script ?? "")]
		if (childName) {
			slotChildMeasurements.getStore()?.push(measureChild(childProcess, childName))
		}
		return childProcess
	}) as typeof Bun.spawn
}

// the peak resident memory and the wall time of a child, read no matter how the child ends
async function measureChild(childProcess: Bun.Subprocess, childName: string): Promise<ReaderMeasurements> {
	// Linux adds the parent's memory to a child's final usage. read the child's own high-water mark while the child runs
	const startedAtMs = performance.now()
	let peakResidentBytes = 0
	const samplePeak = (): void => {
		peakResidentBytes = Math.max(peakResidentBytes, readProcessPeakResidentBytes(childProcess.pid))
	}
	const sampleTimer = setInterval(samplePeak, CHILD_SAMPLE_INTERVAL_MS)

	// take the last sample right before the parent stops the child
	const stopChild = childProcess.kill.bind(childProcess)
	childProcess.kill = (stopSignal) => {
		samplePeak()
		stopChild(stopSignal)
	}

	// wait for the exit and then read macOS's own high-water mark. the macOS mark starts at the child
	await childProcess.exited.catch(() => {})
	clearInterval(sampleTimer)
	if (process.platform === "darwin") {
		peakResidentBytes = childProcess.resourceUsage()?.maxRSS ?? 0
	}
	return {
		[`${childName}PeakResidentBytes`]: peakResidentBytes,
		[`${childName}WallMs`]: Math.round(performance.now() - startedAtMs),
	}
}

// a running process's high-water mark. the mark is 0 outside Linux and once the process is gone
function readProcessPeakResidentBytes(processId: number): number {
	if (process.platform !== "linux") {
		return 0
	}

	// the process can end between two samples
	try {
		return readLinuxPeakResidentBytes(readFileSync(`/proc/${processId}/status`, "utf8"))
	} catch {
		return 0
	}
}
