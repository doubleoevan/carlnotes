// measure what a finding pass holds before its first model call in one slot or in several slots at once
import { existsSync, readFileSync } from "node:fs"
import type { InspectionKind } from "@carlnotes/contracts/enums"
import { inspections } from "@carlnotes/db/schema/inspections"
import { ArchiveTooLargeError } from "@carlnotes/pipeline/inspections/inspectionArchive"
import { collectInspectionFindingCandidates } from "@carlnotes/pipeline/inspections/inspectionCandidates"
import { toFreshInspectionFindingPass } from "@carlnotes/pipeline/inspections/inspectionCheckpoint"
import {
	buildInspectionFindingPassPrompts,
	toFindingPass,
} from "@carlnotes/pipeline/inspections/inspectionFindingPrompts"
import { decodeReadEvidence } from "@carlnotes/pipeline/inspections/inspectionReadHistory"
import {
	type InspectionRepositoryMap,
	type StoredInspectionMap,
	toMapFileHashes,
	toStoredInspectionMap,
} from "@carlnotes/pipeline/inspections/inspectionRepositoryMap"
import { readInspectionSource } from "@carlnotes/pipeline/inspections/inspectionSourceReader"
import { limitSessionMapIfEnabled } from "@carlnotes/pipeline/inspections/inspectionSubjectSessions"
import { readDependencies } from "@carlnotes/pipeline/inspections/packageDependencies"
import { prepareInspectionSnapshot } from "@carlnotes/pipeline/inspections/prepareInspectionSnapshot"
import { expandQualityReadPaths } from "@carlnotes/pipeline/inspections/qualityReader"
import { redactInspectionModelFiles } from "@carlnotes/pipeline/inspections/redactInspectionModelFiles"
import type { RepositoryReader } from "@carlnotes/pipeline/inspections/repositoryReader"
import { ReaderLimitError } from "@carlnotes/pipeline/inspections/sourceReader"
import { type ReaderMeasurements, type SnapshotFiles, toHighestRunMetricName } from "./inspectionReaderBenchmark"
import { measureSlotChildren } from "./slotChildMeasurements"

// what a slot reads, how many slots run at once and the limits that a slot's processes are held to
export type InspectionReadSlotOptions = {
	inspectionKind: InspectionKind
	slotCount: number
	isSnapshotChildMeasured: boolean
	isStaticCheckChildMeasured: boolean
	timeLimitMs: number
	memoryLimitBytes: number
	idleWorkerBytes: number
}

// a slot's measurements and what the slot keeps in memory until every slot is done
type RunSlotResult = { slotMetrics: ReaderMeasurements; keptValues: unknown[]; packedEvidence: string }

// a repository name that no request is sent with
const BENCHMARK_REPOSITORY = {
	githubOwner: "benchmark",
	githubName: "benchmark",
	githubRepositoryId: 0,
	visibility: "public",
}

// where a Linux container reads its own peak and limit
const CONTAINER_PEAK_PATH = "/sys/fs/cgroup/memory.peak"
const CONTAINER_LIMIT_PATH = "/sys/fs/cgroup/memory.max"

// the packed archive of a selection, which repeated runs pack once. the archive replaces the selection's texts
const archivesBySnapshot = new WeakMap<SnapshotFiles, Promise<Blob>>()

// the read evidence of a selection's first run in the packed and encrypted form that the evidence column stores.
// each later run loads the evidence as the Topic's last read. the key encrypts nothing that outlasts the run
const packedEvidenceBySnapshot = new WeakMap<SnapshotFiles, string>()
Bun.env.ENCRYPTION_KEYS ??= `benchmark:${Buffer.alloc(32, 1).toString("base64")}`

/**
 * Runs the slots at once and adds each slot's measurements, the highest of each and the benchmark and container peaks.
 */
export async function measureReadSlots(
	snapshotFiles: SnapshotFiles,
	slotOptions: InspectionReadSlotOptions,
	runMetrics: ReaderMeasurements,
): Promise<void> {
	const slotMetricsList = Array.from({ length: slotOptions.slotCount }, (): ReaderMeasurements => ({}))

	// hold every slot's evidence in this array until the peaks are read
	let runSlotResults: RunSlotResult[] = []
	try {
		runSlotResults = await Promise.all(
			slotMetricsList.map((slotMetrics) => runSlot({ snapshotFiles, slotOptions, slotMetrics })),
		)

		// keep the first run's evidence as the last read of the runs that follow
		const [firstRunSlotResult] = runSlotResults
		if (firstRunSlotResult && !packedEvidenceBySnapshot.has(snapshotFiles)) {
			packedEvidenceBySnapshot.set(snapshotFiles, firstRunSlotResult.packedEvidence)
		}
	} catch (slotError) {
		throw toLimitError(slotError)
	} finally {
		// read the peaks while the slots still hold everything
		addSlotMetrics(slotMetricsList, runMetrics)
		addHostMetrics(slotOptions.idleWorkerBytes, runMetrics)
		// Count this run once if any required measurement is unavailable.
		runMetrics.missingMeasurements = Number(
			!runMetrics.containerLimitBytes ||
				!runMetrics.containerPeakBytes ||
				slotMetricsList.some((metrics) => !hasSlotMeasurements(metrics, slotOptions)),
		)
		runSlotResults.length = 0
	}
}

