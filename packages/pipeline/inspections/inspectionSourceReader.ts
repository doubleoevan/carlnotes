// run the source reader once over a batch of files in the reader child and measure the read
import { readFileSync } from "node:fs"
import { tmpdir } from "node:os"
import type { InspectionKind } from "@carlnotes/contracts/enums"
import { readerMetricKeys } from "@carlnotes/contracts/inspectionMeasurements"
import { INSPECTION_SIZE_LIMIT_BYTES } from "@carlnotes/contracts/inspections"
import {
	SOURCE_READER_RULES_VERSION,
	type SourceReaderFile,
	type SourceReaderResult,
} from "@carlnotes/contracts/sourceReader"
import { runChildProcessRequest, toChildProcessEnvironment } from "@carlnotes/server/childProcessRequest"
import { createMemoryCollection } from "@carlnotes/server/memoryCollection"
import type { InspectionMapChildRequest } from "./inspectionMapChild"
import { type InspectionSourceRead, joinSourceReads } from "./inspectionSourceRead"
import { type ReaderMetrics, recordPeakResidentMemory, sampleReaderTree, toPeakResidentBytes } from "./readerTreeMemory"
import { toSnapshotStream } from "./snapshotStream"
import {
	listComponentSupportFiles,
	READER_MEMORY_LIMIT_BYTES,
	READER_TIME_LIMIT_MS,
	ReaderLimitError,
	type SourceReaderReply,
	SourceReaderSetupError,
	toDeclarationFiles,
	toRequestLine,
	toSourceReaderPath,
	toSourceReaderRequest,
	toSourceReaderResult,
	toStreamFiles,
} from "./sourceReader"

// the minimum limit on a read's result text. a small selection's map entries can be longer than its files
const MINIMUM_OUTPUT_LIMIT_BYTES = 16 * 1024 * 1024

// the Rails fixture of short files returns 2.5 bytes of result text for each byte of its Tech Stack read
const OUTPUT_BYTES_PER_SOURCE_BYTE = 4

// the result text that the rest of a read may return across all its batches
export type OutputBudget = { remainingBytes: number }

export type InspectionSourceReaderOptions = {
	onFailed?: (paths: string[]) => void
	// the files to read, the inspection kind whose rules run and the whole selection if the files are only a batch
	files: Map<string, string>
	inspectionKind: InspectionKind
	selectedFiles?: Map<string, string>
	// the designer files whose classes link the C# code of the read. the result says nothing about them
	designerFiles?: Map<string, string>
	metrics: ReaderMetrics
	outputBudget?: OutputBudget

	// configure cancellation, reader selection and resource limits
	signal?: AbortSignal
	script?: URL
	timeLimitMs?: number
	memoryLimitBytes?: number
}

function recordReaderProgress(readerMessage: unknown, readerMetrics: ReaderMetrics): boolean {
	// ignore unrelated process messages
	if (
		typeof readerMessage !== "object" ||
		!readerMessage ||
		!("status" in readerMessage) ||
		readerMessage.status !== "progress"
	) {
		return false
	}

	// retain only confirmed numeric progress after an interrupted read
	if (
		"filesCompleted" in readerMessage &&
		typeof readerMessage.filesCompleted === "number" &&
		Number.isSafeInteger(readerMessage.filesCompleted) &&
		readerMessage.filesCompleted >= 0
	) {
		// keep the last confirmed file count if the reader stops
		readerMetrics.filesCompleted = readerMessage.filesCompleted
	}
	return true
}

/**
 * Reads the files as syntax in a child process and keeps the measurements no matter how the read ends.
 */
export async function readInspectionSource(options: InspectionSourceReaderOptions): Promise<InspectionSourceRead> {
	const collectMemory = createMemoryCollection()
	const readerResult = await readSourceBatch(options)
	const sourceRead = joinSourceReads(
		[readerResult],
		readerResult.unreadPaths.map((unreadPath) => unreadPath.path),
	)
	countMappedFiles(sourceRead, options.metrics)

	// name the files with no entry in the map
	if (sourceRead.unreadPaths.length) {
		options.onFailed?.(sourceRead.unreadPaths)
	}

	// let go of the result's bytes and text before the static checks start their own child
	collectMemory()
	return sourceRead
}

/**
 * Runs the source reader once over a batch of files. The batch's imports resolve against every selected path.
 */
