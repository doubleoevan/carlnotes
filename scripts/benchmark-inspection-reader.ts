import { readdir, realpath, stat } from "node:fs/promises"
import { join } from "node:path"
import { parseArgs } from "node:util"
import { type InspectionKind, inspectionKinds } from "@carlnotes/contracts/enums"
import { inspectionReadKeys } from "@carlnotes/contracts/inspectionMeasurements"
import { INSPECTION_SIZE_LIMIT_BYTES, INSPECTION_TREE_LIMIT_BYTES } from "@carlnotes/contracts/inspections"
import { createGitHubRepositoryReader } from "@carlnotes/pipeline/inspections/githubRepositoryReader"
import { parseGitHubRepositoryUrl } from "@carlnotes/pipeline/inspections/githubRepositoryUrl"
import { toInspectableFiles } from "@carlnotes/pipeline/inspections/inspectableFiles"
import { decodeInspectionSource } from "@carlnotes/pipeline/inspections/inspectionArchive"
import type { InspectionSourceRead } from "@carlnotes/pipeline/inspections/inspectionSourceRead"
import { readInspectionSource } from "@carlnotes/pipeline/inspections/inspectionSourceReader"
import { readDependencies } from "@carlnotes/pipeline/inspections/packageDependencies"
import { collectPerformanceCandidates } from "@carlnotes/pipeline/inspections/performanceCandidates"
import {
	prepareInspectionSnapshot,
	prepareSourceFiles,
} from "@carlnotes/pipeline/inspections/prepareInspectionSnapshot"
import { readQualityInspectionFindingCandidates } from "@carlnotes/pipeline/inspections/qualityReader"
import type { RepositoryTreeEntry } from "@carlnotes/pipeline/inspections/repositoryReader"
import { readSecurityInspectionFindingCandidates } from "@carlnotes/pipeline/inspections/securityReader"
import { ReaderLimitError } from "@carlnotes/pipeline/inspections/sourceReader"
import { measureReads, scaleReads, toHighestRunMetricName } from "./inspectionReaderBenchmark"
import { findLeastHeadroom, type InspectionReadSlotOptions, measureReadSlots } from "./inspectionReadSlots"

// report the same fields even when the child exits without replying
const reportKeys = [
	"inspectableBytes",
	"filesRead",
	"linesRead",
	"peakResidentBytesPerMB",
	"parseWallMsPerMB",
	"completedRuns",
	...inspectionReadKeys,
	// the peak of the source reader's own process beside the peak of every reader process together
	"sourceReaderPeakResidentBytes",
]
const benchmarkMetrics: Record<string, number> = {}

