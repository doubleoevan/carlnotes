import { readdir, realpath, stat } from "node:fs/promises"
import { join } from "node:path"
import { parseArgs } from "node:util"
import { type InspectionKind, inspectionKinds } from "@carlnotes/contracts/enums"
import { inspectionReadKeys } from "@carlnotes/contracts/inspectionMeasurements"
import { INSPECTION_SIZE_LIMIT_BYTES, INSPECTION_TREE_LIMIT_BYTES } from "@carlnotes/contracts/inspections"
import {
	createGitHubRepositoryReader,
	parseGitHubRepositoryUrl,
} from "@carlnotes/pipeline/inspections/githubRepositoryReader"
import { toInspectableFiles } from "@carlnotes/pipeline/inspections/inspectableFiles"
import { decodeInspectionSource } from "@carlnotes/pipeline/inspections/inspectionArchive"
import { ReaderLimitError, readInspectionSource } from "@carlnotes/pipeline/inspections/inspectionSourceReader"
import { runPerformanceStaticChecks } from "@carlnotes/pipeline/inspections/inspectionStaticChecks"
import { readDependencies } from "@carlnotes/pipeline/inspections/packageDependencies"
import {
	prepareInspectionSnapshot,
	prepareSourceFiles,
} from "@carlnotes/pipeline/inspections/prepareInspectionSnapshot"
import { readQualityInspectionFindingCandidates } from "@carlnotes/pipeline/inspections/qualityReader"
import type { RepositoryTreeEntry } from "@carlnotes/pipeline/inspections/repositoryReader"
import { readSecurityInspectionFindingCandidates } from "@carlnotes/pipeline/inspections/securityReader"
import { measureReads, scaleReads } from "./inspectionReaderBenchmark"

// report the same fields even when the child exits without replying
const reportKeys = [
	"inspectableBytes",
	"filesRead",
	"linesRead",
	"peakResidentBytesPerMB",
	"parseWallMsPerMB",
	"completedRuns",
	...inspectionReadKeys,
]
const benchmarkMetrics: Record<string, number> = {}
let inspectionKind: InspectionKind = "performance"
let runCount = 1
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
			"memory-limit-mb": { type: "string" },
			"time-limit-ms": { type: "string" },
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

	// reject a step size outside scaled mode
	if (!benchmarkOptions.scaled && benchmarkOptions["step-mb"] !== undefined) {
		throw Error()
	}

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
		const repositoryMap = await readInspectionSource({
			files: inputFiles,
			metrics: runMetrics,
			timeLimitMs,
			memoryLimitBytes,
		})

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
		await runStaticChecks(inputFiles, repositoryMap, runMetrics)
		failureStage = "reader"
	}

	// choose between increasing the input size and repeating the same snapshot
	if (benchmarkOptions.scaled) {
		scaledReport = await scaleReads(snapshotFiles, runCount, stepBytes, measureRead)
	} else {
		await measureReads(snapshotFiles, runCount, measureRead, benchmarkMetrics)
	}

	// mark the completed benchmark successful
	benchmarkOutcome = "succeeded"
	failureStage = null
} catch {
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
	repositoryMap: Awaited<ReturnType<typeof readInspectionSource>>,
	benchmarkMetrics: Record<string, number>,
): Promise<void> {
	// stop before any verification, model or release lookup
	const checksStartedAtMs = performance.now()

	// count candidates for the selected inspection kind
	if (inspectionKind === "upgrades") {
		benchmarkMetrics.staticCheckCandidates = readDependencies(snapshotFiles).dependencies.length
	} else if (inspectionKind === "quality") {
		benchmarkMetrics.staticCheckCandidates = (await readQualityInspectionFindingCandidates(snapshotFiles)).length
	} else if (inspectionKind === "security") {
		benchmarkMetrics.staticCheckCandidates = (await readSecurityInspectionFindingCandidates(snapshotFiles)).length
	} else {
		// total the performance candidates across subjects
		benchmarkMetrics.staticCheckCandidates = [
			...runPerformanceStaticChecks(snapshotFiles, repositoryMap).values(),
		].reduce((candidateCount, subjectCandidates) => candidateCount + subjectCandidates.length, 0)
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
