import { execFile } from "node:child_process"
import { promisify } from "node:util"

// read only process identities and memory, never command arguments
const executeProcessList = promisify(execFile)
const PROCESS_SAMPLE_TIMEOUT_MS = 5000
/** Counts resident memory for the root process and its descendants, including helper process groups. */
export async function readProcessTree(
	rootProcessId: number,
	abortSignal?: AbortSignal,
): Promise<{ ids: Set<number>; rss: number }> {
	const { stdout: processListText } = await executeProcessList("ps", ["-axo", "pid=,ppid=,rss="], {
		signal: abortSignal,
		timeout: PROCESS_SAMPLE_TIMEOUT_MS,
		maxBuffer: 4 * 1024 * 1024,
	})

	// read process IDs, parent IDs and resident sizes from the same sample
	const processRows = processListText
		.trim()
		.split("\n")
		.map((processLine) => processLine.trim().split(/\s+/u).map(Number))

	// start the tree with the reader or renderer
	const processIds = new Set([rootProcessId])
	let previousProcessCount = 0

	// follow parent links until no new descendants appear
	while (previousProcessCount !== processIds.size) {
		previousProcessCount = processIds.size
		for (const [processId, parentProcessId] of processRows) {
			if (processId && parentProcessId && processIds.has(parentProcessId)) {
				processIds.add(processId)
			}
		}
	}

	// total resident memory only for a sample containing the root
	const treeResidentKiB = processRows.reduce(
		(totalResidentKiB, [processId, , residentKiB]) =>
			totalResidentKiB + (processId && processIds.has(processId) ? (residentKiB ?? 0) : 0),
		0,
	)
	if (!processRows.some(([processId]) => processId === rootProcessId)) {
		throw Error("Process is missing from the resource sample")
	}
	return { ids: processIds, rss: treeResidentKiB }
}
