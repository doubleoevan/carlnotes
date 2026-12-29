import { execFileSync } from "node:child_process"
import type { InspectionModelAttempt } from "@carlnotes/contracts/inspectionModelCalls"
// Performance compares full and incremental reads of the second commit against the first commit’s baseline.
// Quality compares an initial full read of the first commit with an incremental read of the second.
// Security reads the same client workspace and commits as Quality, on Claude Opus, and titles its first read's issues.
import { SECURITY_INSPECTION_MODEL } from "@carlnotes/contracts/inspectionProviders"
import { INSPECTION_KINDS, type InspectionSubject } from "@carlnotes/contracts/inspections"
import { toInspectionModelAliases } from "@carlnotes/models/inspectionModelAliases"
import { withInspectionCalls, withInspectionStep } from "@carlnotes/models/inspectionModelCalls"
import { toTokenCostDollars } from "@carlnotes/models/inspectionModelCallUsage"
import { readLiteLLMModelPrices } from "@carlnotes/models/litellmProxy"
import { findInspectionFindings } from "@carlnotes/pipeline/inspections/findInspectionFindings"
import { toInspectableFiles } from "@carlnotes/pipeline/inspections/inspectableFiles"
import { createMemoryCheckpointStore } from "@carlnotes/pipeline/inspections/inspectionCheckpoint"
import { prepareInspectionGuidance } from "@carlnotes/pipeline/inspections/inspectionGuidance"
import { decideInspectionRead } from "@carlnotes/pipeline/inspections/inspectionReadDecision"
import { countInspectedLines, toInspectionReportCard } from "@carlnotes/pipeline/inspections/inspectionReportCard"
import { unchangedInspectionFiles } from "@carlnotes/pipeline/inspections/inspectionRepositoryMap"
import { readInspectionRulebook } from "@carlnotes/pipeline/inspections/inspectionRulebook"
import { selectInspectionSnapshotFiles } from "@carlnotes/pipeline/inspections/inspectionScopes"
import { collectPerformanceCandidates } from "@carlnotes/pipeline/inspections/performanceCandidates"
import { expandQualityReadPaths } from "@carlnotes/pipeline/inspections/qualityReader"
import { readSnapshotSource } from "@carlnotes/pipeline/inspections/readAvailableSource"
import {
	hasCompleteRechecks,
	type RecheckableInspectionFinding,
	recheckInspectionFindings,
} from "@carlnotes/pipeline/inspections/recheckInspectionFindings"
import { requestInspectionFindingTitles } from "@carlnotes/pipeline/inspections/writeInspectionFindingTitles"
import { proofAnalyzer, recordEvalSpend } from "./inspectionEvalSpend"
import { refuseRepositoryRequests } from "./inspectionFixtures"
import { recordFinderToolCalls, toReadCoverage } from "./pairedReadCoverage"
import { pairedSnapshots } from "./pairedSnapshots"

// the kind a run measures: Performance on the synthetic commits, or Quality or Security on the client workspace
const isQualityEvaluation = Bun.argv.includes("--quality")
const isSecurityEvaluation = Bun.argv.includes("--security")
const isClientEvaluation = isQualityEvaluation || isSecurityEvaluation
const clientInspectionKind = isSecurityEvaluation ? ("security" as const) : ("quality" as const)

// Security's calls are bound to Claude Opus, as a Security inspection's are
const securityBinding = proofAnalyzer("anthropicStandard")
	? {
			inspectionKind: isClientEvaluation ? clientInspectionKind : ("performance" as const),
			inspectionModel: "anthropicStandard" as const,
			fixtureAnalyzer: "anthropicStandard" as const,
		}
	: isSecurityEvaluation
		? { inspectionKind: "security" as const, inspectionModel: SECURITY_INSPECTION_MODEL }
		: undefined

// a read's stage and a stored Inspection Finding
type InspectionReadStage = "before" | "full" | "incremental"
type StoredInspectionFinding = RecheckableInspectionFinding & { subject: InspectionSubject }