// a 25 MB step is refined in 5 MB steps once a size stops the series
const REFINE_STEP_COUNT_PER_STEP = 5
let inspectionKind: InspectionKind = "performance"
let runCount = 1
let areSlotsMeasured = false
let scaledReport: Awaited<ReturnType<typeof scaleReads>> | undefined
let benchmarkOutcome = "failed"
let failureStage: "input" | "snapshot" | "reader" | "staticChecks" | null = "input"
try {
	// accept one source and an optional pinned public commit
	const { values: benchmarkOptions } = parseArgs({
		args: process.argv.slice(2),
		options: {
			path: { type: "string" },
			github: { type: "string" },
			kind: { type: "string" },
			commit: { type: "string" },
			json: { type: "boolean" },
			runs: { type: "string" },
			scaled: { type: "boolean" },
			"step-mb": { type: "string" },
			"size-mb": { type: "string" },
			"memory-limit-mb": { type: "string" },
			"time-limit-ms": { type: "string" },
			"static-checks": { type: "boolean" },
			"snapshot-child": { type: "boolean" },
			slots: { type: "string" },
			"idle-worker-mb": { type: "string" },
		},
	})

	// validate the inspection kind before loading the snapshot
	const requestedInspectionKind = benchmarkOptions.kind ?? "performance"
	const selectedInspectionKind = inspectionKinds.find((candidateKind) => candidateKind === requestedInspectionKind)
	if (!selectedInspectionKind) {
		throw Error()
	}
	inspectionKind = selectedInspectionKind

	// bound the run count, step size and reader limits
	runCount = readPositiveInteger(benchmarkOptions.runs, 10000, 1)
	const stepBytes = readPositiveInteger(benchmarkOptions["step-mb"], 25, 25) * 1_000_000
	const memoryLimitBytes = readPositiveInteger(benchmarkOptions["memory-limit-mb"], 805, 805) * 1_000_000
	const timeLimitMs = readPositiveInteger(benchmarkOptions["time-limit-ms"], 90000, 90000)

	// measure slots only if one of their options is named
	const slotOptions: InspectionReadSlotOptions = {
		inspectionKind,
		slotCount: readPositiveInteger(benchmarkOptions.slots, 8, 1),
		isSnapshotChildMeasured: benchmarkOptions["snapshot-child"] ?? false,
		isStaticCheckChildMeasured: benchmarkOptions["static-checks"] ?? false,
		timeLimitMs,
		memoryLimitBytes,
		idleWorkerBytes: benchmarkOptions["idle-worker-mb"]
			? readPositiveInteger(benchmarkOptions["idle-worker-mb"], 8000, 0) * 1_000_000
			: 0,
	}
	areSlotsMeasured =
		benchmarkOptions.slots !== undefined ||
		slotOptions.isSnapshotChildMeasured ||
		slotOptions.isStaticCheckChildMeasured

	// reject an idle worker's memory without slot measurement, the only mode that adds the memory to the container's peak
	if (benchmarkOptions["idle-worker-mb"] !== undefined && !areSlotsMeasured) {
		throw Error("--idle-worker-mb needs slot measurement: add --slots, --snapshot-child or --static-checks")
	}

	// reject a step or a single size outside scaled mode and reject a step with a single size
	const scaledSizeOptions = [benchmarkOptions["step-mb"], benchmarkOptions["size-mb"]].filter(Boolean)
	if (scaledSizeOptions.length > (benchmarkOptions.scaled ? 1 : 0)) {
		throw Error()
	}
	const singleSizeBytes = benchmarkOptions["size-mb"]
		? readPositiveInteger(benchmarkOptions["size-mb"], 1000, 25) * 1_000_000
		: undefined

	// require one input and allow a commit only with GitHub
	if (
		Boolean(benchmarkOptions.path) === Boolean(benchmarkOptions.github) ||
		(benchmarkOptions.commit !== undefined &&
			(!benchmarkOptions.github || !/^[a-f\d]{40}$/i.test(benchmarkOptions.commit)))
	) {
		throw Error()
	}

	// prepare the input once and time the snapshot separately
	failureStage = "snapshot"
	const snapshotStartedAtMs = performance.now()
	const snapshotFiles = benchmarkOptions.path
		? await readLocalFiles(benchmarkOptions.path)
		: await readPublicFiles(benchmarkOptions.github ?? "", benchmarkOptions.commit)
	benchmarkMetrics.snapshotMs = Math.round(performance.now() - snapshotStartedAtMs)

	// measure each map read in its own child process
	failureStage = "reader"
	const measureRead = async (inputFiles: Map<string, string>, runMetrics: Record<string, number>): Promise<void> => {
		if (areSlotsMeasured) {
			return measureReadSlots(inputFiles, slotOptions, runMetrics)
		}
		const sourceRead = await readInspectionSource({
			files: inputFiles,
			inspectionKind,
			metrics: runMetrics,
			timeLimitMs,
			memoryLimitBytes,
		})
		runMetrics.sourceReaderPeakResidentBytes = sourceRead.peakResidentBytes

		// include exit usage to catch peaks between periodic samples
		if ((runMetrics.peakResidentBytes ?? 0) >= memoryLimitBytes) {
			throw new ReaderLimitError("memory")
		}
		if ((runMetrics.parseWallMs ?? 0) > timeLimitMs) {
			throw new ReaderLimitError("time")
		}

		// stop scaled reads at the map boundary
		if (benchmarkOptions.scaled) {
			return
		}

		// measure static checks separately on ordinary reads
		failureStage = "staticChecks"
		await runStaticChecks(inputFiles, sourceRead, runMetrics)
		failureStage = "reader"
	}

	// choose between increasing the input size and repeating the same snapshot
	if (benchmarkOptions.scaled) {
		scaledReport = await scaleReads(
			snapshotFiles,
			runCount,
			stepBytes,
			measureRead,
			areSlotsMeasured
				? {
						refineStepBytes: Math.ceil(stepBytes / REFINE_STEP_COUNT_PER_STEP),
						singleSizeBytes,
						toHeadroom: (stepMetrics) => ({
							...findLeastHeadroom(slotOptions, stepMetrics),
							headroomStatus: stepMetrics.missingMeasurements === 0 ? "measured" : "unverified",
						}),
					}
				: { singleSizeBytes },
		)
	} else {
		await measureReads(
			snapshotFiles,
			runCount,
			measureRead,
			benchmarkMetrics,
			areSlotsMeasured ? toHighestRunMetricName : undefined,
		)
	}

	// mark the completed benchmark successful
	benchmarkOutcome = "succeeded"
	failureStage = null
} catch (benchmarkError) {
	// name a rejected option and keep the text of every later error out of the output
	if (failureStage === "input" && benchmarkError instanceof Error && benchmarkError.message) {
		console.error(benchmarkError.message)
	}
	process.exitCode = 1
}

