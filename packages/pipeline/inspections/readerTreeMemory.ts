// measure the memory of the source reader's process tree during a run and the tree's high-water mark after the run
import { readdir, readFile } from "node:fs/promises"
import { readProcessTree } from "../processTree"

// the measurements of one read, by name
export type ReaderMetrics = Record<string, number>

/**
 * Converts a raw peak of resident memory to bytes. Darwin reports bytes and Linux reports kibibytes.
 */
export function toPeakResidentBytes(rawPeakResidentMemory: number, hostPlatform: NodeJS.Platform): number {
	return hostPlatform === "darwin" ? rawPeakResidentMemory : rawPeakResidentMemory * 1024
}

/**
 * Records the peak of the tree's summed resident memory, including descendants in separate process groups.
 */
export async function sampleReaderTree(
	readerProcess: Bun.Subprocess,
	readerMetrics: ReaderMetrics,
): Promise<Set<number>> {
	// read only the tree on Linux, including children started by any thread
	if (process.platform === "linux") {
		return sampleLinuxReaderTree(readerProcess, readerMetrics)
	}
	const { ids: readerProcessIds, rss: treeResidentKiB } = await readProcessTree(readerProcess.pid)
	readerMetrics.peakResidentBytes = Math.max(readerMetrics.peakResidentBytes ?? 0, treeResidentKiB * 1024)
	return readerProcessIds
}

async function sampleLinuxReaderTree(
	readerProcess: Bun.Subprocess,
	readerMetrics: ReaderMetrics,
): Promise<Set<number>> {
	// sum the tree's resident memory with asynchronous reads. the worker handles heartbeats between the reads
	const readerProcessIds = new Set([readerProcess.pid])
	let treeResidentKiB = 0
	for (const processId of readerProcessIds) {
		// tolerate a child exiting between enumeration and sampling
		try {
			// add the current resident pages and retain the root high-water mark
			const processStatus = await readFile(`/proc/${processId}/status`, "utf8")
			treeResidentKiB += Number(/^VmRSS:\s+(\d+)/m.exec(processStatus)?.[1] ?? 0)
			if (processId === readerProcess.pid) {
				recordPeakResidentMemory(processStatus, readerMetrics)
			}

			// include descendants created by any thread
			const threadIds = await readdir(`/proc/${processId}/task`)
			for (const threadId of threadIds) {
				await addChildProcessIds(readerProcessIds, `/proc/${processId}/task/${threadId}/children`)
			}
		} catch {}
	}

	// keep the larger of this sample's sum and the earlier peak
	if (treeResidentKiB) {
		readerMetrics.peakResidentBytes = Math.max(
			readerMetrics.peakResidentBytes ?? 0,
			toPeakResidentBytes(treeResidentKiB, "linux"),
		)
	}
	return readerProcessIds
}

async function addChildProcessIds(readerProcessIds: Set<number>, threadChildrenPath: string): Promise<void> {
	try {
		// collect positive process IDs while the thread still exists
		const childProcessIdList = await readFile(threadChildrenPath, "utf8")
		for (const childProcessIdText of childProcessIdList.trim().split(/\s+/)) {
			if (Number(childProcessIdText) > 0) {
				readerProcessIds.add(Number(childProcessIdText))
			}
		}
	} catch {}
}

export function recordPeakResidentMemory(processStatus: string, readerMetrics: ReaderMetrics): void {
	const peakResidentBytes = readLinuxPeakResidentBytes(processStatus)
	if (peakResidentBytes) {
		readerMetrics.peakResidentBytes = Math.max(readerMetrics.peakResidentBytes ?? 0, peakResidentBytes)
	}
}

/**
 * Reads a Linux process's high-water mark in bytes from its status file, or 0 if the file has none.
 */
export function readLinuxPeakResidentBytes(processStatus: string): number {
	return toPeakResidentBytes(Number(/^VmHWM:\s+(\d+)/m.exec(processStatus)?.[1] ?? 0), "linux")
}