// what one read measured
type InspectionReadResult = {
	card?: ReturnType<typeof toInspectionReportCard>
	// its cost, duration, attempts, and compactions
	cost: number
	durationMs: number
	calls: number
	compactions: number
	// its open issues, the stored issues it found fixed, and whether every recheck finished
	open: StoredInspectionFinding[]
	fixed: string[]
	complete: boolean
}

// Share evidence between revisions and keep the comparison Full independent.
const fixturePair = { notes: new Map() }

// runs one read with its rechecks and guidance, and logs each attempt's cost, tokens, and duration
async function measureInspectionRead(
	stage: InspectionReadStage,
	snapshotFiles: Map<string, string>,
	storedFindings: StoredInspectionFinding[],
	selectedPaths?: string[],
): Promise<InspectionReadResult> {
	// the read's start, each attempt's latest row, and the finder's tool calls recorded from each saved step
	const started = Date.now()
	const costDollarsByAttemptId = new Map<string, number | null>()
	const modelAttempts = new Map<string, InspectionModelAttempt>()
	const inspectionKind = isClientEvaluation ? clientInspectionKind : ("performance" as const)
	const { checkpointStore, toolCalls } = recordFinderToolCalls(
		createMemoryCheckpointStore(),
		INSPECTION_KINDS[inspectionKind].subjects,
	)
	const treeEntries = [...snapshotFiles].map(([path, text]) => ({ path, size: Buffer.byteLength(text) }))
	const sourceRead = await readSnapshotSource({ snapshotFiles, inspectionKind })
	const input = {
		useFileNotes: true,
		scopedReads: true,
		fixturePair: stage === "full" ? undefined : fixturePair,
		inspectionKind,
		repository: { githubRepositoryId: 1, visibility: "private" },
		readMode: stage === "incremental" ? ("incremental" as const) : ("full" as const),
		context: { releases: [], pages: [], costDollars: 0 },
		modulePaths: isClientEvaluation ? ["packages/client"] : null,
		snapshotFiles,
		sourceRead,
		treeEntries,
		storedFindings,
		checkpointStore,
		reservedCents: isClientEvaluation ? 5000 : 53000,
		selectedPaths,
		unchangedFiles: selectedPaths ? unchangedInspectionFiles(beforeMap, afterMap) : undefined,
	}
	return withInspectionCalls(
		`paired-${stage}`,
		"finder",
		async () => {
			// the pass, its rechecks, and its guidance, then the checkpoint they wrote
			const pass = await findInspectionFindings(input)
			await withInspectionStep("recheck", () => recheckInspectionFindings(input))
			await prepareInspectionGuidance(input)
			const finalCheckpoint = await checkpointStore.read()
			if (!finalCheckpoint) {
				throw new Error("Missing checkpoint")
			}

			// the read's issues, and the stored issues its rechecks found gone
			const reportedInspectionFindings = finalCheckpoint.pass.findings
			const recheckResults = finalCheckpoint.rechecks?.results ?? {}
			const fixed = storedFindings
				.filter((inspectionFinding) => recheckResults[inspectionFinding.id]?.mechanismStatus === "absent")
				.map((inspectionFinding) => inspectionFinding.symbolName)
			const open: StoredInspectionFinding[] = reportedInspectionFindings.map((inspectionFinding) => ({
				...inspectionFinding,
				id: inspectionFinding.fingerprint,
				status: "open",
			}))

			// a stored issue its rechecks found still present stays open
			for (const stored of storedFindings) {
				if (
					recheckResults[stored.id]?.mechanismStatus === "present" &&
					!open.some((inspectionFinding) => inspectionFinding.id === stored.id)
				) {
					open.push(stored)
				}
			}

			// whether every recheck finished, and the read's cost summed over its attempts
			const complete =
				(await hasCompleteRechecks(input)) && pass.passEnding === "finished" && !finalCheckpoint.isGuidanceIncomplete
			// total the recorded costs and reject an attempt without a cost
			const cost = [...costDollarsByAttemptId.values()].reduce<number>((totalCostDollars, attemptCostDollars) => {
				if (attemptCostDollars === null) {
					throw new Error("Unpriced fixture model attempt")
				}
				return totalCostDollars + attemptCostDollars
			}, 0)
			// build the report card for the performance fixture
			const card = isClientEvaluation
				? undefined
				: toInspectionReportCard({
						inspectionKind,
						findings: open.map((inspectionFinding) => ({ ...inspectionFinding, isNotInspected: false })),
						inspectedLineCount: countInspectedLines(snapshotFiles, inspectionKind),
						fixedCount: fixed.length,
						subjectsWithInspectionFindingCandidates: new Set(
							collectPerformanceCandidates({ sourceCandidates: sourceRead.candidates }).keys(),
						),
						unfinishedSubjects: finalCheckpoint.pass.unfinishedSubjects,
					})
			const result = {
				card,
				cost,
				complete,
				durationMs: Date.now() - started,
				calls: costDollarsByAttemptId.size,
				compactions: pass.usage.compactionCount,
				fixed,
				open,
			}
			console.log(
				JSON.stringify({
					...result,
					stage,
					open: open.map((inspectionFinding) => [
						inspectionFinding.filePath,
						inspectionFinding.symbolName,
						inspectionFinding.findingType,
					]),
				}),
			)

			// the files and lines the finder read of its selection, and each subject's calls, tokens, and cost
			const snapshotSelection = selectInspectionSnapshotFiles(snapshotFiles, selectedPaths, inspectionKind)
			console.log(
				JSON.stringify({ stage, coverage: toReadCoverage(snapshotSelection, toolCalls, [...modelAttempts.values()]) }),
			)
			return result
		},
		async (modelAttempt, pendingCents) => {
			// charge the attempt to the shared spend record, then keep its cost and latest row
			await recordEvalSpend(modelAttempt, pendingCents)
			costDollarsByAttemptId.set(modelAttempt.id, modelAttempt.costDollars)
			modelAttempts.set(modelAttempt.id, modelAttempt)
			if (modelAttempt.durationMs !== null) {
				console.log(
					JSON.stringify({
						stage,
						attempt: modelAttempt.id,
						role: modelAttempt.role,
						subject: modelAttempt.subject,
						alias: modelAttempt.alias,
						modelId: modelAttempt.modelId,
						costDollars: modelAttempt.costDollars,
						tokens: modelAttempt.tokens,
						effort: modelAttempt.effort,
						durationMs: modelAttempt.durationMs,
						tools: modelAttempt.tools.reduce((sum, toolCall) => sum + toolCall.resultBytes, 0),
						payer: modelAttempt.payer,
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
async function measureTitles(storedFindings: StoredInspectionFinding[]): Promise<void> {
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
				inspectionFindings: storedFindings.map(({ id, findingType, subject, filePath, mechanism }) => ({
					id,
					findingType,
					subject,
					filePath,
					mechanism,
				})),
			}),
		async (attemptRow, pendingCents) => {
			// charge the attempt to the shared spend record and keep its latest row
			await recordEvalSpend(attemptRow, pendingCents)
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
async function clientSnapshots(): ReturnType<typeof pairedSnapshots> {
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
	const { map: beforeMap } = await readSnapshotSource({
		snapshotFiles: beforeSnapshot,
		inspectionKind: clientInspectionKind,
	})
	const { map: afterMap } = await readSnapshotSource({
		snapshotFiles: afterSnapshot,
		inspectionKind: clientInspectionKind,
	})
	const clientEvaluationIdentity = { alias: clientInspectionKind, selection: "packages/client" }
	const previous = {
		...clientEvaluationIdentity,
		map: beforeMap,
		rules: toRules(beforeSnapshot),
		lastFullAt: new Date().toISOString(),
	}
	const decision = decideInspectionRead({
		...clientEvaluationIdentity,
		current: afterMap,
		previous,
		rules: toRules(afterSnapshot),
		first: false,
		isAncestor: true,
		now: new Date(),
	})
	return { before: beforeSnapshot, after: afterSnapshot, decision, beforeMap, afterMap }
}

// the snapshots and the read decision
const { before, after, decision, beforeMap, afterMap } = await (isClientEvaluation
	? clientSnapshots()
	: pairedSnapshots())

// widen an incremental Quality read's paths to cover their copies
if (isQualityEvaluation && decision.mode === "incremental") {
	const paths = await expandQualityReadPaths(after, decision.paths, decision.remainingBytes)
	if (!paths) {
		throw new Error("The pinned selection needs a full read to cover copies")
	}
	decision.paths = paths
}

// the decision, which must be an incremental read
console.log(JSON.stringify({ before: beforeMap.digest, after: afterMap.digest, decision }))
if (decision.mode !== "incremental") {
	throw new Error("Fixture exceeded the incremental allowance")
}
if (!Bun.argv.includes("--plan")) {
	// the first commit's full read, then Security's titles call over its issues
	const initialFullRead = await measureInspectionRead("before", before, [])
	if (!initialFullRead.complete) {
		throw new Error("Incomplete initial read")
	}
	if (isSecurityEvaluation) {
		await measureTitles(initialFullRead.open)
	}

	// the full read to compare with, and the second commit's incremental read
	const comparisonFullRead = isClientEvaluation
		? initialFullRead
		: await measureInspectionRead("full", after, initialFullRead.open)
	const incrementalRead = await measureInspectionRead("incremental", after, initialFullRead.open, decision.paths)

	// compare the query, export, model call and worker across both reads
	const expectedFixedSymbols = ["salesExport", "ask", "startJobs"]
	const priorInspectionFindings = initialFullRead.open.filter(
		(inspectionFinding) => !expectedFixedSymbols.includes(inspectionFinding.symbolName),
	)
	const hasRetainedPriorInspectionFindings = priorInspectionFindings.every((inspectionFinding) =>
		incrementalRead.open.some((openInspectionFinding) => openInspectionFinding.id === inspectionFinding.id),
	)
	const hasBothNewInspectionFindings = ["ledgerHistory", "priceList"].every((name) =>
		incrementalRead.open.some((inspectionFinding) => inspectionFinding.symbolName === name),
	)
	const hasExpectedFixes = expectedFixedSymbols.every((symbol) =>
		[incrementalRead, comparisonFullRead].every((read) => read.fixed.includes(symbol)),
	)
	const hasSameReportCard = JSON.stringify(incrementalRead.card) === JSON.stringify(comparisonFullRead.card)
	const hasSameOpenFingerprints =
		JSON.stringify(incrementalRead.open.map((inspectionFinding) => inspectionFinding.fingerprint).sort()) ===
		JSON.stringify(comparisonFullRead.open.map((inspectionFinding) => inspectionFinding.fingerprint).sort())
	const isReadComplete = [initialFullRead, comparisonFullRead, incrementalRead].every(
		(result) => result.complete && !result.compactions,
	)
	// Report the ratio for every kind. Only Performance grades the cost of an incremental read.
	const incrementalCostRatio = incrementalRead.cost / comparisonFullRead.cost
	// require a complete read for every evaluation
	const isEvaluationPassed =
		isReadComplete &&
		(isClientEvaluation ||
			// check findings, fixes and the cost limit
			(hasBothNewInspectionFindings &&
				hasRetainedPriorInspectionFindings &&
				hasExpectedFixes &&
				hasSameReportCard &&
				hasSameOpenFingerprints &&
				incrementalCostRatio <= 0.5))
	// print the result for this evaluation mode
	console.log(
		JSON.stringify(
			isClientEvaluation
				? { complete: isReadComplete, ratio: incrementalCostRatio, passed: isEvaluationPassed }
				: {
						both: hasBothNewInspectionFindings,
						retained: hasRetainedPriorInspectionFindings,
						fixed: hasExpectedFixes,
						sameGrades: hasSameReportCard,
						sameFindings: hasSameOpenFingerprints,
						complete: isReadComplete,
						ratio: incrementalCostRatio,
						passed: isEvaluationPassed,
					},
		),
	)
	if (!isEvaluationPassed) {
		process.exitCode = 1
	}
}
