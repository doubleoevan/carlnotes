// The static checks' child process: one Bun child with no checkout, no project configuration and no repository code
// run, which reads the pinned files and returns its checks' result
import { tmpdir } from "node:os"
import { runChildProcessRequest, toChildProcessEnvironment } from "@carlnotes/server/childProcessRequest"
import { startMemoryWatchdog } from "../childProcessMemory"

// how long a reader may run before it is killed, and the memory its child may use before it ends itself
const READER_TIME_LIMIT_MS = 90000
const READER_MEMORY_LIMIT_BYTES = 768 * 1024 * 1024

/**
 * Returns the result of a reader's child script over the pinned files, or throws an error naming the reader if the
 * child runs out of time or stops.
 */
export function readStaticChecksInChildProcess<Result, Input = Map<string, string>>({
	childScriptUrl,
	files: snapshotFiles,
	readerName,
}: {
	childScriptUrl: URL
	files: Input
	readerName: string
}): Promise<Result> {
	return runChildProcessRequest({
		scriptPath: Bun.fileURLToPath(childScriptUrl),
		request: snapshotFiles,
		env: toChildProcessEnvironment(tmpdir(), []),
		timeLimitMs: READER_TIME_LIMIT_MS,
		killSignal: "SIGKILL",
		toResult: (readerResult: Result) => readerResult,
		toTimeLimitError: () => new Error(`${readerName} reader timed out`),
		toExitError: () => new Error(`${readerName} reader stopped`),
	})
}

/**
 * Runs a reader's checks in its child script: reads the pinned files over IPC without a checkout or project
 * configuration, and sends the checks' result back.
 */
export function serveStaticChecksInChildProcess<Result, Input = Map<string, string>>(
	runStaticChecks: (snapshotFiles: Input) => Result,
): void {
	// read the files under the memory limit, and end with the parent
	process.on("message", async (snapshotFiles: Input) => {
		await startMemoryWatchdog(READER_MEMORY_LIMIT_BYTES)
		process.send?.(runStaticChecks(snapshotFiles))
	})
	process.on("disconnect", () => process.exit(0))
	process.send?.({ status: "ready" })
}
