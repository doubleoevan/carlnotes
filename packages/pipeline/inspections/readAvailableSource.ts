// read a selection through the source reader. split a failed run until each file that cannot be read is alone, read the
// other files together once more, and degrade the read if the source reader cannot run
import type { InspectionKind } from "@carlnotes/contracts/enums"
import type { SourceReaderResult } from "@carlnotes/contracts/sourceReader"
import { createMemoryCollection } from "@carlnotes/server/memoryCollection"
import { runWithRetries } from "@carlnotes/server/retry"
import { type InspectionSourceRead, joinSourceReads, toDegradedSourceRead } from "./inspectionSourceRead"
import {
	countMappedFiles,
	type InspectionSourceReaderOptions,
	readSourceBatch,
	toOutputBudget,
} from "./inspectionSourceReader"
import type { PinnedInspectionRow } from "./pinnedInspection"
import { isResolverManifestPath, ReaderLimitError, SourceReaderSetupError } from "./sourceReader"
import { recordSourceReaderGap } from "./sourceReaderGap"

// the reads of the snapshots in memory
const snapshotReads = new WeakMap<Map<string, string>, Promise<InspectionSourceRead>>()

// the tries of a source reader that cannot run, and the wait before each try after the first
const READER_SETUP_ATTEMPTS = 3
const READER_SETUP_RETRY_MS = 250

// the files that may each pass what is left of the output budget alone before the split ends. each batch that still
// waits is then read once, because a spent budget fits few other files and each try starts a process
const MAXIMUM_FILES_OVER_OUTPUT_BUDGET = 8

// the time that all failed reads of a selection may take before the split ends. each batch that still waits is then
// read once too. one file that always runs out of time takes about 25 minutes to find in the largest selection
const MAXIMUM_FAILED_READ_MS = 60 * 60_000

/**
 * Reads a whole snapshot once for the steps that have no read plan. The snapshot keeps the files that cannot be read,
 * and a source reader that cannot run gives a degraded read, which is recorded on the Inspection as a reader gap.
 */
export function readSnapshotSource({
	snapshotFiles,
	inspectionKind,
	signal,
	pinnedInspection,
}: {
	snapshotFiles: Map<string, string>
	inspectionKind: InspectionKind
	signal?: AbortSignal
	pinnedInspection?: Pick<PinnedInspectionRow, "inspectionId" | "topicId">
}): Promise<InspectionSourceRead> {
	// a read under way or finished is shared
	const snapshotRead = snapshotReads.get(snapshotFiles)
	if (snapshotRead) {
		return snapshotRead
	}

	// read the snapshot and record a degraded read on its Inspection once for each snapshot
	const readerOptions = { files: new Map(snapshotFiles), inspectionKind, metrics: {}, signal, onFailed: () => {} }
	const startedRead = readAvailableSource(readerOptions)
		.then(async (sourceRead) => {
			if (pinnedInspection && sourceRead.readerFailure) {
				await recordSourceReaderGap(pinnedInspection, sourceRead.unreadPaths, sourceRead.readerFailure)
			}
			return sourceRead
		})
		// a failed read is not kept, and a retry reads again
		.catch((error) => {
			snapshotReads.delete(snapshotFiles)
			throw error
		})
	snapshotReads.set(snapshotFiles, startedRead)
	return startedRead
}

/**
 * Reads the files. Splits a failed run until each file that cannot be read is alone. A source reader that cannot run,
 * or that reads no file of the selection, gives a degraded read of every file.
 */
export async function readAvailableSource(
	options: InspectionSourceReaderOptions,
	readBatch = readSourceBatch,
): Promise<InspectionSourceRead> {
	try {
		return await readSplitSource(options, readBatch)
	} catch (error) {
		// a Stop ends the read. any failure other than a source reader that cannot run is thrown
		options.signal?.throwIfAborted()
		if (!(error instanceof SourceReaderSetupError)) {
			throw error
		}
		return readDegradedSource(options, error)
	}
}

