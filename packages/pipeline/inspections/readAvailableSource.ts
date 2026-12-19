// read a selection through the source reader. split a failed run until each file that cannot be read is alone
import type { InspectionKind } from "@carlnotes/contracts/enums"
import type { SourceReaderResult } from "@carlnotes/contracts/sourceReader"
import { createMemoryCollection } from "@carlnotes/server/memoryCollection"
import { type InspectionSourceRead, joinSourceReads } from "./inspectionSourceRead"
import {
	countMappedFiles,
	type InspectionSourceReaderOptions,
	readSourceBatch,
	toOutputBudget,
} from "./inspectionSourceReader"
import { isResolverManifestPath, SourceReaderSetupError } from "./sourceReader"

// the reads of the snapshots in memory
const snapshotReads = new WeakMap<Map<string, string>, Promise<InspectionSourceRead>>()

/**
 * Reads a whole snapshot once for the steps that have no read plan. The snapshot keeps the files that cannot be read.
 */
export function readSnapshotSource({
	snapshotFiles,
	inspectionKind,
	signal,
}: {
	snapshotFiles: Map<string, string>
	inspectionKind: InspectionKind
	signal?: AbortSignal
}): Promise<InspectionSourceRead> {
	// a read under way or finished is shared
	const snapshotRead = snapshotReads.get(snapshotFiles)
	if (snapshotRead) {
		return snapshotRead
	}

	// a failed read is not kept. a retry reads again
	const readerOptions = { files: new Map(snapshotFiles), inspectionKind, metrics: {}, signal, onFailed: () => {} }
	const startedRead = readAvailableSource(readerOptions).catch((error) => {
		snapshotReads.delete(snapshotFiles)
		throw error
	})
	snapshotReads.set(snapshotFiles, startedRead)
	return startedRead
}

/**
 * Reads the files. Splits a failed run until each file that cannot be read is alone.
 */
export async function readAvailableSource(
	options: InspectionSourceReaderOptions,
	readBatch = readSourceBatch,
): Promise<InspectionSourceRead> {
	// every batch resolves its imports against the whole selection. the batches share one output budget
	const unreadPaths = new Set<string>()
	const readerResults: SourceReaderResult[] = []
	const collectMemory = createMemoryCollection()
	const outputBudget = toOutputBudget(options.files)
	let selectedFiles = options.files

	// read one batch and record the files that the binary itself could not read
	const readBatchFiles = async (batchFiles: Map<string, string>): Promise<void> => {
		const readerResult = await readBatch({ ...options, files: batchFiles, selectedFiles, outputBudget })
		readerResults.push(readerResult)
		for (const { path } of readerResult.unreadPaths) {
			unreadPaths.add(path)
		}
	}

	// a healthy read is never split
	try {
		await readBatchFiles(options.files)
	} catch (error) {
		// a read that has no callback for its unread files is not split
		throwUnlessBatchFailed(error, options.signal)
		if (!options.onFailed) {
			throw error
		}

		// every batch streams the manifests. read the manifests alone first.
		// no split could isolate a file if the manifests fail together. the manifests stay unread and out of every stream
		const manifestEntries = [...options.files].filter(([filePath]) => isResolverManifestPath(filePath))
		const sourceEntries = [...options.files].filter(([filePath]) => !isResolverManifestPath(filePath))
		const areManifestsReadable = await readBatchSafely(manifestEntries, readBatchFiles, options.signal)

		// set aside manifests that fail on their own
		if (!areManifestsReadable) {
			for (const [path] of manifestEntries) {
				unreadPaths.add(path)
			}
			selectedFiles = new Map(sourceEntries)
		}

		// read the source files whole once more if the manifests were set aside.
		// split the source files if this second read fails or if the manifests were readable
		const isSourceRead = !areManifestsReadable && (await readBatchSafely(sourceEntries, readBatchFiles, options.signal))
		if (!isSourceRead) {
			await isolateUnreadableFiles(sourceEntries, readBatchFiles, unreadPaths, options.signal)
		}
	}
	options.signal?.throwIfAborted()

	// take the unread files out of the selection. only the files that have an entry stay
	for (const path of unreadPaths) {
		options.files.delete(path)
	}

	// name the unread files and throw an error if no file is left to read
	if (unreadPaths.size) {
		options.onFailed?.([...unreadPaths])
	}
	if (!options.files.size) {
		throw new Error("Inspection source unavailable")
	}

	// join the batches into one read
	const sourceRead = joinSourceReads(readerResults, unreadPaths)
	countMappedFiles(sourceRead, options.metrics)
	collectMemory()
	return sourceRead
}

async function isolateUnreadableFiles(
	entries: [string, string][],
	readBatchFiles: (files: Map<string, string>) => Promise<void>,
	unreadPaths: Set<string>,
	signal?: AbortSignal,
): Promise<void> {
	// a failing file that is alone is the unreadable file
	if (entries.length <= 1) {
		if (entries[0]) {
			unreadPaths.add(entries[0][0])
		}
		return
	}

	// read each half and split only the half that fails again
	const middle = Math.floor(entries.length / 2)
	for (const batch of [entries.slice(0, middle), entries.slice(middle)]) {
		signal?.throwIfAborted()
		try {
			await readBatchFiles(new Map(batch))
		} catch (error) {
			// a half that fails on its own is split again
			throwUnlessBatchFailed(error, signal)
			await isolateUnreadableFiles(batch, readBatchFiles, unreadPaths, signal)
		}
	}
}

// read one batch alone and return whether the batch could be read. an empty batch has nothing to read
async function readBatchSafely(
	fileEntries: [string, string][],
	readBatchFiles: (files: Map<string, string>) => Promise<void>,
	signal?: AbortSignal,
): Promise<boolean> {
	// read the batch if it has files
	try {
		if (fileEntries.length) {
			await readBatchFiles(new Map(fileEntries))
		}
		return true
	} catch (error) {
		// a batch that fails on its own stays unread
		throwUnlessBatchFailed(error, signal)
		return false
	}
}

// a Stop or a binary that cannot run ends the whole read. neither is the fault of the batch
function throwUnlessBatchFailed(error: unknown, signal?: AbortSignal): void {
	signal?.throwIfAborted()
	if (error instanceof SourceReaderSetupError) {
		throw error
	}
}
