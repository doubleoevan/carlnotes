import { execFileSync } from "node:child_process"
import type { InspectionModelAttempt } from "@carlnotes/contracts/inspectionModelCalls"
// Performance compares full and incremental reads of the second commit against the first commit’s baseline.
// Quality compares an initial full read of the first commit with an incremental read of the second.
// Security reads the same client workspace and commits as Quality, on Claude Opus, and titles its first read's issues.
import { SECURITY_INSPECTION_MODEL } from "@carlnotes/contracts/inspectionProviders"
import { INSPECTION_KINDS } from "@carlnotes/contracts/inspections"
import { toTokenCostDollars, withInspectionCalls, withInspectionStep } from "@carlnotes/models/inspectionModelCalls"
import { readLiteLLMModelPrices } from "@carlnotes/models/litellmProxy"
import { toInspectionModelAliases } from "@carlnotes/models/models"
import { findInspectionFindings, selectedSnapshot } from "@carlnotes/pipeline/inspections/findInspectionFindings"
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
import { requestInspectionFindingTitles } from "@carlnotes/pipeline/inspections/writeInspectionFindingTitles"
import { refuseRepositoryRequests } from "./inspectionFixtures"
import { recordFinderToolCalls, toReadCoverage } from "./pairedReadCoverage"
import { pairedSnapshots } from "./pairedSnapshots"

// the kind a run measures: Performance on the synthetic commits, or Quality or Security on the client workspace
const isQualityEvaluation = Bun.argv.includes("--quality")
const isSecurityEvaluation = Bun.argv.includes("--security")
const isClientEvaluation = isQualityEvaluation || isSecurityEvaluation
const clientInspectionKind = isSecurityEvaluation ? ("security" as const) : ("quality" as const)

// Security's calls are bound to Claude Opus, as a Security inspection's are
const securityBinding = isSecurityEvaluation
	? { inspectionKind: "security" as const, inspectionModel: SECURITY_INSPECTION_MODEL }
	: undefined

// a read's stage and a stored issue
type Stage = "before" | "full" | "incremental"
type Stored = RecheckableInspectionFinding

// what one read measured
type Result = {
	// its cost, duration, attempts, and compactions
	cost: number
	durationMs: number
	calls: number
	compactions: number
	// its open issues, the stored issues it found fixed, and whether every recheck finished
	open: Stored[]
	fixed: string[]
	complete: boolean
}