// read the files, splitting a failed run. a source reader that cannot run throws an error after its tries
async function readSplitSource(
	options: InspectionSourceReaderOptions,
	readBatch: typeof readSourceBatch,
): Promise<InspectionSourceRead> {
	// every batch resolves its imports against the whole selection. the batches share one output budget
	const unreadPaths = new Set<string>()
	const collectMemory = createMemoryCollection()
	let readerResults: SourceReaderResult[] = []
	let outputBudget = toOutputBudget(new Map([...options.files, ...(options.designerFiles ?? [])]))
	let selectedFiles = options.files
	let designerFiles = options.designerFiles
	let filesOverOutputBudgetCount = 0
	let failedReadMs = 0

	// the two limits that end a split
	const hasSpentOutputBudget = (): boolean => filesOverOutputBudgetCount >= MAXIMUM_FILES_OVER_OUTPUT_BUDGET
	const hasSpentReadTime = (): boolean => failedReadMs >= MAXIMUM_FAILED_READ_MS

	// read one batch and record the files that the binary itself could not read
	const readBatchFiles = async (batchFiles: Map<string, string>): Promise<void> => {
		const readStartedAtMs = performance.now()
		try {
			const readerResult = await readBatch({
				...options,
				files: batchFiles,
				selectedFiles,
				designerFiles,
				outputBudget,
			})
			readerResults.push(readerResult)
			for (const { path } of readerResult.unreadPaths) {
				unreadPaths.add(path)
			}
		} catch (error) {
			throwUnlessBatchFailed(error, options.signal)

			// add the time of this read after the check, so the read that reaches the limit is still split
			const isOverOutputBudget = error instanceof ReaderLimitError && error.reason === "output"
			const hasSplitEnded = hasSpentReadTime() || (isOverOutputBudget && hasSpentOutputBudget())
			failedReadMs += performance.now() - readStartedAtMs

			// count a file whose result alone passes what is left of the output budget. the caller splits a larger batch
			if (!hasSplitEnded) {
				filesOverOutputBudgetCount += Number(isOverOutputBudget && batchFiles.size === 1)
				throw error
			}

			// leave the batch unread once the split has ended
			for (const path of batchFiles.keys()) {
				unreadPaths.add(path)
			}
		}
	}

	// read the files of all batches together once more. a batch has no link that needs the text of a file in another
	// batch. the batches stay if this read fails
	const readBatchesTogether = async (): Promise<void> => {
		// a selection with no failing file and no designer file passed a limit as a whole
		if (!unreadPaths.size && !options.designerFiles?.size) {
			return
		}

		// read the designer files again only if a source file failed. if none did, they are what made the read fail
		designerFiles = unreadPaths.size ? options.designerFiles : undefined
		const batchResults = readerResults
		readerResults = []

		// give the read an output budget of its own
		const readableEntries = [...options.files].filter(([filePath]) => !unreadPaths.has(filePath))
		outputBudget = toOutputBudget(new Map(readableEntries))
		if (!(await readBatchSafely(readableEntries, readBatchFiles, options.signal))) {
			readerResults = batchResults
		}
	}

	// a healthy read is never split. a reader that cannot run, a time limit and a killed child are tried again
	try {
		await runWithRetries({
			attempts: READER_SETUP_ATTEMPTS,
			toDelayMs: toSelectionRetryDelayMs,
			runAttempt: () => readBatchFiles(options.files),
			signal: options.signal,
		})
	} catch (error) {
		throwUnlessBatchFailed(error, options.signal)
		await checkReaderReadsFile(options, readBatch)

		// split without the designer files, because one of them can be the file that ended the read
		designerFiles = undefined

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

	// the rest of the selection can be read whole once the files that fail are known. a split that a limit ended left
	// whole batches unread
	if (readerResults.length > 1 && !hasSpentOutputBudget() && !hasSpentReadTime()) {
		await readBatchesTogether()
	}

	// a selection with no file that the source reader can read is degraded, never empty
	if (unreadPaths.size >= options.files.size) {
		return readDegradedSource(options, new Error("Inspection source unavailable"))
	}

	// take the unread files out of the selection and name them. only the files that have an entry stay
	for (const path of unreadPaths) {
		options.files.delete(path)
	}
	if (unreadPaths.size) {
		options.onFailed?.([...unreadPaths])
	}

	// join the batches into one read
	const sourceRead = joinSourceReads(readerResults, unreadPaths)
	countMappedFiles(sourceRead, options.metrics)
	collectMemory()
	return sourceRead
}

// the wait before the whole selection is read again: a source reader that cannot run waits longer before each try,
// a time limit or a killed child is read once more at once, and any other failure is split at once
function toSelectionRetryDelayMs(error: unknown, attempt: number): number | null {
	if (error instanceof SourceReaderSetupError) {
		return READER_SETUP_RETRY_MS * attempt
	}
	const isTransientLimit = error instanceof ReaderLimitError && (error.reason === "time" || error.reason === "killed")
	return isTransientLimit && attempt === 1 ? 0 : null
}

// read a one-line file alone before a split, three times at most. a source reader that fails on it or leaves it unread
// fails on every batch and cannot run
async function checkReaderReadsFile(
	options: InspectionSourceReaderOptions,
	readBatch: typeof readSourceBatch,
): Promise<void> {
	const readerCheckFiles = new Map([["source-reader-check.ts", "export const check = 1\n"]])
	try {
		await runWithRetries({
			attempts: READER_SETUP_ATTEMPTS,
			toDelayMs: (_error, attempt) => READER_SETUP_RETRY_MS * attempt,
			signal: options.signal,
			runAttempt: async () => {
				// read the check file with its own budget and metrics. an unread check file fails the try
				const readerCheckResult = await readBatch({
					...options,
					files: readerCheckFiles,
					selectedFiles: readerCheckFiles,
					designerFiles: undefined,
					metrics: {},
					outputBudget: toOutputBudget(readerCheckFiles),
				})
				if (readerCheckResult.unreadPaths.length) {
					throw new Error("Source reader left the check file unread")
				}
			},
		})
	} catch (error) {
		// a Stop ends the read. any other failure ends it as a source reader that cannot run
		throwUnlessBatchFailed(error, options.signal)
		throw new SourceReaderSetupError("Source reader cannot read a one-line file", { cause: error })
	}
}

// map every file without the source reader and name every file as unread. the files stay in the snapshot
function readDegradedSource(options: InspectionSourceReaderOptions, readerFailure: Error): InspectionSourceRead {
	const sourceRead = toDegradedSourceRead(options.files, readerFailure)
	options.onFailed?.(sourceRead.unreadPaths)

	// count every file as unread and none as parsed
	countMappedFiles(sourceRead, options.metrics)
	options.metrics.filesParsed = 0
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