export async function readSourceBatch(options: InspectionSourceReaderOptions): Promise<SourceReaderResult> {
	const { files, selectedFiles = files } = options
	const supportFiles = listComponentSupportFiles(files, selectedFiles)
	if (supportFiles.size) {
		try {
			// Discard supporting files from this result. Their own batches count them exactly once.
			return await readBatchStream(options, supportFiles)
		} catch (error) {
			options.signal?.throwIfAborted()
			if (error instanceof SourceReaderSetupError) {
				throw error
			}
			// A failed companion must not prevent isolation of a readable file.
		}
	}
	return readBatchStream(options)
}

async function readBatchStream(
	{
		files: snapshotFiles,
		inspectionKind,
		selectedFiles = snapshotFiles,
		designerFiles = new Map(),
		metrics: readerMetrics,
		signal: cancellationSignal,
		script: readerScriptUrl,
		timeLimitMs = READER_TIME_LIMIT_MS,
		memoryLimitBytes = READER_MEMORY_LIMIT_BYTES,
		outputBudget = toOutputBudget(selectedFiles),
	}: InspectionSourceReaderOptions,
	supportFiles?: ReadonlyMap<string, string>,
): Promise<SourceReaderResult> {
	// reset only the reader observations when a caller reuses its snapshot measurements
	for (const readerMetricKey of readerMetricKeys) {
		delete readerMetrics[readerMetricKey]
	}

	// keep the timer and the samples outside the reader
	const collectMemory = createMemoryCollection()
	const readStartedAtMs = performance.now()
	let readerProcess: Bun.Subprocess | undefined
	let memorySampleTimer: ReturnType<typeof setTimeout> | undefined
	let pendingMemorySample: Promise<void> | undefined
	let isReaderFinished = false
	let hasExceededMemoryLimit = false
	let observedProcessIds = new Set<number>()

	// stop the reader group even if its leader exited between samples
	function stopReaderTree(readerHandle: Bun.Subprocess): void {
		try {
			process.kill(-readerHandle.pid, "SIGKILL")
		} catch {}

		// include observed helpers that started separate groups
		for (const processId of observedProcessIds) {
			if (processId !== readerHandle.pid) {
				try {
					process.kill(processId, "SIGKILL")
				} catch {}
			}
		}
	}

	// capture the final Linux high-water mark before the reader disappears
	const beforeStop = (readerHandle: Bun.Subprocess): void => {
		if (process.platform === "linux" && readerHandle.exitCode === null && !readerHandle.signalCode) {
			// bound the synchronous stop path to the leader's single status file
			try {
				recordPeakResidentMemory(readFileSync(`/proc/${readerHandle.pid}/status`, "utf8"), readerMetrics)
			} catch {}
		}
		stopReaderTree(readerHandle)
	}

	// stop the entire observed tree on cancellation
	const abortReader = (): void => {
		if (readerProcess) {
			beforeStop(readerProcess)
			readerProcess.kill("SIGKILL")
		}
	}
	try {
		// check for cancellation before spawning the reader
		cancellationSignal?.throwIfAborted()

		// stream the batch with the manifests that its imports resolve against, the designer files and the C# files of the
		// other batches. the reader returns nothing about those C# files
		const streamFiles = new Map([...toStreamFiles(snapshotFiles, selectedFiles), ...designerFiles])
		const declarationFiles = toDeclarationFiles(snapshotFiles, selectedFiles)
		if (supportFiles) {
			for (const [path, text] of supportFiles) {
				streamFiles.set(path, text)
			}
		}
		const readerRequest = toSourceReaderRequest({
			hintKinds: ["performance", "quality", "security", "upgrades"],
			inspectionKind,
			paths: [...selectedFiles.keys(), ...designerFiles.keys()],
			declarationPaths: [...declarationFiles.keys()],
			timeLimitMs,
			memoryLimitBytes,
		})
		const childRequest: InspectionMapChildRequest = { binaryPath: toSourceReaderPath() }
		let resultOutput: Promise<string> | undefined
		const readerReply = await runChildProcessRequest({
			scriptPath: Bun.fileURLToPath(readerScriptUrl ?? new URL("./inspectionMapChild.ts", import.meta.url)),
			request: childRequest,
			stdin: toSnapshotStream(new Map([...streamFiles, ...declarationFiles]), toRequestLine(readerRequest)),
			env: toChildProcessEnvironment(tmpdir(), []),
			timeLimitMs,
			silent: true,
			separateProcessGroup: true,
			beforeStop,
			onProgress: (readerMessage) => recordReaderProgress(readerMessage, readerMetrics),
			readOutput(readerOutput): void {
				// a read that fails before its reply never awaits the output. handle the output's error here too
				resultOutput = readLimitedOutput(readerOutput, outputBudget.remainingBytes)
				resultOutput.catch(() => {})
			},
			afterSpawn(processHandle): void {
				// stop immediately if cancellation coincides with listener registration
				readerProcess = processHandle
				cancellationSignal?.addEventListener("abort", abortReader, { once: true })
				if (cancellationSignal?.aborted) {
					abortReader()
					return
				}

				// sample one tree at a time
				const sampleReaderMemory = () => {
					pendingMemorySample = sampleReaderTree(processHandle, readerMetrics)
						.then((sampledProcessIds) => {
							if (isReaderFinished) {
								return
							}

							// stop the tree once its resident memory reaches the limit
							observedProcessIds = sampledProcessIds
							if ((readerMetrics.peakResidentBytes ?? 0) >= memoryLimitBytes) {
								hasExceededMemoryLimit = true
								stopReaderTree(processHandle)
								processHandle.kill("SIGKILL")
							}
						})
						.catch(() => {})

						// schedule the next sample only while the reader is active
						.then(() => {
							if (!isReaderFinished) {
								memorySampleTimer = setTimeout(sampleReaderMemory, process.platform === "linux" ? 20 : 75)
							}
						})
				}
				sampleReaderMemory()
			},
			toResult: (readerReply: SourceReaderReply) => readerReply,
			toTimeLimitError: () => new ReaderLimitError("time"),
			toExitError: ({ signalCode }) =>
				hasExceededMemoryLimit
					? new ReaderLimitError("memory")
					: signalCode === "SIGKILL"
						? new ReaderLimitError("killed")
						: Error("Reader stopped"),
		})

		// reject a queued reply if the caller cancelled while the child was stopping
		cancellationSignal?.throwIfAborted()

		// take the text out of its promise. nothing holds the text after the parse
		const takeOutputText = async (): Promise<string> => {
			const outputText = (await resultOutput) ?? ""
			resultOutput = undefined
			return outputText
		}

		// collect garbage before this result is parsed. resident memory stays near the memory that the reads still use
		const outputText = await takeOutputText()
		collectMemory()
		const readerResult = toBatchResult({
			readerResult: toSourceReaderResult(readerReply, outputText),
			streamFiles,
			batchFiles: snapshotFiles,
			supportFiles,
		})
		// Count only the batch's own output across retries. Each stream still has the full remaining byte limit.
		outputBudget.remainingBytes -= supportFiles
			? Buffer.byteLength(JSON.stringify(readerResult))
			: Buffer.byteLength(outputText)
		return readerResult
	} finally {
		// keep the original error if a measurement is unavailable
		isReaderFinished = true
		readerMetrics.parseWallMs = Math.round(performance.now() - readStartedAtMs)
		clearTimeout(memorySampleTimer)
		cancellationSignal?.removeEventListener("abort", abortReader)

		// wait for the outstanding sample and process exit
		await pendingMemorySample
		if (readerProcess) {
			await readerProcess.exited.catch(() => {})

			// use the macOS high-water mark as a floor for the sampled peak
			if (process.platform === "darwin") {
				const peakResidentBytes = readerProcess.resourceUsage()?.maxRSS
				if (peakResidentBytes) {
					// retain the larger of the tree peak and the child peak
					readerMetrics.peakResidentBytes = Math.max(
						readerMetrics.peakResidentBytes ?? 0,
						toPeakResidentBytes(peakResidentBytes, "darwin"),
					)
				}
			}
		}
	}
}

