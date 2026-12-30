import { Database } from "bun:sqlite"
import { appendFileSync } from "node:fs"
import type { InspectionKind, InspectionModel } from "@carlnotes/contracts/enums"
import type { InspectionModelAttempt } from "@carlnotes/contracts/inspectionModelCalls"
import type { InspectionPackageChange } from "@carlnotes/contracts/inspectionPackageChanges"
import { toInspectionReservationCents } from "@carlnotes/contracts/inspections"
import { withInspectionCalls } from "@carlnotes/models/inspectionModelCalls"
import { findInspectionFindings } from "@carlnotes/pipeline/inspections/findInspectionFindings"
import { createMemoryCheckpointStore } from "@carlnotes/pipeline/inspections/inspectionCheckpoint"
import type { FixtureEvidence } from "@carlnotes/pipeline/inspections/inspectionFinderOptions"
import { inspectionSkillInputs } from "@carlnotes/pipeline/inspections/inspectionSkillInputs"
import { planSkillPairs } from "@carlnotes/pipeline/inspections/inspectionSkillPlan"
import { readSnapshotSource } from "@carlnotes/pipeline/inspections/readAvailableSource"
import type { VerifiedInspectionFinding } from "@carlnotes/pipeline/inspections/verifyInspectionFinding"
import { privatePath } from "../evalPrivate"
import { gradeSkills, verifyHonoAnswerKey } from "./gradeInspectionSkills"
import { evalRound, evaluationSpend, recordEvalSpend, withReleaseLedger } from "./inspectionEvalSpend"
import { fixtureEntries, fixtureRelease, type SkillFixture, skillFixtureFiles } from "./skillFixtures"

type Condition = { fixture: SkillFixture; entries: boolean; ordinary: boolean; sonnet: boolean; runs: number }
const assisted = { entries: true, ordinary: false, sonnet: false, runs: 3 }
const conditions: Condition[] = [
	{ ...assisted, fixture: "hono" },
	{ ...assisted, fixture: "hono", ordinary: true },
	{ ...assisted, fixture: "go" },
	{ ...assisted, fixture: "zod" },
	{ ...assisted, fixture: "hono", entries: false, runs: 1 },
	{ ...assisted, fixture: "hono", sonnet: true, runs: 1 },
	{ ...assisted, fixture: "hono", sonnet: true, entries: false, runs: 1 },
]

// Check the fixture boundary before opening the ledger.
async function checkFixtures() {
	await verifyHonoAnswerKey()
	for (const fixture of ["hono", "go", "zod"] as const) {
		const files = skillFixtureFiles(fixture)
		const entries = fixtureEntries(fixture)
		const inputs = await inspectionSkillInputs({ files, kind: "upgrades", load: async () => entries })
		const pairs = planSkillPairs({ inputs, files, kind: "upgrades", scope: "fixture", preview: true })
		// Reject a fixture whose entries cannot reach a review.
		if (
			new Set(pairs.map((pair) => pair.reference.id)).size !== entries.length ||
			!pairs.some((pair) => !pair.target && !pair.unused)
		) {
			throw Error("Missing eligible fixture entry")
		}
		// Require the non-importing runtime and helper files.
		if (fixture === "hono") {
			for (const file of ["redirect.ts", "server.ts", "session-cookie.ts", "Dockerfile"]) {
				if (!pairs.some((pair) => !pair.target && !pair.unused && pair.path.endsWith(file))) {
					throw Error("Missing Hono evidence")
				}
			}
		}
		// Print only fixture counts during the unpaid plan.
		console.log(fixture, files.size, entries.length, pairs.length)
	}
}

