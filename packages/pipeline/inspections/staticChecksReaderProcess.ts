// the static checks' child process. one Bun child reads the pinned files from its standard input one at a time
// and returns its checks' result. the child has no checkout or project configuration and runs no repository code
import { tmpdir } from "node:os"
import { runChildProcessRequest, toChildProcessEnvironment } from "@carlnotes/server/childProcessRequest"
import { createMemoryCollection } from "@carlnotes/server/memoryCollection"
import { startMemoryWatchdog } from "../childProcessMemory"
import { readSnapshotStream, type SnapshotFile, toSnapshotStream } from "./snapshotStream"
import { READER_MEMORY_LIMIT_BYTES, READER_TIME_LIMIT_MS } from "./sourceReader"

// the request that the child gets beside the files and the file count that makes a short stream an error
type StaticChecksMessage<Request> = { request: Request; fileCount: number }

/**
 * Returns the result of a reader's child script. Throws an error naming the reader if the child times out or stops.
 */
export function readStaticChecksInChildProcess<Result, Request>({
	childScriptUrl,
	request,
	files,
	readerName,
}: {
	childScriptUrl: URL
	request: Request
	files: Map<string, string> | SnapshotFile[]
	readerName: string
}): Promise<Result> {
	const staticChecksMessage: StaticChecksMessage<Request> = {
		request,
		fileCount: files instanceof Map ? files.size : files.length,
	}
	return runChildProcessRequest({
		scriptPath: Bun.fileURLToPath(childScriptUrl),
		request: staticChecksMessage,
		stdin: toSnapshotStream(files),
		env: toChildProcessEnvironment(tmpdir(), []),
		timeLimitMs: READER_TIME_LIMIT_MS,
		killSignal: "SIGKILL",
		toResult: (readerResult: Result) => readerResult,
		toTimeLimitError: () => new Error(`${readerName} reader timed out`),
		toExitError: () => new Error(`${readerName} reader stopped`),
	})
}

/**
 * Runs a reader's checks in its child script over the pinned files of standard input and sends the checks' result back.
 */
export function serveStaticChecksInChildProcess<Result, Request>(
	runStaticChecks: (request: Request, files: AsyncIterable<SnapshotFile>) => Promise<Result>,
): void {
	// run the checks under the memory limit and end with the parent
	process.on("message", async ({ request, fileCount }: StaticChecksMessage<Request>) => {
		await startMemoryWatchdog(READER_MEMORY_LIMIT_BYTES)
		process.send?.(await runStaticChecks(request, readEveryFile(fileCount)))
	})
	process.on("disconnect", () => process.exit(0))
	process.send?.({ status: "ready" })
}

// the files of the standard input. checks that saw only some of them must not report a result
async function* readEveryFile(fileCount: number): AsyncGenerator<SnapshotFile> {
	let readCount = 0
	const collectMemory = createMemoryCollection()
	for await (const snapshotFile of readSnapshotStream(Bun.stdin.stream())) {
		readCount += 1
		yield snapshotFile
		collectMemory()
	}

	// a stream that ends early drops files without an error of its own
	if (readCount !== fileCount) {
		throw new Error("the snapshot stream ended before its last file")
	}
}