// the result text that a read of the files may return. short files have longer map entries than text. no selection may
// return more text than a selection at the size limit holds, so no file can fill the worker with output
export function toOutputBudget(files: ReadonlyMap<string, string>): OutputBudget {
	const fileBytes = files.values().reduce((byteCount, fileText) => byteCount + fileText.length, 0)
	const outputLimitBytes = Math.min(fileBytes * OUTPUT_BYTES_PER_SOURCE_BYTE, INSPECTION_SIZE_LIMIT_BYTES)
	return { remainingBytes: Math.max(MINIMUM_OUTPUT_LIMIT_BYTES, outputLimitBytes) }
}

// reads the source reader's whole output as text, up to the read's output budget
async function readLimitedOutput(readerOutput: ReadableStream<Uint8Array>, outputLimitBytes: number): Promise<string> {
	const textDecoder = new TextDecoder()
	const textParts: string[] = []
	let outputBytes = 0

	// stop at the limit. no output can fill the worker
	const collectMemory = createMemoryCollection()
	for await (const outputChunk of readerOutput) {
		outputBytes += outputChunk.byteLength
		if (outputBytes > outputLimitBytes) {
			throw new ReaderLimitError("output")
		}

		// decode each chunk as the chunk arrives. the bytes are never held beside the text
		textParts.push(textDecoder.decode(outputChunk, { stream: true }))
		collectMemory()
	}

	// join the text once after the last chunk
	textParts.push(textDecoder.decode())
	return textParts.join("")
}