// Require a peak and time for every measured child of each slot.
function hasSlotMeasurements(metrics: ReaderMeasurements, options: InspectionReadSlotOptions): boolean {
	const requiredMetricNames = ["peakResidentBytes", "sourceReaderPeakResidentBytes", "parseWallMs"]
	if (options.isSnapshotChildMeasured) {
		requiredMetricNames.push("snapshotChildPeakResidentBytes", "snapshotChildWallMs")
	}
	// Include each check child launched by this kind.
	if (options.isStaticCheckChildMeasured && ["security", "quality"].includes(options.inspectionKind)) {
		requiredMetricNames.push("staticCheckChildPeakResidentBytes", "staticCheckChildWallMs")
	}
	if (options.isStaticCheckChildMeasured && options.inspectionKind === "quality") {
		requiredMetricNames.push("cloneSearchChildPeakResidentBytes", "cloneSearchChildWallMs")
	}
	return requiredMetricNames.every((name) => (metrics[name] ?? 0) > 0)
}

/**
 * Returns the largest share of a limit and the process or the time that uses the share.
 */
export function findLeastHeadroom(
	{ timeLimitMs, memoryLimitBytes }: Pick<InspectionReadSlotOptions, "timeLimitMs" | "memoryLimitBytes">,
	readMetrics: ReaderMeasurements,
): { limitingProcess: string; limitingShare: number } {
	// compare the highest run if the report has a highest run
	const readHighest = (metricName: string): number =>
		readMetrics[toHighestRunMetricName(metricName) ?? metricName] ?? readMetrics[metricName] ?? 0
	const limitShares: Record<string, number> = {
		reader: readHighest("peakResidentBytes") / memoryLimitBytes,
		sourceReader: readHighest("sourceReaderPeakResidentBytes") / memoryLimitBytes,
		snapshotChildTime: readHighest("snapshotChildWallMs") / timeLimitMs,
		readerTime: readHighest("parseWallMs") / timeLimitMs,
		snapshotChild: readHighest("snapshotChildPeakResidentBytes") / memoryLimitBytes,
		staticCheckChild: readHighest("staticCheckChildPeakResidentBytes") / memoryLimitBytes,
		staticCheckChildTime: readHighest("staticCheckChildWallMs") / timeLimitMs,
		cloneSearchChild: readHighest("cloneSearchChildPeakResidentBytes") / memoryLimitBytes,
		cloneSearchChildTime: readHighest("cloneSearchChildWallMs") / timeLimitMs,
	}

	// include the container only if this process runs in a container with a limit
	const containerLimitBytes = readMetrics.containerLimitBytes
	if (containerLimitBytes) {
		limitShares.container = readHighest("containerPeakBytes") / containerLimitBytes
	}

	// the largest share leaves the least headroom
	const [limitingProcess, limitingShare] = Object.entries(limitShares).reduce(
		(largestLimitShareEntry, limitShareEntry) =>
			limitShareEntry[1] > largestLimitShareEntry[1] ? limitShareEntry : largestLimitShareEntry,
	)
	return { limitingProcess, limitingShare: Math.round(limitingShare * 1000) / 1000 }
}

// Reject measurements with missing or unreadable files.
function verifyMappedFiles(
	sourceRead: Awaited<ReturnType<typeof readInspectionSource>>,
	expectedFileCount: number,
): void {
	if (sourceRead.unreadPaths.length || sourceRead.map.files.length !== expectedFileCount) {
		throw new Error(
			`Incomplete benchmark snapshot. Expected ${expectedFileCount} files, mapped ${sourceRead.map.files.length}`,
		)
	}
}