// Start each comparison from a clean set of notes.
async function trial(condition: Condition, round: number) {
	const { fixture, ordinary, entries, sonnet } = condition
	const attemptId = crypto.randomUUID()
	const files = skillFixtureFiles(fixture)
	const catalog = fixtureEntries(fixture)
	const issues: VerifiedInspectionFinding[] = []
	let actions: InspectionPackageChange[] = []
	// Keep the physical receipts across the four kinds.
	const attempts = new Map<string, InspectionModelAttempt>()
	const pair: FixtureEvidence = { notes: new Map() }
	const kinds: InspectionKind[] = fixture === "hono" ? ["upgrades", "performance", "quality", "security"] : ["upgrades"]
	let complete = true
	for (const inspectionKind of kinds) {
		const inspectionModel: InspectionModel = "anthropicStandard"
		const fixtureAnalyzer: InspectionModel = sonnet && inspectionKind !== "security" ? "sonnet5_6" : inspectionModel
		// Separate release metadata from source discovery.
		const snapshotFiles = new Map(files)
		const metadata = new Map<string, string>()
		for (const [path, body] of snapshotFiles) {
			if (/(package-lock\.json|go\.sum|\.bun-version)$/.test(path)) {
				metadata.set(path, body)
				snapshotFiles.delete(path)
			}
		}
		// Bind the same frozen input, approved model, role and payer on both paths.
		const sourceRead = await readSnapshotSource({ snapshotFiles, inspectionKind })
		const identity = ["skills", fixture, inspectionKind, fixtureAnalyzer, ordinary, entries, round, attemptId].join("-")
		const result = await withInspectionCalls(
			identity,
			"finder",
			() =>
				findInspectionFindings({
					inspectionKind,
					sourceRead,
					snapshotFiles,
					scopedReads: true,
					useFileNotes: !ordinary,
					fixturePair: pair,
					readMode: "full",
					modulePaths: null,
					repository: { githubRepositoryId: 1, visibility: "public" },
					treeEntries: [...files].map(([path, text]) => ({ path, size: Buffer.byteLength(text) })),
					context: { releases: [], pages: [], costDollars: 0 },
					reservedCents: toInspectionReservationCents(inspectionKind),
					checkpointStore: createMemoryCheckpointStore(),
					skillSource: entries ? { identity, metadata, load: async () => catalog } : undefined,
					packageChangeRead:
						inspectionKind === "upgrades"
							? {
									asOf: new Date("2026-12-29T00:00:00Z"),
									metadata,
									isPrivate: false,
									loadPackageEvidence: fixtureRelease,
									loadGoModuleEvidence: fixtureRelease,
									save: async (rows, _incomplete, _guidance, gaps) => {
										actions = rows
										console.log(
											"verified actions",
											rows.length,
											gaps.filter((gap) => gap.packageName === "hono").map((gap) => gap.packageCoverageReason),
										)
									},
								}
							: undefined,
				}),
			async (attempt, pending) => {
				await recordEvalSpend({ ...attempt, readMode: "full" }, pending)
				attempts.set(attempt.id, attempt)
			},
			{ inspectionKind, inspectionModel, fixtureAnalyzer },
		)
		complete &&= result.passEnding === "finished"
		issues.push(...result.inspectionFindings)
		console.log(
			identity,
			result.passEnding,
			result.inspectionFindings.length,
			actions.length,
			evaluationSpend().microdollars,
		)
	}
	// Retain raw findings only in a private grader artifact. Never expose them to a writer.
	const receipts = [...attempts.values()]
	// Validate each provider receipt before accepting the score.
	const valid =
		receipts.length > 0 &&
		receipts.every(
			(receipt) =>
				receipt.status === "succeeded" &&
				receipt.costDollars !== null &&
				(receipt.modelSource === "provider" || receipt.modelSource === "proxyReceipt") &&
				receipt.modelId?.split("/").at(-1) ===
					(receipt.alias.includes("sonnet") ? "claude-sonnet-5-6" : "claude-opus-5-6"),
		)
	// Grade the findings and migration places against the fixture.
	const grade = gradeSkills(fixture, issues, actions, entries)
	const score = {
		...condition,
		attemptId,
		round,
		grade,
		complete,
		valid,
		cost: receipts.reduce((dollars, receipt) => dollars + (receipt.costDollars ?? 0), 0),
	}
	appendFileSync(privatePath("use-inspection-skills-grades.jsonl"), `${JSON.stringify({ score, issues, actions })}\n`, {
		mode: 0o600,
	})
	console.log(JSON.stringify(score))
	return complete && valid && (condition.runs === 1 || grade.pass)
}

