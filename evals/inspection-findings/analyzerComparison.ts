import { existsSync, lstatSync, readFileSync, realpathSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import type { InspectionKind } from "@carlnotes/contracts/enums"
import type { InspectionModelAttempt } from "@carlnotes/contracts/inspectionModelCalls"
import { withInspectionCalls } from "@carlnotes/models/inspectionModelCalls"
import {
	evidenceDigest,
	fileBatches,
	fileInputs,
	fileReadPrompt,
	type InspectionFileNote,
	joinFileNote,
} from "@carlnotes/pipeline/inspections/inspectionFileNotes"
import { readSnapshotSource } from "@carlnotes/pipeline/inspections/readAvailableSource"
import { readFileBatch } from "@carlnotes/pipeline/inspections/readFileBatch"
import { redactInspectionModelFiles } from "@carlnotes/pipeline/inspections/redactInspectionModelFiles"
import { privatePath } from "../evalPrivate"
import {
	type Analyzer,
	type AnalyzerCase,
	type AnalyzerScore,
	analyzerChoice,
	hasPerfectOpusScore,
	passesComparisonBar,
} from "./analyzerChoice"
import { fixtureLeads, readEvidenceKey } from "./fileReadScores"
import {
	evalRound,
	evaluationSpend,
	proofAccount,
	proofDirectory,
	proofProxy,
	recordEvalSpend,
	remainingInspectionDollars,
} from "./inspectionEvalSpend"
import { scoreInspectionFindings } from "./inspectionFixtureScores"
import { loadNamedFixture, refuseRepositoryRequests, runFixtureInspectionFindingPass } from "./inspectionFixtures"
import { toInspectionModelCallReport } from "./inspectionModelCallReport"
import { judgmentCosts } from "./judgmentCosts"
import { runTechStackEval } from "./techStackEval"
import { readStackFixture, TECH_STACK_FIXTURES, type TechStackFixtureName } from "./techStackFixtures"

type Summary = AnalyzerScore & {
	costs?: ReturnType<typeof judgmentCosts>
	leads: number
	dollars: number
	duration: number
}
const reader = "anthropicStandard"
const ledger = privatePath(proofAccount + ".sqlite")
const directory = join(ledger, "..", proofDirectory)
const runPaidEval = Bun.argv.includes("--run")
const analyzer: Analyzer = Bun.argv.includes("--fable") ? "anthropicPremium" : "anthropicStandard"
const single = Bun.argv.find((value) => value.startsWith("--fixture="))?.slice(10)
// Refuse all live repositories and unexpected spend destinations.
refuseRepositoryRequests()
delete Bun.env.LANGFUSE_PUBLIC_KEY
delete Bun.env.LANGFUSE_SECRET_KEY
// Confirm the private ledger and isolated model proxy.
if (
	(runPaidEval && analyzer !== "anthropicStandard") ||
	Bun.env.INSPECTION_EVAL_LEDGER !== ledger ||
	Bun.env.EVAL_BUDGET_NAME !== proofAccount ||
	Bun.env.LITELLM_BASE_URL !== proofProxy
) {
	// Reject symlinks and group-readable evidence.
	throw Error("Unmetered comparison")
}
if (realpathSync(directory) !== directory || (lstatSync(directory).mode & 0o077) !== 0) {
	throw Error("Unsafe evidence")
}

// Record the entire completed discovery condition before dispatching either analyzer.
const prompt = await fileReadPrompt(true)
const cases = [
	"orders-api",
	"model-calls",
	"worker-deploys",
	"shop-monorepo",
	"quality-store",
	"freight-gateway/performance",
	"freight-gateway/quality",
	"inventory-service",
	"parcel-tracker",
	"order-fulfillment",
	"recipe-marketplace",
	"clinic-scheduling",
	"bike-rental",
	"event-tickets",
	"library-loans",
	...Object.keys(TECH_STACK_FIXTURES),
]
// Bind both models to the same scoring, recheck, guidance and production prompt inputs.
const dependencies = [
	"evals/inspection-findings/inspectionFixtures.ts",
	"evals/inspection-findings/inspectionFixtureScores.ts",
	"evals/inspection-findings/techStackEval.ts",
	"evals/inspection-findings/techStackFixtures.ts",
	"evals/inspection-findings/analyzerComparison.ts",
	"evals/inspection-findings/analyzerChoice.ts",
	"evals/inspection-findings/judgmentCosts.ts",
	"evals/inspection-findings/inspectionModelCallReport.ts",
	"packages/models/inspectionDecisionModel.ts",
	"litellm-config.yaml",
	...new Bun.Glob("packages/models/prompts/*.md").scanSync(),
	...new Bun.Glob("packages/pipeline/inspections/*.ts").scanSync(),
]
	.filter((file) => !file.endsWith(".test.ts"))
	.sort()
const revisionDigest = evidenceDigest(
	await Promise.all(dependencies.map(async (file) => [file, evidenceDigest(await Bun.file(file).text())])),
)
const results: Summary[] = []
const evidence: AnalyzerCase[] = []
const prepared = []
if (single && !cases.includes(single)) {
	throw Error("Unknown comparison fixture")
}
// Prepare matching inputs before any comparison.
for (const name of cases) {
	if (single && single !== name && analyzer === reader) {
		continue
	}
	// Load frozen package inputs separately from source labels.
	const stack = Object.hasOwn(TECH_STACK_FIXTURES, name) ? (name as TechStackFixtureName) : undefined
	const fixture = stack ? undefined : await loadNamedFixture(name)
	const kind: InspectionKind = fixture?.labels.inspectionKind ?? (stack ? "upgrades" : "performance")
	const revision = stack ? TECH_STACK_FIXTURES[stack].digest : fixture?.commitSha
	if (!revision) {
		throw Error("Comparison requires a pinned fixture")
	}
	// Include current input identity and effective instructions in every reuse key.
	const snapshotFiles =
		fixture?.snapshotFiles ?? new Map(Object.entries((await readStackFixture(name as TechStackFixtureName)).files))
	const repository = fixture?.repository ?? { githubRepositoryId: 1, visibility: "public" as const }
	const source = await readSnapshotSource({ snapshotFiles, inspectionKind: kind })
	const masked = redactInspectionModelFiles({
		snapshotFiles,
		selectionFiles: snapshotFiles,
		repository,
		inspectionKind: "security",
	})
	const inputs = fileInputs(source, masked, prompt, reader)
	const frozenRead = new Map<string, InspectionFileNote>()
	const ranges = new Map<string, Record<number, InspectionFileNote>>()
	// Keep the isolated, hinted Opus result unchanged. Never synthesize a missing record.
	for (const batch of fileBatches(inputs)) {
		const key = readEvidenceKey(reader, prompt.identity, revision, name, false, true, batch)
		const file = join(directory, `${key}.json`)
		if (!existsSync(file) && stack && runPaidEval && analyzer === reader) {
			// Fence a second discovery after a lost receipt.
			if (remainingInspectionDollars() < 1.4) {
				continue
			}
			writeFileSync(`${file}.claim`, JSON.stringify({ started: Date.now() }), { flag: "wx", mode: 0o600 })
			const started = Date.now()
			const reply = await evalRound.run({ suite: `discovery/${name}`, round: 1 }, () =>
				withInspectionCalls(
					key,
					"fileRead",
					() => readFileBatch({ batch, inspectionKind: kind, system: prompt.system }),
					recordEvalSpend,
					{ inspectionKind: kind, inspectionModel: reader },
				),
			)
			writeFileSync(
				file,
				JSON.stringify({
					notes: [...reply.notes],
					dollars: reply.dollars,
					duration: Date.now() - started,
					empty: reply.empty,
				}),
				{ flag: "wx", mode: 0o600 },
			)
		}
		// Require one intact artifact under the private directory.
		if (!existsSync(file)) {
			continue
		}
		// Restore the designated input by its opaque index.
		const { notes } = readSavedResult(file)
		for (const [index, note] of notes) {
			const range = batch[index]
			if (range) {
				ranges.getOrInsertComputed(range.input.path, () => ({}))[range.start] = note
			}
		}
	}
	// A split input needs all its ranges, even across two batches.
	for (const input of inputs) {
		const note = joinFileNote(input, ranges.get(input.path) ?? {})
		if (note) {
			frozenRead.set(input.path, note)
		}
	}
	// Check the estimated price before dispatch.
	const leads = [...frozenRead.values()].flatMap((note) => note.leads).filter((lead) => lead.kind === kind).length
	const due = stack
		? leads
		: (await fixtureLeads({ inspectionKind: kind, source, inputs, snapshotFiles }, frozenRead)).length
	const estimated = (stack ? 1.4 : 0.45 + due * 0.075) * (analyzer === reader ? 1 : 2)
	const plan = { name, kind, leads, due, missing: snapshotFiles.size - frozenRead.size, estimated }
	const row: AnalyzerCase = { name, kind }
	evidence.push(row)
	// Count a missing file against its kind.
	if (plan.missing) {
		if (!single || single === name) {
			console.log(JSON.stringify(plan))
		}
		continue
	}
	// Never treat a partial or earlier request as passing evidence.
	const batchHash = evidenceDigest([
		revisionDigest,
		revision,
		name,
		prompt.identity,
		[...frozenRead],
		await Bun.file("packages/models/prompts/analyze-inspection-leads.md").text(),
		await Bun.file("packages/pipeline/inspections/analyzeInspectionLeads.ts").text(),
	])

	// Load all Opus results before deciding whether a kind needs Fable.
	const opusResultPath = join(directory, `${batchHash}-${reader}.json`)
	if (existsSync(opusResultPath)) {
		row.opus = readSavedResult(opusResultPath).summary
	}
	prepared.push({ row, plan, fixture, stack, frozenRead, batchHash })
}
// Reprice each call against the remaining shared allowance.
for (const item of prepared) {
	const { row, plan, fixture, stack, frozenRead, batchHash } = item
	const { name, kind, leads, estimated } = plan
	if (single && single !== name) {
		continue
	}
	// Skip the second model when no score can improve.
	if (analyzer !== reader && hasPerfectOpusScore(evidence.filter((other) => other.kind === kind))) {
		console.log(JSON.stringify({ name, kind, estimated: 0, skipped: "perfect Opus result" }))
		continue
	}
	const key = join(directory, `${batchHash}-${analyzer}.json`)
	const scoreKey = analyzer === reader ? "opus" : "fable"
	const available = remainingInspectionDollars()
	// Restore only the current comparison identity.
	if (existsSync(key)) {
		const cached = readSavedResult(key).summary
		row[scoreKey] = cached
		results.push(cached)
		console.log(JSON.stringify(cached))
		continue
	}
	// Recover matching observations without a new spending requirement.
	if (!runPaidEval || available < estimated) {
		console.log(JSON.stringify(plan))
		continue
	}
	// Require an Opus observation before any Fable run.
	if (analyzer !== reader && !row.opus) {
		throw Error("Opus evidence required first")
	}
	// Record only numeric measurements and fixture identities in the public log.
	writeFileSync(`${key}.claim`, JSON.stringify({ started: Date.now() }), { flag: "wx", mode: 0o600 })
	const started = Date.now()
	const calls = new Map<string, InspectionModelAttempt>()
	const base = { name, kind, analyzer, leads, failed: 0, empty: 0 }
	const summary: Summary = await evalRound.run({ suite: `analysis/${analyzer}/${name}`, round: 1 }, async () => {
		if (stack) {
			const { report } = await runTechStackEval(reader, "full", stack, { fixtureAnalyzer: analyzer, frozenRead })
			return {
				...base,
				failed: report.failedCalls,
				empty: report.emptyCalls,
				found: report.found,
				misses: report.isBarMet ? [] : ["package gate"],
				falseFindings: report.flagged,
				complete:
					report.isBarMet &&
					!report.failedCalls &&
					!report.emptyCalls &&
					!report.otherModelCallCount &&
					report.unknownReceipts === 0,
				units: report.unitCount,
				passed: report.passedUnitCount,
				dollars: report.receiptDollars,
				duration: Date.now() - started,
			}
		}
		if (!fixture) {
			throw Error("Missing fixture")
		}
		const result = await withInspectionCalls(
			batchHash,
			"finder",
			() => runFixtureInspectionFindingPass(fixture, undefined, frozenRead),
			async (attempt, hold) => {
				await recordEvalSpend(attempt, hold)
				calls.set(attempt.id, attempt)
			},
			{ inspectionKind: kind, inspectionModel: reader, fixtureAnalyzer: analyzer },
		)
		// Apply production fingerprints, clean controls, rechecks and guidance.
		const score = scoreInspectionFindings(fixture.labels, result.inspectionFindings)
		const attempts = [...calls.values()]
		const failed = attempts.filter((call) => call.status !== "succeeded").length
		const empty = attempts.filter((call) => !call.tokens?.output).length
		// Keep failed and unclassified answers out of release evidence.
		const routes = toInspectionModelCallReport({ attempts, inspectionKind: kind, inspectionModel: reader, analyzer })
		const priced =
			!routes.otherModelCallCount && attempts.length > 0 && attempts.every((call) => call.costDollars !== null)
		// Require complete coverage and classifiable labels as well as valid receipts.
		const complete =
			priced &&
			!failed &&
			!empty &&
			!result.reportGaps.length &&
			result.passEnding === "finished" &&
			!score.unlabelledFindings.length &&
			!score.leftOutFindings.length
		// Report each scoring dimension separately.
		return {
			...base,
			costs: judgmentCosts(attempts, leads, result.usage.dueLeads ?? 0, result.usage.resolvedLeads ?? 0),
			found: score.foundSymbols.length,
			misses: score.missedSymbols,
			falseFindings: score.flaggedCleanSymbols.length,
			complete,
			units: score.unitCount,
			passed: score.passedUnitCount,
			dollars: result.costDollars,
			duration: Date.now() - started,
			failed,
			empty,
		}
	})
	writeFileSync(key, JSON.stringify({ summary }), { flag: "wx", mode: 0o600 })
	row[scoreKey] = summary
	results.push(summary)
	console.log(JSON.stringify(summary))
}
// Report partial runs without certifying the model.
const spend = evaluationSpend()
const allOpusBars = evidence.length === cases.length && evidence.every((item) => passesComparisonBar(item.opus))
const comparison = analyzerChoice(evidence, allOpusBars, spend.refused)
const expected = evidence.filter(
	(row) => analyzer === reader || !hasPerfectOpusScore(evidence.filter((other) => other.kind === row.kind)),
)
console.log(JSON.stringify({ analyzer, count: results.length, microdollars: spend.microdollars, comparison }))
// Reject isolated, incomplete and failing results.
if (
	single ||
	evidence.length !== cases.length ||
	results.length !== expected.length ||
	results.some((score) => !passesComparisonBar(score))
) {
	process.exitCode = 1
}

function readSavedResult(path: string): { notes: [number, InspectionFileNote][]; summary: Summary } {
	if (realpathSync(path) !== path || !lstatSync(path).isFile() || lstatSync(path).nlink !== 1) {
		throw Error("Unsafe fixture artifact")
	}
	return JSON.parse(readFileSync(path, "utf8"))
}