// Retain the same evidence as a finding pass just before its first model call.
async function runSlot({
	snapshotFiles: preparedFiles,
	slotOptions,
	slotMetrics,
}: {
	snapshotFiles: SnapshotFiles
	slotOptions: InspectionReadSlotOptions
	slotMetrics: ReaderMeasurements
}): Promise<RunSlotResult> {
	const childMeasurements: Promise<ReaderMeasurements>[] = []
	const { inspectionKind, timeLimitMs, memoryLimitBytes } = slotOptions
	try {
		return await measureSlotChildren(childMeasurements, async () => {
			// give the slot its own copy of every text as a second Inspection would have
			const snapshotFiles = slotOptions.isSnapshotChildMeasured
				? await readThroughSnapshotChild(preparedFiles, inspectionKind)
				: structuredClone(preparedFiles)

			// read the source and record the source reader's own peak
			const sourceRead = await readInspectionSource({
				files: snapshotFiles,
				inspectionKind,
				metrics: slotMetrics,
				timeLimitMs,
				memoryLimitBytes,
			})
			slotMetrics.sourceReaderPeakResidentBytes = sourceRead.peakResidentBytes
			// Reject silently truncated tarballs and count syntax facts before the session limits its map.
			slotMetrics.mappedFiles = sourceRead.map.files.length
			slotMetrics.sourceCalls = sourceRead.map.files.reduce((total, file) => total + file.calls.length, 0)
			slotMetrics.packageCalls = sourceRead.packageCallSites.length
			slotMetrics.sourceCandidates = sourceRead.candidates.length
			verifyMappedFiles(sourceRead, preparedFiles.size)

			// a later Inspection of the Topic loads the last read's repository map once the source is read
			let priorRepositoryMap = loadPriorRepositoryMap(preparedFiles)
			slotMetrics.priorMapFiles = priorRepositoryMap?.files.length ?? 0
			if (inspectionKind === "upgrades") {
				// Tech Stack starts no session and no static check child. the plan collects the last read's repository map.
				// Tech Stack then holds only the files, the read, the dependencies and the last read's hashes
				const priorFileHashes = priorRepositoryMap && toMapFileHashes(priorRepositoryMap)
				priorRepositoryMap = undefined
				Bun.gc(true)
				const { dependencies } = readDependencies(snapshotFiles, sourceRead)
				slotMetrics.staticCheckCandidates = dependencies.length
				const packedEvidence = packEvidence(sourceRead.map, slotMetrics)
				return { slotMetrics, keptValues: [snapshotFiles, sourceRead, dependencies, priorFileHashes], packedEvidence }
			}

			// an incremental Quality read first looks for copies of what changed across the whole selection.
			// the last read's repository map stays in memory during the search
			const changedPaths = [...snapshotFiles.keys()].slice(0, 1)
			if (inspectionKind === "quality" && slotOptions.isStaticCheckChildMeasured) {
				await expandQualityReadPaths(snapshotFiles, changedPaths, Number.MAX_SAFE_INTEGER)
			}

			// the read plan keeps each file's hash of the last read, lets go of the repository map and collects the map
			const priorFileHashes = priorRepositoryMap && toMapFileHashes(priorRepositoryMap)
			priorRepositoryMap = undefined
			Bun.gc(true)

			// every other kind starts its sessions from its static checks
			const inspectionFindingCandidatesBySubject = slotOptions.isStaticCheckChildMeasured
				? await collectInspectionFindingCandidates({
						findingPass: toFindingPass(inspectionKind),
						snapshotFiles,
						sourceRead,
					})
				: undefined
			slotMetrics.staticCheckCandidates = [...(inspectionFindingCandidatesBySubject?.values() ?? [])].flat().length

			// the redacted copy and one session's repository map and prompts
			const modelFiles = redactInspectionModelFiles({
				inspectionKind,
				selectionFiles: snapshotFiles,
				snapshotFiles,
				repository: BENCHMARK_REPOSITORY,
			})
			const sessionMap = limitSessionMapIfEnabled(sourceRead.map, modelFiles)
			const sessionPrompts = await buildInspectionFindingPassPrompts({
				inspectionKind,
				snapshotFiles: modelFiles,
				modelFiles,
				context: { releases: [], pages: [], costDollars: 0 },
				modulePaths: null,
				map: sessionMap,
				pass: toFreshInspectionFindingPass(1),
			})

			// a pass ends by storing its evidence. the slot packs the evidence while the slot still holds everything else
			const packedEvidence = packEvidence(sourceRead.map, slotMetrics)
			const sessionValues = [inspectionFindingCandidatesBySubject, modelFiles, sessionMap, sessionPrompts]
			return { slotMetrics, keptValues: [snapshotFiles, sourceRead, priorFileHashes, ...sessionValues], packedEvidence }
		})
	} finally {
		// add the children's measurements even if a child ended the slot
		for (const childMetrics of await Promise.all(childMeasurements)) {
			keepHighest(slotMetrics, childMetrics)
		}
	}
}

// the last read's repository map as a later Inspection reads the map from the read evidence column.
// the map is decrypted, unpacked and checked. a selection's first run has no last read
function loadPriorRepositoryMap(preparedFiles: SnapshotFiles): StoredInspectionMap | undefined {
	const packedEvidence = packedEvidenceBySnapshot.get(preparedFiles)
	if (!packedEvidence) {
		return undefined
	}

	// a map that the read history rejects fails the run
	const { state: readState, evidence: readEvidence } = decodeReadEvidence(
		packedEvidence,
		BENCHMARK_REPOSITORY.githubName,
	)
	if (!readEvidence) {
		throw new Error(`The read history rejects the stored map as ${readState}`)
	}
	return readEvidence.map
}