// runs one read with its rechecks and guidance, and logs each attempt's cost, tokens, and duration
async function measure(
	stage: Stage,
	snapshotFiles: Map<string, string>,
	storedFindings: Stored[],
	selectedPaths?: string[],
): Promise<Result> {
	// the read's start, each attempt's latest row, and the finder's tool calls recorded from each saved step
	const started = Date.now()
	const receipts = new Map<string, number | null>()
	const modelAttempts = new Map<string, InspectionModelAttempt>()
	const inspectionKind = isClientEvaluation ? clientInspectionKind : ("performance" as const)
	const { checkpointStore, toolCalls } = recordFinderToolCalls(
		createMemoryCheckpointStore(),
		INSPECTION_KINDS[inspectionKind].subjects,
	)
	const treeEntries = [...snapshotFiles].map(([path, text]) => ({ path, size: Buffer.byteLength(text) }))
	const input = {
		inspectionKind,
		readMode: stage === "incremental" ? ("incremental" as const) : ("full" as const),
		context: { releases: [], pages: [], costDollars: 0 },
		modulePaths: isClientEvaluation ? ["packages/client"] : null,
		snapshotFiles,
		treeEntries,
		storedFindings,
		checkpointStore,
		reservedCents: isClientEvaluation ? 5000 : 53000,
		selectedPaths,
		unchangedFiles: selectedPaths ? unchangedInspectionFiles(map, current) : undefined,
	}
	return withInspectionCalls(
		`paired-${stage}`,
		"finder",
		async () => {
			// the pass, its rechecks, and its guidance, then the checkpoint they wrote
			const pass = await findInspectionFindings(input)
			await withInspectionStep("recheck", () => recheckInspectionFindings(input))
			await prepareInspectionGuidance(input)
			const final = await checkpointStore.read()
			if (!final) {
				throw new Error("Missing checkpoint")
			}

			// the read's issues, and the stored issues its rechecks found gone
			const reports = final.pass.findings
			const results = final.rechecks?.results ?? {}
			const fixed = storedFindings.filter((f) => results[f.id]?.mechanismStatus === "absent").map((f) => f.symbolName)
			const open: Stored[] = reports.map((f) => ({ ...f, id: f.fingerprint, status: "open" }))

			// a stored issue its rechecks found still present stays open
			for (const stored of storedFindings) {
				if (results[stored.id]?.mechanismStatus === "present" && !open.some((f) => f.id === stored.id)) {
					open.push(stored)
				}
			}

			// whether every recheck finished, and the read's cost summed over its attempts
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

			// the files and lines the finder read of its selection, and each subject's calls, tokens, and cost
			const snapshotSelection = selectedSnapshot(snapshotFiles, selectedPaths, inspectionKind)
			console.log(
				JSON.stringify({ stage, coverage: toReadCoverage(snapshotSelection, toolCalls, [...modelAttempts.values()]) }),
			)
			return result
		},
		async (row) => {
			receipts.set(row.id, row.costDollars)
			modelAttempts.set(row.id, row)
			if (row.durationMs !== null) {
				console.log(
					JSON.stringify({
						stage,
						attempt: row.id,
						role: row.role,
						subject: row.subject,
						alias: row.alias,
						modelId: row.modelId,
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
		securityBinding,
	)
}

/**
 * Titles a read's issues in one Claude Opus call, as a Security inspection does, and logs its tokens, its cost, and
 * what the same tokens cost at the titles model every other kind shares.
 */
async function measureTitles(storedFindings: Stored[]): Promise<void> {
	// a read with no issues makes no titles call, as a Security inspection does
	if (!storedFindings.length) {
		console.log(JSON.stringify({ stage: "titles", issues: 0, opusDollars: 0, sharedTitlesDollars: 0 }))
		return
	}

	// the call over the issues, with each attempt's latest row
	const modelAttempts = new Map<string, InspectionModelAttempt>()
	const { titles } = await withInspectionCalls(
		"paired-titles",
		"findingTitles",
		() =>
			requestInspectionFindingTitles({
				inspectionKind: "security",
				inspectionFindings: storedFindings.map(({ id, findingType, filePath, mechanism }) => ({
					id,
					findingType,
					filePath,
					mechanism,
				})),
			}),
		async (attemptRow) => {
			modelAttempts.set(attemptRow.id, attemptRow)
		},
		securityBinding,
	)

	// each attempt's tokens priced at the shared titles alias's rates
	const sharedPrices = await readLiteLLMModelPrices(
		toInspectionModelAliases("performance", "anthropicStandard").inspectionFindingTitles,
	)
	const attemptRows = [...modelAttempts.values()]
	const sharedTitlesDollars = attemptRows.reduce((dollarSum, { tokens }) => {
		if (!tokens) {
			throw new Error("A titles attempt has no token counts")
		}
		return dollarSum + toTokenCostDollars(tokens, sharedPrices)
	}, 0)

	// the Opus cost, the shared model's cost for the same tokens, and the difference
	const opusDollars = attemptRows.reduce((dollarSum, attemptRow) => dollarSum + (attemptRow.costDollars ?? 0), 0)
	console.log(
		JSON.stringify({
			stage: "titles",
			issues: storedFindings.length,
			titled: titles.size,
			attempts: attemptRows.map(({ tokens, durationMs, alias }) => ({ alias, tokens, durationMs })),
			opusDollars,
			sharedTitlesDollars,
			differenceDollars: opusDollars - sharedTitlesDollars,
		}),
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
			inspectionKind: clientInspectionKind,
			modulePaths: ["packages/client"],
			memberPaths: ["packages/client"],
		})
		return new Map(selected.files.map(({ path }) => [path, blobs.get(path) ?? ""]))
	}

	// Quality's rules change with its guides, and every other kind's rules are a constant, as in production
	const toRules = (snapshotFiles: Map<string, string>): string =>
		isQualityEvaluation ? JSON.stringify(readInspectionRulebook(snapshotFiles)) : "snapshot-v1/notes-v1"

	// Quality's pair, or the latest client pair that Security reads incrementally. On Quality's pair a Security read
	// is full, because a neighboring file passes its smaller allowance
	const [beforeCommit, afterCommit] = isSecurityEvaluation ? ["a16d3503", "81018954"] : ["60d5ef19", "0bb1f3e5"]

	// the two commits' files and maps, and the read the second commit calls for
	const beforeSnapshot = load(beforeCommit)
	const afterSnapshot = load(afterCommit)
	const map = buildInspectionMap(beforeSnapshot)
	const current = buildInspectionMap(afterSnapshot, map)
	const clientEvaluationIdentity = { alias: clientInspectionKind, selection: "packages/client" }
	const previous = {
		...clientEvaluationIdentity,
		map,
		rules: toRules(beforeSnapshot),
		lastFullAt: new Date().toISOString(),
	}
	const decision = decideInspectionRead({
		...clientEvaluationIdentity,
		current,
		previous,
		rules: toRules(afterSnapshot),
		first: false,
		isAncestor: true,
		now: new Date(),
	})
	return { before: beforeSnapshot, after: afterSnapshot, decision, map, current }
}

// the snapshots and the read decision. Quality widens an incremental read's paths to cover their copies
const { before, after, decision, map, current } = isClientEvaluation ? clientSnapshots() : await pairedSnapshots()
if (isQualityEvaluation && decision.mode === "incremental") {
	const paths = await expandQualityReadPaths(after, decision.paths, decision.remainingBytes)
	if (!paths) {
		throw new Error("The pinned selection needs a full read to cover copies")
	}
	decision.paths = paths
}

// the decision, which must be an incremental read
console.log(JSON.stringify({ before: map.digest, after: current.digest, decision }))
if (decision.mode !== "incremental") {
	throw new Error("Fixture exceeded the incremental allowance")
}
if (!Bun.argv.includes("--plan")) {
	// the first commit's full read, then Security's titles call over its issues
	const initialFullRead = await measure("before", before, [])
	if (!initialFullRead.complete) {
		throw new Error("Incomplete initial read")
	}
	if (isSecurityEvaluation) {
		await measureTitles(initialFullRead.open)
	}

	// the full read to compare with, and the second commit's incremental read
	const comparisonFullRead = isClientEvaluation ? initialFullRead : await measure("full", after, initialFullRead.open)
	const incrementalRead = await measure("incremental", after, initialFullRead.open, decision.paths)

	// Performance's issues: the prior issues kept, the two new issues, and the fixed export
	const prior = initialFullRead.open.filter((finding) => finding.symbolName !== "salesExport")
	const retained = prior.every((finding) => incrementalRead.open.some((row) => row.id === finding.id))
	const both = ["ledgerHistory", "priceList"].every((name) =>
		incrementalRead.open.some((finding) => finding.symbolName === name),
	)
	const fixed = incrementalRead.fixed.includes("salesExport")
	const complete = [initialFullRead, comparisonFullRead, incrementalRead].every(
		(result) => result.complete && !result.compactions,
	)
	// Report the ratio for every kind. Only Performance grades the cost of an incremental read.
	const incrementalCostRatio = incrementalRead.cost / comparisonFullRead.cost
	const isEvaluationPassed =
		complete && (isClientEvaluation || (both && retained && fixed && incrementalCostRatio <= 0.5))
	console.log(
		JSON.stringify(
			isClientEvaluation
				? { complete, ratio: incrementalCostRatio, passed: isEvaluationPassed }
				: { both, retained, fixed, complete, ratio: incrementalCostRatio, passed: isEvaluationPassed },
		),
	)
	if (!isEvaluationPassed) {
		process.exitCode = 1
	}
}
