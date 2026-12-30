// the static checks' child process. one Bun child reads the pinned files from its standard input one at a time
// and returns its checks' result. the child has no checkout or project configuration and runs no repository code
import { tmpdir } from "node:os"
import {
	endWithParentOnly,
	runChildProcessRequest,
	toChildProcessEnvironment,
} from "@carlnotes/server/childProcessRequest"
import { createMemoryCollection } from "@carlnotes/server/memoryCollection"
import { startMemoryWatchdog } from "../childProcessMemory"
import { readSnapshotStream, type SnapshotFile, toSnapshotStream } from "./snapshotStream"
import { READER_MEMORY_LIMIT_BYTES, READER_TIME_LIMIT_MS } from "./sourceReader"

// the request that the child gets beside the files, the file count that makes a short stream an error and the count of
// the list parts that follow the request
type StaticChecksMessage<Request> = { request: Request; fileCount: number; listPartCount: number }

// the next items of one long list of the request and the keys that lead from the request to the list
type RequestListPart = { listKeys: string[]; items: unknown[] }

// a list with more items leaves the request and follows in parts of this many items. a child that reads one message
// uses about twice the message's bytes of memory beside the values that the message holds
const LIST_PART_ITEMS = 256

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
	// send the request without its long lists. the lists follow in parts
	const listParts: RequestListPart[] = []
	const shortRequest = takeLongLists(request, [], listParts) as Request
	const staticChecksMessage: StaticChecksMessage<Request> = {
		request: shortRequest,
		fileCount: files instanceof Map ? files.size : files.length,
		listPartCount: listParts.length,
	}
	return runChildProcessRequest({
		scriptPath: Bun.fileURLToPath(childScriptUrl),
		request: staticChecksMessage,
		requestParts: listParts,
		// Collect the transient comparison and clone data sooner on large Quality reads.
		preferSmallHeap: readerName === "Quality" && staticChecksMessage.fileCount > 10000,
		stdin: toSnapshotStream(files),
		env: toChildProcessEnvironment(tmpdir(), []),
		timeLimitMs: READER_TIME_LIMIT_MS,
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
	// put each list part back into the request. run the checks under the memory limit once no part is missing
	let staticChecksMessage: StaticChecksMessage<Request> | undefined
	let addedPartCount = 0
	process.on("message", async (childMessage: StaticChecksMessage<Request> | RequestListPart) => {
		// the first message is the request. every later message is a list part
		if ("listKeys" in childMessage) {
			addListPart(staticChecksMessage?.request, childMessage)
			addedPartCount += 1
		} else {
			staticChecksMessage = childMessage
		}

		// wait for the parts that are still missing
		if (!staticChecksMessage || addedPartCount < staticChecksMessage.listPartCount) {
			return
		}

		// the request is whole. read the files and send the result back
		const { request, fileCount } = staticChecksMessage
		// Release the message envelope and decoded IPC buffers before the source stream.
		staticChecksMessage = undefined
		if (fileCount > 10000) {
			Bun.gc(true)
		}
		await startMemoryWatchdog(READER_MEMORY_LIMIT_BYTES)
		process.send?.(await runStaticChecks(request, readEveryFile(fileCount)))
	})

	// end with the parent
	endWithParentOnly()
	process.send?.({ status: "ready" })
}

// copy a value of the request without its long lists and add the items of each long list to the parts in order.
// a list inside an item of a list stays in the item
function takeLongLists(requestValue: unknown, listKeys: string[], listParts: RequestListPart[]): unknown {
	if (Array.isArray(requestValue)) {
		if (requestValue.length <= LIST_PART_ITEMS) {
			return requestValue
		}

		// the items in parts and an empty list in the place of the long list
		for (let firstItemIndex = 0; firstItemIndex < requestValue.length; firstItemIndex += LIST_PART_ITEMS) {
			listParts.push({ listKeys, items: requestValue.slice(firstItemIndex, firstItemIndex + LIST_PART_ITEMS) })
		}
		return []
	}

	// look for long lists in the fields of a plain object alone. a map, a set and an error are sent whole
	if (Object.getPrototypeOf(requestValue ?? 0) !== Object.prototype) {
		return requestValue
	}
	return Object.fromEntries(
		Object.entries(requestValue as object).map(([fieldKey, fieldValue]) => [
			fieldKey,
			takeLongLists(fieldValue, [...listKeys, fieldKey], listParts),
		]),
	)
}

// add a part's items to the end of the part's list in the request
function addListPart(request: unknown, { listKeys, items }: RequestListPart): void {
	const requestList = listKeys.reduce(
		(requestValue, listKey) => (requestValue as Record<string, unknown>)[listKey],
		request,
	) as unknown[]
	requestList.push(...items)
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