// pack and encrypt the read's stored map the way the read evidence column stores it.
// record the packed size and the number of calls that the map keeps
function packEvidence(repositoryMap: InspectionRepositoryMap, slotMetrics: ReaderMeasurements): string {
	const storedMap = toStoredInspectionMap(repositoryMap)
	const packedEvidence = inspections.readEvidence.mapToDriverValue({ map: storedMap }) as string
	slotMetrics.storedMapBytes = packedEvidence.length
	slotMetrics.storedMapCalls = storedMap.files.reduce(
		(callCount, { calls: fileCalls = [] }) => callCount + fileCalls.length,
		0,
	)
	return packedEvidence
}

// read the selection back through the production snapshot child with no request and nothing stored
async function readThroughSnapshotChild(
	preparedFiles: SnapshotFiles,
	inspectionKind: InspectionKind,
): Promise<SnapshotFiles> {
	const packedArchive = await packArchive(preparedFiles)
	const archiveReader: Partial<RepositoryReader> = {
		readArchive: async () => packedArchive.stream(),
		readFiles: async () => new Map(),
	}
	return prepareInspectionSnapshot({
		reader: archiveReader as RepositoryReader,
		repository: BENCHMARK_REPOSITORY,
		commitSha: "benchmark",
		modulePaths: null,
		inspectionKind,
		selectedPaths: [...preparedFiles.keys()],
	})
}

// pack the selection under one top folder as GitHub's tarball does
function packArchive(preparedFiles: SnapshotFiles): Promise<Blob> {
	const storedArchive = archivesBySnapshot.get(preparedFiles)
	if (storedArchive) {
		return storedArchive
	}

	// keep the packed archive for the next slot and the next run
	const archiveEntries = Object.fromEntries(
		[...preparedFiles].map(([filePath, fileText]) => [`benchmark/${filePath}`, fileText]),
	)
	const packedArchive = new Bun.Archive(archiveEntries, { compress: "gzip" }).blob().then((archiveBlob) => {
		// every slot reads the archive from here on. a worker holds no copy of the selection beside each slot's own copy.
		// let go of the texts that the archive was packed from and keep the paths
		for (const filePath of preparedFiles.keys()) {
			preparedFiles.set(filePath, "")
		}
		return archiveBlob
	})
	archivesBySnapshot.set(preparedFiles, packedArchive)
	return packedArchive
}

// name each slot's peaks and times and keep the highest of every measurement across the slots
function addSlotMetrics(slotMetricsList: ReaderMeasurements[], runMetrics: ReaderMeasurements): void {
	for (const [slotIndex, slotMetrics] of slotMetricsList.entries()) {
		keepHighest(runMetrics, slotMetrics)

		// name a peak or a time after its slot
		for (const [metricName, metricValue] of Object.entries(slotMetrics)) {
			if (toHighestRunMetricName(metricName)) {
				const slotMetricName = `${metricName.charAt(0).toUpperCase()}${metricName.slice(1)}`
				runMetrics[`slot${slotIndex + 1}${slotMetricName}`] = metricValue
			}
		}
	}
}

// the benchmark's own peak and the container's peak with an idle worker's memory added
function addHostMetrics(idleWorkerBytes: number, runMetrics: ReaderMeasurements): void {
	runMetrics.benchmarkPeakResidentBytes = process.resourceUsage().maxRSS * 1024
	if (!existsSync(CONTAINER_PEAK_PATH)) {
		return
	}
	runMetrics.containerPeakBytes = Number(readFileSync(CONTAINER_PEAK_PATH, "utf8")) + idleWorkerBytes

	// a container with no limit reads "max". "max" is not a number
	const containerLimitBytes = Number(readFileSync(CONTAINER_LIMIT_PATH, "utf8"))
	if (Number.isFinite(containerLimitBytes)) {
		runMetrics.containerLimitBytes = containerLimitBytes
	}
}

function keepHighest(highestMetrics: ReaderMeasurements, newMetrics: ReaderMeasurements): void {
	for (const [metricName, metricValue] of Object.entries(newMetrics)) {
		highestMetrics[metricName] = Math.max(highestMetrics[metricName] ?? 0, metricValue)
	}
}

// a child that stopped at its limit is a result. any other error is a fault of the benchmark
function toLimitError(slotError: unknown): unknown {
	const errorMessage = slotError instanceof Error ? slotError.message : ""
	if (slotError instanceof ArchiveTooLargeError || /reader stopped$/.test(errorMessage)) {
		return new ReaderLimitError("killed")
	}
	return /reader timed out$|before its time limit$/.test(errorMessage) ? new ReaderLimitError("time") : slotError
}