// keep the path and repository out of both reports
const reportHeader = {
	version: 1,
	kind: inspectionKind,
	outcome: benchmarkOutcome,
	runs: runCount,
	...(failureStage ? { reason: failureStage } : {}),
}
const benchmarkSummary = scaledReport
	? {
			...reportHeader,
			snapshotMs: benchmarkMetrics.snapshotMs,
			largestCompletedBytes: scaledReport.largestCompletedBytes,
		}
	: {
			...reportHeader,
			...Object.fromEntries(reportKeys.map((reportKey) => [reportKey, benchmarkMetrics[reportKey] ?? null])),
			...(areSlotsMeasured ? benchmarkMetrics : {}),
		}

// print a summary table unless the caller requested JSON alone
if (!process.argv.includes("--json")) {
	console.log("| Measure | Value |\n| --- | ---: |")
	for (const [reportKey, reportValue] of Object.entries(benchmarkSummary)) {
		console.log(`| ${reportKey} | ${reportValue ?? "—"} |`)
	}

	// include every field observed across the scaled steps
	if (scaledReport) {
		const stepColumns = [...new Set(scaledReport.steps.flatMap((scaledStep) => Object.keys(scaledStep)))]
		console.log(`\n| ${stepColumns.join(" | ")} |\n| ${stepColumns.map(() => "---").join(" | ")} |`)

		// show missing observations as dashes
		for (const scaledStep of scaledReport.steps) {
			const stepRow: Record<string, unknown> = scaledStep
			console.log(`| ${stepColumns.map((reportKey) => stepRow[reportKey] ?? "—").join(" | ")} |`)
		}
	}
	console.log()
}

// finish both output modes with the same JSON report
console.log(JSON.stringify({ ...benchmarkSummary, steps: scaledReport?.steps }))

function readPositiveInteger(optionText: string | undefined, maximumValue: number, defaultValue: number): number {
	if (optionText === undefined) {
		return defaultValue
	}

	// reject nonpositive integers and values above the limit
	if (!/^[1-9]\d*$/.test(optionText) || Number(optionText) > maximumValue) {
		throw Error()
	}
	return Number(optionText)
}

async function runStaticChecks(
	snapshotFiles: Map<string, string>,
	sourceRead: InspectionSourceRead,
	benchmarkMetrics: Record<string, number>,
): Promise<void> {
	// stop before any verification, model or release lookup
	const checksStartedAtMs = performance.now()

	// count candidates for the selected inspection kind
	if (inspectionKind === "upgrades") {
		benchmarkMetrics.staticCheckCandidates = readDependencies(snapshotFiles, sourceRead).dependencies.length
	} else if (inspectionKind === "quality") {
		const qualityInspectionFindingCandidates = await readQualityInspectionFindingCandidates(snapshotFiles, sourceRead)
		benchmarkMetrics.staticCheckCandidates = qualityInspectionFindingCandidates.length
	} else if (inspectionKind === "security") {
		// Security reads through its own child
		const securityInspectionFindingCandidates = await readSecurityInspectionFindingCandidates(snapshotFiles, sourceRead)
		benchmarkMetrics.staticCheckCandidates = securityInspectionFindingCandidates.length
	} else {
		// total the performance candidates across subjects
		const { candidates: sourceCandidates, map: repositoryMap } = sourceRead
		const performanceInspectionFindingCandidates = collectPerformanceCandidates({ sourceCandidates, repositoryMap })
		benchmarkMetrics.staticCheckCandidates = [...performanceInspectionFindingCandidates.values()].flat().length
	}
	benchmarkMetrics.staticCheckMs = Math.round(performance.now() - checksStartedAtMs)
}

