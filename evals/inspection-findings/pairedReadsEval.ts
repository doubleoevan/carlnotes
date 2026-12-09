import { execFileSync } from "node:child_process"
// Performance compares full and incremental reads of the second commit against the first commit’s baseline.
// Quality compares an initial full read of the first commit with an incremental read of the second.
import { withInspectionCalls, withInspectionStep } from "@carlnotes/models/inspectionModelCalls"
import { findInspectionFindings } from "@carlnotes/pipeline/inspections/findInspectionFindings"
import { toInspectableFiles } from "@carlnotes/pipeline/inspections/inspectableFiles"
import { createMemoryCheckpointStore } from "@carlnotes/pipeline/inspections/inspectionCheckpoint"
import { prepareInspectionGuidance } from "@carlnotes/pipeline/inspections/inspectionGuidance"
import { decideInspectionRead } from "@carlnotes/pipeline/inspections/inspectionReadDecision"
import { buildInspectionMap, unchangedInspectionFiles } from "@carlnotes/pipeline/inspections/inspectionRepositoryMap"
import { readInspectionRulebook } from "@carlnotes/pipeline/inspections/inspectionRulebook"
import { expandQualityReadPaths } from "@carlnotes/pipeline/inspections/qualityReader"
import {
	hasCompleteRechecks,
	type RecheckableInspectionFinding,
	recheckInspectionFindings,
} from "@carlnotes/pipeline/inspections/recheckInspectionFindings"
import { refuseRepositoryRequests } from "./inspectionFixtures"
import { pairedSnapshots } from "./pairedSnapshots"

const isQualityEvaluation = Bun.argv.includes("--quality")
type Stage = "before" | "full" | "incremental"
type Stored = RecheckableInspectionFinding
type Result = {
	cost: number
	open: Stored[]
	fixed: string[]
	durationMs: number
	complete: boolean
	compactions: number
	calls: number
}
async function measure(
	stage: Stage,
	snapshotFiles: Map<string, string>,
	storedFindings: Stored[],
	selectedPaths?: string[],
): Promise<Result> {
	const started = Date.now()
	const receipts = new Map<string, number | null>()
	const checkpointStore = createMemoryCheckpointStore()
	const treeEntries = [...snapshotFiles].map(([path, text]) => ({ path, size: Buffer.byteLength(text) }))
	const input = {
		inspectionKind: isQualityEvaluation ? ("quality" as const) : ("performance" as const),
		readMode: stage === "incremental" ? ("incremental" as const) : ("full" as const),
		context: { releases: [], pages: [], costDollars: 0 },
		modulePaths: isQualityEvaluation ? ["packages/client"] : null,
		snapshotFiles,
		treeEntries,
		storedFindings,
		checkpointStore,
		reservedCents: isQualityEvaluation ? 5000 : 53000,
		selectedPaths,
		unchangedFiles: selectedPaths ? unchangedInspectionFiles(map, current) : undefined,
	}
	return withInspectionCalls(
		`paired-${stage}`,
		"finder",
		async () => {
			const pass = await findInspectionFindings(input)
			await withInspectionStep("recheck", () => recheckInspectionFindings(input))
			await prepareInspectionGuidance(input)
			const final = await checkpointStore.read()
			if (!final) {
				throw new Error("Missing checkpoint")
			}
			const reports = final.pass.findings
			const results = final.rechecks?.results ?? {}
			const fixed = storedFindings.filter((f) => results[f.id]?.mechanismStatus === "absent").map((f) => f.symbolName)
			const open: Stored[] = reports.map((f) => ({ ...f, id: f.fingerprint, status: "open" }))
			for (const stored of storedFindings) {
				if (results[stored.id]?.mechanismStatus === "present" && !open.some((f) => f.id === stored.id)) {
					open.push(stored)
				}
			}
			const complete = await hasCompleteRechecks(input)
			const cost = [...receipts.values()].reduce<number>((sum, price) => {
				if (price === null) {
					throw new Error("Unresolved fixture receipt")
				}
				return sum + price
			}, 0)
			const result = {
				cost,
				complete,
				durationMs: Date.now() - started,
				calls: receipts.size,
				compactions: pass.usage.compactionCount,
				fixed,
				open,
			}
			console.log(
				JSON.stringify({ ...result, stage, open: open.map((f) => [f.filePath, f.symbolName, f.findingType]) }),
			)
			return result
		},
		async (row) => {
			receipts.set(row.id, row.costDollars)
			if (row.durationMs !== null) {
				console.log(
					JSON.stringify({
						stage,
						attempt: row.id,
						role: row.role,
						costDollars: row.costDollars,
						tokens: row.tokens,
						effort: row.effort,
						durationMs: row.durationMs,
						tools: row.tools.reduce((sum, t) => sum + t.resultBytes, 0),
						payer: row.payer,
					}),
				)
			}
		},
	)
}