export async function runSkills(preview: boolean) {
	await checkFixtures()
	if (preview) {
		return 0
	}
	// Bind every attempt to the private ledger.
	const ledger = privatePath("use-inspection-skills.sqlite")
	if (Bun.env.INSPECTION_EVAL_LEDGER !== ledger || Bun.env.LITELLM_BASE_URL !== "http://127.0.0.1:46938") {
		throw Error("Require the isolated Skills proxy and ledger")
	}
	const limit = Bun.env.INSPECTION_EVAL_LIMIT_DOLLARS
	// Require both meters to agree on the authorized limit.
	if (
		Bun.env.EVAL_LIMIT_DOLLARS !== limit ||
		Bun.env.EVAL_BUDGET_NAME !== "inspection-skills" ||
		(limit !== "100" && limit !== "200")
	) {
		throw Error("Unexpected cap")
	}
	// Check refusal history while holding the release lock.
	return withReleaseLedger(ledger, async () => {
		const db = new Database(ledger, { readonly: true })
		const refusal = db
			.query(
				"select 1 from refused_reservations where json_extract(details, '$.reason')='limit' and json_extract(details,'$.limitMicrodollars')=100000000",
			)
			.get()
		db.close()
		if (limit === "200" && !refusal) {
			throw Error("The first cap has not refused a hold")
		}
		// Keep every required round when retrying an affected condition.
		const pendingTrials = skillTrials(Bun.env.INSPECTION_SKILLS_RETRY)
		const passed = await runSkillTrials(pendingTrials, runCondition, () => !!evaluationSpend().refused)
		return passed ? 0 : 1
	})
}

// Hold the ledger until every worker has finished, even after a transport failure.
export async function runSkillTrials(
	pendingTrials: ReturnType<typeof skillTrials>,
	runTrial: typeof runCondition,
	isSpendRefused: () => boolean,
): Promise<boolean> {
	async function runPendingTrials() {
		let passed = true
		while (pendingTrials.length && !isSpendRefused()) {
			const pendingTrial = pendingTrials.shift()
			if (!pendingTrial) {
				break
			}
			// Keep collecting independent conditions without logging any provider response.
			try {
				if (!(await runTrial(pendingTrial.condition, pendingTrial.round))) {
					passed = false
				}
			} catch {
				// Record only the public condition and round.
				console.error("Skill trial failed", conditionName(pendingTrial.condition), pendingTrial.round)
				passed = false
			}
		}
		return passed
	}
	// Wait for every in-flight receipt before releasing the spend lock.
	const workerResults = await Promise.allSettled([
		runPendingTrials(),
		runPendingTrials(),
		runPendingTrials(),
		runPendingTrials(),
	])
	return workerResults.every((result) => result.status === "fulfilled" && result.value) && !isSpendRefused()
}

function conditionName(condition: Condition) {
	if (condition.fixture !== "hono") {
		return condition.fixture
	}
	// Separate the ordinary path from both comparisons.
	if (condition.ordinary) {
		return "ordinary"
	}
	return (condition.sonnet ? "sonnet" : "default") + (condition.entries ? "" : "-without")
}

// A retry selects whole conditions. It cannot lower a bar or drop a round.
export function skillTrials(retry?: string) {
	const requestedNames = retry?.split(",")
	if (requestedNames?.some((name) => !conditions.some((condition) => conditionName(condition) === name))) {
		throw Error("Unknown Skills condition")
	}
	const selectedConditions = conditions.filter(
		(condition) => !requestedNames || requestedNames.includes(conditionName(condition)),
	)
	// Interleave conditions so an interrupted process can still report the completed comparisons.
	return [1, 2, 3].flatMap((round) =>
		selectedConditions.filter((condition) => condition.runs >= round).map((condition) => ({ condition, round })),
	)
}

async function runCondition(condition: Condition, round: number): Promise<boolean> {
	const suite = ["skills", condition.fixture, condition.entries, condition.ordinary, condition.sonnet].join("-")
	// Retain the exact round for every charge.
	return evalRound.run({ suite, round }, () => trial(condition, round))
}