// checks that the reply accounts for every file of the stream, then keeps the batch's own files
function toBatchResult({
	readerResult,
	streamFiles,
	batchFiles,
	supportFiles,
}: {
	readerResult: SourceReaderResult
	streamFiles: ReadonlyMap<string, string>
	batchFiles: ReadonlyMap<string, string>
	supportFiles?: ReadonlyMap<string, string>
}): SourceReaderResult {
	// check that each file has one entry or is listed once as unread
	const { files, unreadPaths } = readerResult
	if (
		readerResult.version !== 1 ||
		readerResult.rulesVersion !== SOURCE_READER_RULES_VERSION ||
		// check the lists before their entries
		!Array.isArray(files) ||
		!Array.isArray(unreadPaths) ||
		!hasExactPaths([...files, ...unreadPaths], streamFiles) ||
		!files.every(isSourceFile)
	) {
		throw new Error("Invalid reader response")
	}

	// keep the batch's own files. a manifest of another batch and a designer file were read only to resolve names.
	// a candidate names no query in such a file. it can name one in a companion file, which another batch of the selection
	// owns
	if (streamFiles.size === batchFiles.size) {
		return readerResult
	}
	const isBatchPath = ({ path }: { path: string }): boolean => batchFiles.has(path)
	const isBatchFilePath = ({ filePath }: { filePath: string }): boolean => batchFiles.has(filePath)
	const isSelectedPath = (path: string): boolean => batchFiles.has(path) || !!supportFiles?.has(path)
	return {
		...readerResult,
		files: files.filter(isBatchPath),
		unreadPaths: unreadPaths.filter(isBatchPath),
		localHints: readerResult.localHints?.filter(([, hint]) => isBatchPath(hint)),
		candidates: readerResult.candidates
			.filter(isBatchPath)
			.map(({ queryPath, queryLine, ...candidate }) =>
				queryPath && isSelectedPath(queryPath) ? { ...candidate, queryPath, queryLine } : candidate,
			),
		packageCallSites: readerResult.packageCallSites.filter(isBatchFilePath),
		incompletePackages: readerResult.incompletePackages.filter(isBatchFilePath),
		packageManifests: readerResult.packageManifests.filter(isBatchPath),
	}
}

function hasExactPaths(entries: { path: string }[], expectedFiles: ReadonlyMap<string, string>): boolean {
	const entryPaths = new Set(entries.map((entry) => entry.path))
	return (
		entries.length === expectedFiles.size &&
		entryPaths.size === expectedFiles.size &&
		entryPaths.values().every((path) => expectedFiles.has(path))
	)
}

// checks the fields of a file entry that the next incremental read compares
function isSourceFile(sourceFile: SourceReaderFile): boolean {
	return (
		typeof sourceFile.hash === "string" &&
		/^[a-f0-9]{64}$/.test(sourceFile.hash) &&
		Number.isSafeInteger(sourceFile.bytes) &&
		sourceFile.bytes >= 0 &&
		Number.isSafeInteger(sourceFile.lines) &&
		sourceFile.lines >= 1 &&
		// the lists that the scopes and the scanners read
		[
			sourceFile.symbols,
			sourceFile.references,
			sourceFile.unresolved,
			sourceFile.calls,
			sourceFile.routes,
			sourceFile.jobs,
			sourceFile.queries,
		].every(Array.isArray)
	)
}

export function countMappedFiles(
	{ map: repositoryMap, unreadPaths }: InspectionSourceRead,
	readerMetrics: ReaderMetrics,
): void {
	// every read parses every file. no file is reused
	Object.assign(readerMetrics, {
		filesParsed: repositoryMap.files.length,
		filesFailedToParse: unreadPaths.length,
		filesReused: 0,
		symbolsMapped: repositoryMap.files.reduce((symbolCount, mapFile) => symbolCount + mapFile.symbols.length, 0),
		importsResolved: repositoryMap.files.reduce(
			(referenceCount, mapFile) => referenceCount + mapFile.references.length,
			0,
		),
		importsUnresolved: repositoryMap.files.reduce(
			(unresolvedCount, mapFile) => unresolvedCount + mapFile.unresolved.length,
			0,
		),
	})
}
