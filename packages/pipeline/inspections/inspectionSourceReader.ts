import { readFileSync } from "node:fs"
import { readdir, readFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { readerMetricKeys } from "@carlnotes/contracts/inspectionMeasurements"
import { performanceControlSubjects } from "@carlnotes/contracts/inspections"
import { runChildProcessRequest, toChildProcessEnvironment } from "@carlnotes/server/childProcessRequest"
import { readProcessTree } from "../processTree"
import {
	type InspectionRepositoryMap,
	type InspectionRepositoryMapFile,
	joinInspectionMaps,
} from "./inspectionRepositoryMap"

type ReaderMetrics = Record<string, number>
type InspectionSourceReaderOptions = {
	onFailed?: (paths: string[]) => void
	// supply the selected files and optional prior index
	files: Map<string, string>
	prior?: InspectionRepositoryMap
	metrics: ReaderMetrics

	// configure cancellation, reader selection and resource limits
	signal?: AbortSignal
	script?: URL
	timeLimitMs?: number
	memoryLimitBytes?: number
}

/** Converts raw Darwin rusage bytes or Linux VmHWM KiB to bytes. */
export function toPeakResidentBytes(rawPeakResidentMemory: number, hostPlatform: NodeJS.Platform): number {
	return hostPlatform === "darwin" ? rawPeakResidentMemory : rawPeakResidentMemory * 1024
}

/** Records the peak of simultaneous samples, including descendants in separate process groups. */
async function sampleReaderTree(readerProcess: Bun.Subprocess, readerMetrics: ReaderMetrics): Promise<Set<number>> {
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
	// let the worker handle heartbeats between process and thread reads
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

	// compare the simultaneous sum with earlier samples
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

/** Runs the planning map in its own process and retains observations on every exit. */
export async function readInspectionSource({
	files: snapshotFiles,
	onFailed,
	prior: previousRepositoryMap,
	metrics: readerMetrics,
	signal: cancellationSignal,
	script: readerScriptUrl,
	timeLimitMs,
	memoryLimitBytes = 768 * 1024 * 1024,
}: InspectionSourceReaderOptions): Promise<InspectionRepositoryMap> {
	// reset only the reader observations when a caller reuses its snapshot measurements
	for (const readerMetricKey of readerMetricKeys) {
		delete readerMetrics[readerMetricKey]
	}

	// keep the timer and the samples outside the reader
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
		const { map: repositoryMap, failed: failedFilePaths } = await runChildProcessRequest({
			scriptPath: Bun.fileURLToPath(readerScriptUrl ?? new URL("./inspectionMapChild.ts", import.meta.url)),
			request: { files: snapshotFiles, prior: previousRepositoryMap },
			env: toChildProcessEnvironment(tmpdir(), []),
			timeLimitMs: timeLimitMs ?? 90000,
			killSignal: "SIGKILL",
			silent: true,
			separateProcessGroup: true,
			beforeStop,
			onProgress: (readerMessage) => recordReaderProgress(readerMessage, readerMetrics),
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
			toResult: (readerReply: InspectionRepositoryMap & { failedPaths?: string[] }) => {
				// reject malformed results before counting any entries
				if (
					readerReply?.version !== 1 ||
					!isDigest(readerReply.digest) ||
					!Array.isArray(readerReply.files) ||
					readerReply.files.length !== snapshotFiles.size ||
					// reject duplicate or unexpected paths before reusing the index
					new Set(readerReply.files.map((mapEntry) => mapEntry.path)).size !== snapshotFiles.size ||
					readerReply.files.some((mapEntry) => !snapshotFiles.has(mapEntry.path) || !isMapEntry(mapEntry))
				) {
					throw Error("Invalid reader response")
				}

				// validate explicit failures against the complete manifest and strip their paths
				const { failedPaths = [], ...repositoryMap } = readerReply
				if (
					!Array.isArray(failedPaths) ||
					failedPaths.length > snapshotFiles.size ||
					failedPaths.some((failedFilePath) => !snapshotFiles.has(failedFilePath))
				) {
					throw Error("Invalid reader response")
				}

				// reject duplicate reports for the same file
				const failedFilePaths = new Set(failedPaths)
				if (failedFilePaths.size !== failedPaths.length) {
					throw Error("Invalid reader response")
				}
				return { map: repositoryMap, failed: failedFilePaths }
			},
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
		countMappedFiles(repositoryMap, snapshotFiles, previousRepositoryMap, failedFilePaths, readerMetrics)
		if (failedFilePaths.size) {
			onFailed?.([...failedFilePaths])
		}
		return repositoryMap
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

export class ReaderLimitError extends Error {
	constructor(readonly reason: "time" | "memory" | "killed") {
		super(reason === "time" ? "Reader timed out" : "Reader stopped")
	}
}

function isDigest(fileOrMapDigest: string): boolean {
	return typeof fileOrMapDigest === "string" && /^[a-f0-9]{64}$/.test(fileOrMapDigest)
}

function isMapEntry(mapEntry: InspectionRepositoryMapFile): boolean {
	// require all fields the next incremental read consumes
	return (
		isDigest(mapEntry.hash) &&
		(mapEntry.resolvedPackages === undefined ||
			(Array.isArray(mapEntry.resolvedPackages) &&
				mapEntry.resolvedPackages.every((specifier) => typeof specifier === "string"))) &&
		// Validate prior control subjects before comparing revisions.
		(mapEntry.performanceControls === undefined ||
			(Array.isArray(mapEntry.performanceControls) &&
				mapEntry.performanceControls.length <= performanceControlSubjects.length &&
				mapEntry.performanceControls.every((controlSubject) => performanceControlSubjects.includes(controlSubject)))) &&
		// Reject unbounded or invalid file measurements.
		Number.isSafeInteger(mapEntry.bytes) &&
		mapEntry.bytes >= 0 &&
		Number.isSafeInteger(mapEntry.lines) &&
		mapEntry.lines >= 0 &&
		[
			mapEntry.symbols,
			mapEntry.references,
			mapEntry.unresolved,
			mapEntry.callers,
			mapEntry.routes,
			mapEntry.jobs,
			mapEntry.queries,
		].every(Array.isArray)
	)
}

function countMappedFiles(
	repositoryMap: InspectionRepositoryMap,
	snapshotFiles: Map<string, string>,
	previousRepositoryMap: InspectionRepositoryMap | undefined,
	failedFilePaths: ReadonlySet<string>,
	readerMetrics: ReaderMetrics,
): void {
	// invalidate all entries after a path change even if the content matches
	const previousHashesByPath = new Map(previousRepositoryMap?.files.map((mapEntry) => [mapEntry.path, mapEntry.hash]))
	const hasSamePaths =
		previousHashesByPath.size === snapshotFiles.size &&
		repositoryMap.files.every((mapEntry) => previousHashesByPath.has(mapEntry.path))
	const reusedFileCount = hasSamePaths
		? repositoryMap.files.filter(
				(mapEntry) => !failedFilePaths.has(mapEntry.path) && previousHashesByPath.get(mapEntry.path) === mapEntry.hash,
			).length
		: 0

	// separate explicit failures from reuse and successful parses with no symbols
	Object.assign(readerMetrics, {
		filesParsed: snapshotFiles.size - reusedFileCount - failedFilePaths.size,
		filesFailedToParse: failedFilePaths.size,
		filesReused: reusedFileCount,
		symbolsMapped: 0,
		importsResolved: 0,
		importsUnresolved: 0,
	})

	// count forward edges and symbols across the whole map
	for (const mapEntry of repositoryMap.files) {
		readerMetrics.symbolsMapped = (readerMetrics.symbolsMapped ?? 0) + mapEntry.symbols.length
		readerMetrics.importsResolved = (readerMetrics.importsResolved ?? 0) + mapEntry.references.length
		readerMetrics.importsUnresolved = (readerMetrics.importsUnresolved ?? 0) + mapEntry.unresolved.length
	}
}

function recordPeakResidentMemory(processStatus: string, readerMetrics: ReaderMetrics): void {
	const peakResidentKiB = Number(/^VmHWM:\s+(\d+)/m.exec(processStatus)?.[1] ?? 0)
	if (peakResidentKiB) {
		readerMetrics.peakResidentBytes = Math.max(
			readerMetrics.peakResidentBytes ?? 0,
			toPeakResidentBytes(peakResidentKiB, "linux"),
		)
	}
}

/** Isolate a crashing parser without trusting an incomplete map as a new baseline. */
export async function readAvailableSource(
	options: InspectionSourceReaderOptions,
	readBatch = readInspectionSource,
): Promise<InspectionRepositoryMap> {
	const unreadPaths = new Set<string>()
	const batches: InspectionRepositoryMap[] = []
	const read = (files: Map<string, string>): Promise<InspectionRepositoryMap> =>
		readBatch({
			...options,
			files,
			onFailed: (paths) => {
				for (const path of paths) {
					unreadPaths.add(path)
				}
			},
		})
	try {
		// avoid splitting healthy batches or repeating their work.
		const map = await read(options.files)
		if (!unreadPaths.size) {
			return map
		}
		batches.push(map)
	} catch (error) {
		// keep cancellations separate from unreadable input.
		options.signal?.throwIfAborted()
		if (!options.onFailed) {
			throw error
		}
		await isolateUnreadableFiles([...options.files], read, unreadPaths, batches, options.signal)
	}
	// Recompute dependencies across the remaining siblings once.
	for (const path of unreadPaths) {
		options.files.delete(path)
	}
	if (unreadPaths.size) {
		options.onFailed?.([...unreadPaths])
	}
	// require usable files before producing a map.
	if (!options.files.size) {
		throw new Error("Inspection source unavailable")
	}
	options.signal?.throwIfAborted()
	return joinInspectionMaps(options.files, batches)
}

async function isolateUnreadableFiles(
	entries: [string, string][],
	read: (files: Map<string, string>) => Promise<InspectionRepositoryMap>,
	unreadPaths: Set<string>,
	batches: InspectionRepositoryMap[],
	signal?: AbortSignal,
): Promise<void> {
	// split only the failed batch until a failing file is alone.
	if (entries.length <= 1) {
		if (entries[0]) {
			unreadPaths.add(entries[0][0])
		}
		return
	}
	// Divide the failed input into deterministic halves.
	const middle = Math.floor(entries.length / 2)
	for (const batch of [entries.slice(0, middle), entries.slice(middle)]) {
		signal?.throwIfAborted()
		try {
			batches.push(await read(new Map(batch)))
		} catch {
			// preserve the working half and split only the other.
			signal?.throwIfAborted()
			await isolateUnreadableFiles(batch, read, unreadPaths, batches, signal)
		}
	}
}