refuseRepositoryRequests()
// Measure one complete CarlNotes workspace on two real commits. Read Git blobs without checking either out.
function clientSnapshots(): Awaited<ReturnType<typeof pairedSnapshots>> {
	const git = (...args: string[]): string => execFileSync("git", args, { encoding: "utf8" })
	const load = (commit: string): Map<string, string> => {
		const paths = git(
			"ls-tree",
			"-r",
			"--name-only",
			commit,
			"--",
			"packages/client",
			"AGENTS.md",
			"CLAUDE.md",
			"CONTRIBUTING.md",
			".agents/skills/domain-model",
			".agents/skills/code-style",
			".agents/skills/jsx-conventions",
			".agents/skills/write-docs",
		)
			.trim()
			.split("\n")
		const blobs = new Map(paths.map((path) => [path, git("show", `${commit}:${path}`)]))
		const treeEntries = [...blobs].map(([path, text]) => ({ path, size: Buffer.byteLength(text) }))
		const selected = toInspectableFiles({
			treeEntries,
			inspectionKind: "quality",
			modulePaths: ["packages/client"],
			memberPaths: ["packages/client"],
		})
		return new Map(selected.files.map(({ path }) => [path, blobs.get(path) ?? ""]))
	}
	const before = load("60d5ef19")
	const after = load("0bb1f3e5")
	const map = buildInspectionMap(before)
	const current = buildInspectionMap(after, map)
	const identity = { alias: "quality", selection: "packages/client" }
	const previous = {
		...identity,
		map,
		rules: JSON.stringify(readInspectionRulebook(before)),
		lastFullAt: new Date().toISOString(),
	}
	const decision = decideInspectionRead({
		...identity,
		current,
		previous,
		rules: JSON.stringify(readInspectionRulebook(after)),
		first: false,
		isAncestor: true,
		now: new Date(),
	})
	return { before, after, decision, map, current }
}
const { before, after, decision, map, current } = isQualityEvaluation ? clientSnapshots() : await pairedSnapshots()
if (isQualityEvaluation && decision.mode === "incremental") {
	const paths = await expandQualityReadPaths(after, decision.paths, decision.remainingBytes)
	if (!paths) {
		throw new Error("The pinned selection needs a full read to cover copies")
	}
	decision.paths = paths
}
console.log(JSON.stringify({ before: map.digest, after: current.digest, decision }))
if (decision.mode !== "incremental") {
	throw new Error("Fixture exceeded the incremental allowance")
}
if (!Bun.argv.includes("--plan")) {
	const initialFullRead = await measure("before", before, [])
	if (!initialFullRead.complete) {
		throw new Error("Incomplete initial read")
	}
	const comparisonFullRead = isQualityEvaluation ? initialFullRead : await measure("full", after, initialFullRead.open)
	const incrementalRead = await measure("incremental", after, initialFullRead.open, decision.paths)
	const prior = initialFullRead.open.filter((finding) => finding.symbolName !== "salesExport")
	const retained = prior.every((finding) => incrementalRead.open.some((row) => row.id === finding.id))
	const both = ["ledgerHistory", "priceList"].every((name) =>
		incrementalRead.open.some((finding) => finding.symbolName === name),
	)
	const fixed = incrementalRead.fixed.includes("salesExport")
	const complete = [initialFullRead, comparisonFullRead, incrementalRead].every(
		(result) => result.complete && !result.compactions,
	)
	// Report the ratio for both kinds. Only Performance grades the cost of an incremental read.
	const incrementalCostRatio = incrementalRead.cost / comparisonFullRead.cost
	const passed = complete && (isQualityEvaluation || (both && retained && fixed && incrementalCostRatio <= 0.5))
	console.log(
		JSON.stringify(
			isQualityEvaluation
				? { complete, ratio: incrementalCostRatio, passed }
				: { both, retained, fixed, complete, ratio: incrementalCostRatio, passed },
		),
	)
	if (!passed) {
		process.exitCode = 1
	}
}