async function readPublicFiles(repositoryUrl: string, requestedCommitSha?: string): Promise<Map<string, string>> {
	// require a public GitHub repository before reading its tree
	parseGitHubRepositoryUrl(repositoryUrl)
	const repositoryReader = createGitHubRepositoryReader()
	const repository = await repositoryReader.readRepository(repositoryUrl)
	if (repository.visibility !== "public") {
		throw Error()
	}

	// pin a single commit and check its size before reading the archive
	const commitSha = requestedCommitSha ?? (await repositoryReader.readDefaultBranchCommit(repository))
	const selectedPaths = selectFilesWithinLimit(await repositoryReader.listTree(repository, commitSha)).map(
		(inspectableFile) => inspectableFile.path,
	)
	return prepareInspectionSnapshot({
		reader: repositoryReader,
		repository,
		commitSha,
		modulePaths: null,
		inspectionKind: inspectionKind,
		selectedPaths,
	})
}

function selectFilesWithinLimit(treeEntries: RepositoryTreeEntry[]): ReturnType<typeof toInspectableFiles>["files"] {
	// reject oversized trees before reading source strings
	const inspectionSelection = toInspectableFiles({ treeEntries, modulePaths: null, inspectionKind: inspectionKind })
	// check the inspectable files and the full tree separately
	if (
		inspectionSelection.inspectableBytes > INSPECTION_SIZE_LIMIT_BYTES ||
		inspectionSelection.treeBytes > INSPECTION_TREE_LIMIT_BYTES
	) {
		throw Error()
	}
	return inspectionSelection.files
}

async function readLocalFiles(inputDirectory: string): Promise<Map<string, string>> {
	// inspect regular files beneath the selected directory only
	const rootDirectory = await realpath(inputDirectory)
	const treeEntries: RepositoryTreeEntry[] = []
	async function visitDirectory(relativeDirectory: string): Promise<void> {
		for (const directoryEntry of await readdir(join(rootDirectory, relativeDirectory), { withFileTypes: true })) {
			// skip links, credentials and build trees
			if (
				directoryEntry.isSymbolicLink() ||
				[".git", "node_modules", "dist", "coverage"].includes(directoryEntry.name) ||
				directoryEntry.name.startsWith(".env")
			) {
				continue
			}

			// collect regular files and their sizes under the root
			const relativeFilePath = join(relativeDirectory, directoryEntry.name)
			if (directoryEntry.isDirectory()) {
				await visitDirectory(relativeFilePath)
			} else if (directoryEntry.isFile()) {
				treeEntries.push({ path: relativeFilePath, size: (await stat(join(rootDirectory, relativeFilePath))).size })
			}

			// bound the number of entries before loading file contents
			if (treeEntries.length > 200000) {
				throw Error()
			}
		}
	}

	// select the inspectable files from the complete tree
	await visitDirectory("")
	const snapshotFiles = new Map<string, string>()
	for (const { path: relativeFilePath } of selectFilesWithinLimit(treeEntries)) {
		// verify each resolved path before reading its contents
		const absolutePath = join(rootDirectory, relativeFilePath)
		if ((await realpath(absolutePath)) !== absolutePath) {
			throw Error()
		}
		// decode local files with the same UTF-8 rules as archive entries
		const sourceText = decodeInspectionSource(await Bun.file(absolutePath).bytes())
		if (sourceText !== undefined) {
			snapshotFiles.set(relativeFilePath, sourceText)
		}
	}
	return prepareSourceFiles(snapshotFiles, inspectionKind)
}
