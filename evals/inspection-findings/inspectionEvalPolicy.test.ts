import { expect, test } from "bun:test"
import { join } from "node:path"
import { toAgentReadinessLayout } from "@carlnotes/pipeline/inspections/inspectionAgentReadiness"
import { collectInspectionFindingCandidates } from "@carlnotes/pipeline/inspections/inspectionCandidates"
import { toFindingPass } from "@carlnotes/pipeline/inspections/inspectionFindingPrompts"
import { decideInspectionRead } from "@carlnotes/pipeline/inspections/inspectionReadDecision"
import { expandIncrementalReadPaths } from "@carlnotes/pipeline/inspections/inspectionReadEvidence"
import { toInspectionScopePaths } from "@carlnotes/pipeline/inspections/inspectionSubjectContinuation"
import { readSnapshotSource } from "@carlnotes/pipeline/inspections/readAvailableSource"
import { readTestMap } from "@carlnotes/pipeline/inspections/sourceReadTestFixtures"
import {
	evaluatedInspectionModel,
	fixtureReadPlan,
	hasComparableSuiteCosts,
	isGoSuite,
	passesFixtureChecks,
	passesInspectionGate,
	suiteCostChange,
	toInspectionEvalSuite,
} from "./inspectionEvalPolicy"
import { createEvalSpendRecord, readEvalLimitDollars } from "./inspectionEvalSpend"
import { FIXTURE_REPOSITORIES_PATH, GO_FIXTURE_NAMES, loadInspectionFixture } from "./inspectionFixtures"

test("a missed worker, a clean label, an incomplete read, an unknown charge or a different model blocks switching", () => {
	const passingScore = { found: 39, passed: 97, units: 97, complete: true, offRoute: 0, unsettled: 0, checks: true }
	expect(passesInspectionGate(passingScore)).toBe(true)
	expect(evaluatedInspectionModel(passingScore, passingScore)).toBe("anthropicStandard")
	for (const failingFields of [
		{ found: 38 },
		{ passed: 96 },
		{ complete: false },
		{ offRoute: 1 },
		{ unsettled: 1 },
		{ checks: false },
	]) {
		const failedScore = { ...passingScore, ...failingFields }
		expect(passesInspectionGate(failedScore)).toBe(false)
		expect(evaluatedInspectionModel(passingScore, failedScore)).toBe("anthropicPremium")
		expect(evaluatedInspectionModel(failedScore, passingScore)).toBe("anthropicPremium")
	}
})

type FixtureScore = {
	fixtureName: string
	passedUnitCount: number
	unitCount: number
	passEnding: string
	unknownReceipts: number
	modelIds: string[]
	otherModelCallCount: number
	foundSymbols?: string[]
	found?: number
	receiptDollars: number
	setupDollars: number
	digest?: string
	previousDigest?: string
	targetDigest?: string
	changedPathRead?: boolean
}

async function verifyTarget(fixtureScore: FixtureScore, modelName: string, readMode: string): Promise<void> {
	const usesOpus = modelName === "standard" || fixtureScore.fixtureName === "security-portal"
	expect(fixtureScore.modelIds).toEqual([usesOpus ? "claude-opus-5-5" : "claude-fable-5-2"])
	if (readMode !== "incremental") {
		return
	}

	// Reject a carried target without distinct earlier evidence.
	const targetDigest =
		fixtureScore.fixtureName === "tech-stack" ? await verifyTechStackTarget(fixtureScore) : fixtureScore.targetDigest
	expect(fixtureScore.previousDigest).toHaveLength(64)
	expect(targetDigest).toHaveLength(64)
	expect(fixtureScore.previousDigest).not.toBe(targetDigest)
	// Check changed source coverage separately from package evidence.
	if (fixtureScore.fixtureName !== "tech-stack") {
		expect(fixtureScore.changedPathRead).toBe(true)
	}
}

async function verifyTechStackTarget(fixtureScore: FixtureScore): Promise<string> {
	// Authenticate the frozen files and labels before reconstructing a missing target.
	const currentFixture = await Bun.file(new URL("./tech-stack.json", import.meta.url)).json()
	// Reconstruct the paid revision, before the component call site was added.
	const { "src/views/Preview.vue": preview, ...files } = currentFixture.files
	expect(preview).toContain("page(title)")
	const fixture = { ...currentFixture, files }
	const digest = new Bun.CryptoHasher("sha256").update(`${JSON.stringify(fixture, null, 2)}\n`).digest("hex")
	expect(fixtureScore.digest).toBe(digest)

	// Require the same predecessor as the paid run.
	const pairedRead = await fixtureReadPlan("tech-stack", new Map(Object.entries<string>(fixture.files)), "upgrades")
	expect(fixtureScore.previousDigest).toBe(pairedRead.previous.map.digest)
	if (fixtureScore.targetDigest !== undefined) {
		expect(fixtureScore.targetDigest).toBe(pairedRead.target)
	}
	return pairedRead.target
}

async function comparisonScore(
	modelName: string,
	readMode: string,
): Promise<Parameters<typeof passesInspectionGate>[0]> {
	// Check the experiment independently of the mutable public badge.
	const resultName = `inspection-findings-anthropic-${modelName}-${readMode}`
	const evalReport = await Bun.file(join(import.meta.dir, "../results/scoped-reads", `${resultName}.json`)).json()
	// Set aside the Go fixtures and suites that a full read adds, because the release gate never counts them.
	const allFixtureScores: FixtureScore[] = evalReport.fixtureReports
	const fixtureScores = allFixtureScores.filter(
		(fixtureScore) => !isGoSuite(toInspectionEvalSuite(fixtureScore.fixtureName)),
	)
	const gateSuites = evalReport.suites.filter((suiteScore: { kind: string }) => !isGoSuite(suiteScore.kind))
	expect(fixtureScores).toHaveLength(8)
	expect(evalReport.inspectionRead.findingPromptVersion).toBe(19)
	// Require the served model and an actual predecessor for every paired target.
	for (const fixtureScore of fixtureScores) {
		await verifyTarget(fixtureScore, modelName, readMode)
	}
	// Reconcile the six distinct suites without counting controls twice or adding package issues.
	const scoresBySuite = Map.groupBy(fixtureScores, (fixtureScore) => toInspectionEvalSuite(fixtureScore.fixtureName))
	expect(scoresBySuite.size).toBe(6)
	for (const suiteScore of gateSuites) {
		const fixtures = scoresBySuite.get(suiteScore.kind) ?? []
		expect(fixtures.reduce((totalDollars, fixtureScore) => totalDollars + fixtureScore.receiptDollars, 0)).toBeCloseTo(
			suiteScore.costDollars,
			7,
		)
		expect(
			fixtures.reduce((passedLabelCount, fixtureScore) => passedLabelCount + fixtureScore.passedUnitCount, 0),
		).toBe(suiteScore.labels)
	}
	// Keep predecessor charges separate from the aggregate score.
	expect(fixtureScores.reduce((totalDollars, fixtureScore) => totalDollars + fixtureScore.setupDollars, 0)).toBeCloseTo(
		evalReport.inspectionRead.setupDollars,
		7,
	)
	// Reconcile the total cost over every fixture, the Go fixtures included.
	expect(
		allFixtureScores.reduce((totalDollars, fixtureScore) => totalDollars + fixtureScore.receiptDollars, 0),
	).toBeCloseTo(evalReport.costDollars, 7)
	const evalScore = {
		found: fixtureScores.reduce((foundCount, fixtureScore) => foundCount + (fixtureScore.foundSymbols?.length ?? 0), 0),
		passed: fixtureScores.reduce(
			(passedLabelCount, fixtureScore) => passedLabelCount + fixtureScore.passedUnitCount,
			0,
		),
		units: fixtureScores.reduce((labelCount, fixtureScore) => labelCount + fixtureScore.unitCount, 0),
		offRoute: fixtureScores.reduce(
			(offRouteCount, fixtureScore) => offRouteCount + fixtureScore.otherModelCallCount,
			0,
		),
		unsettled: fixtureScores.reduce((unsettledCount, fixtureScore) => unsettledCount + fixtureScore.unknownReceipts, 0),
		complete: fixtureScores.every((fixtureScore) => fixtureScore.passEnding === "finished"),
		checks: gateSuites.every((suiteScore: { passed: boolean }) => suiteScore.passed),
	}
	// Recompute the bar from the stored fixture evidence.
	expect(evalScore.units).toBe(97)
	expect(evalScore.found).toBe(evalReport.inspectionRead.foundCount)
	expect(evalScore.passed).toBe(evalReport.passedRunCount)
	expect(passesInspectionGate(evalScore)).toBe(evalReport.isBarMet)
	return evalScore
}

test("the four saved comparisons reconcile disjoint target and setup model attempts and retain every miss", async () => {
	const fullOpusScore = await comparisonScore("standard", "full")
	const incrementalOpusScore = await comparisonScore("standard", "incremental")
	expect(evaluatedInspectionModel(fullOpusScore, incrementalOpusScore)).toBe("anthropicPremium")
	// validate Fable's own model attempts under the full and incremental reads as well
	await comparisonScore("premium", "full")
	await comparisonScore("premium", "incremental")
})

test("a Go suite fails on one missed issue and never counts toward the release gate", () => {
	const fixtureResult = {
		// a score with nothing wrong
		missedSymbols: [],
		flaggedCleanSymbols: [],
		unlabelledFindings: [],
		secretMarkerLeakCount: 0,
		// a read that finished on the expected models
		passEnding: "finished",
		unfinishedSubjects: [],
		unknownReceipts: 0,
		otherModelCallCount: 0,
	}
	expect(passesFixtureChecks(fixtureResult, 2)).toBe(true)

	// each shortfall fails the suite on its own
	for (const shortfall of [
		{ missedSymbols: ["gateway/search/search.go FindByReference"] },
		{ flaggedCleanSymbols: ["gateway/shipments/hold.go HoldShipment"] },
		{ unlabelledFindings: [1, 2, 3] },
		{ passEnding: "partial" },
		{ unfinishedSubjects: ["injection"] },
		{ unknownReceipts: 1 },
	]) {
		expect(passesFixtureChecks({ ...fixtureResult, ...shortfall }, 2)).toBe(false)
	}

	// the release gate's suites name no Go fixture
	const goSuiteNames = [...GO_FIXTURE_NAMES, "tech-stack-go"].map(toInspectionEvalSuite)
	expect(goSuiteNames).toEqual(["go-performance", "go-quality", "go-security", "go-upgrades"])
	expect(goSuiteNames.every(isGoSuite)).toBe(true)
	expect(
		["orders-api", "quality-store", "security-portal", "tech-stack"].map(toInspectionEvalSuite).some(isGoSuite),
	).toBe(false)
})

test("suite cost warnings distinguish an exact 20 percent increase, zero and an unknown price", () => {
	expect(suiteCostChange(1.2, 1).warning).toBe(false)
	expect(suiteCostChange(1.2000001, 1).warning).toBe(true)
	expect(suiteCostChange(0, 0).warning).toBe(false)
	expect(suiteCostChange(0.01, 0).warning).toBe(true)
	expect(suiteCostChange(9)).toEqual({ warning: false, percentage: null })
})

test("the spend record reserves before dispatch, settles once and retains unknown costs against the limit", () => {
	const evalSpendRecord = createEvalSpendRecord(":memory:")
	try {
		const pendingAttempt = { id: "entry", status: "pending" as const, costDollars: null }
		evalSpendRecord.record(pendingAttempt, 19000)
		expect(() => evalSpendRecord.record({ ...pendingAttempt, id: "other" }, 1000)).toThrow()
		evalSpendRecord.record({ ...pendingAttempt, status: "failed" })
		expect(evalSpendRecord.totalMicrodollars()).toBe(190000000)
		// check that a repeated model attempt settles once
		const settledAttempt = { ...pendingAttempt, status: "succeeded" as const, costDollars: 0.1234567 }
		evalSpendRecord.record(settledAttempt)
		evalSpendRecord.record(settledAttempt)
		expect(evalSpendRecord.totalMicrodollars()).toBe(123457)
	} finally {
		evalSpendRecord.close()
	}
})

test("a lower spend limit refuses the charge that would reach it, and a bad limit fails the start", () => {
	// hold $59 of a $60 limit and then ask for one dollar more
	const evalSpendRecord = createEvalSpendRecord(":memory:", readEvalLimitDollars("60"))
	try {
		const pendingAttempt = { id: "first", status: "pending" as const, costDollars: null }
		evalSpendRecord.record(pendingAttempt, 5900)

		// refuse the charge that reaches the limit and accept one cent less
		expect(() => evalSpendRecord.record({ ...pendingAttempt, id: "second" }, 100)).toThrow("spend limit reached")
		evalSpendRecord.record({ ...pendingAttempt, id: "third" }, 99)
		expect(evalSpendRecord.totalMicrodollars()).toBe(59_990_000)
	} finally {
		evalSpendRecord.close()
	}

	// read no value as the default and refuse every other value that is not a lower limit
	expect(readEvalLimitDollars(undefined)).toBe(200)
	for (const badLimit of ["", " ", "sixty", "0", "-5", "250"]) {
		expect(() => readEvalLimitDollars(badLimit)).toThrow("INSPECTION_EVAL_LIMIT_DOLLARS")
	}
})

test("a small read without notes includes the worker registration and the real source of a queued URL", async () => {
	for (const fixtureName of ["security-portal", "worker-deploys"]) {
		const inspectionFixture = await loadInspectionFixture(join(FIXTURE_REPOSITORIES_PATH, fixtureName))
		const { snapshotFiles } = inspectionFixture
		const inspectionKind = inspectionFixture.labels.inspectionKind ?? "performance"
		const { previous, changedPath } = await fixtureReadPlan(fixtureName, snapshotFiles, inspectionKind)

		// plan the same change for the ordinary finder, which has to read what its judges see
		const sourceRead = await readSnapshotSource({ snapshotFiles, inspectionKind })
		const readDecision = decideInspectionRead({
			...previous,
			previous,
			current: sourceRead.map,
			first: false,
			isAncestor: true,
			now: new Date("2026-12-16T00:00:00Z"),
		})
		await expandIncrementalReadPaths({
			decision: readDecision,
			previous: previous.map,
			sourceRead,
			snapshotFiles,
			inspectionKind,
		})
		// Require the subject to receive every eligible file in the corrected incremental selection.
		const selectedFiles = new Map(
			readDecision.paths.map((filePath) => [
				filePath,
				readDecision.excerpts?.get(filePath) ?? snapshotFiles.get(filePath) ?? "",
			]),
		)
		const inspectionSubject = fixtureName === "security-portal" ? "inputHandling" : "capacityAndDeploys"
		const scopePaths = toInspectionScopePaths({
			snapshotFiles: selectedFiles,
			repositoryMap: readTestMap(selectedFiles),
			inspectionSubject,
		})
		expect(new Set(scopePaths)).toEqual(new Set(readDecision.paths))
		const neighbors = readDecision.paths.filter((filePath) => filePath !== changedPath)
		// Keep the exact caller or registration inside the unchanged exploration allowance.
		const neighborBytes = neighbors.reduce(
			(byteCount, filePath) =>
				byteCount + Buffer.byteLength(readDecision.excerpts?.get(filePath) ?? snapshotFiles.get(filePath) ?? ""),
			0,
		)
		expect(neighborBytes).toBeLessThanOrEqual(Math.floor(readDecision.totalBytes / 10))
		// Check the cross-language queue path.
		if (fixtureName === "security-portal") {
			expect(neighbors).toContain("worker/main.py")
			expect(neighbors).toContain("links/linkRoutes.ts")
		} else {
			// Check the actual full and clipped candidates, including the shared slots beside the archive worker.
			expect(neighbors).toContain("src/jobs.js")
			const workerExcerpt = readDecision.excerpts?.get("src/jobs.js")
			expect(workerExcerpt?.split("\n")[5]).toContain('new Worker("archive"')
			expect(workerExcerpt?.split("\n")[1]).toContain("startJobs")
			for (const candidateFiles of [snapshotFiles, selectedFiles]) {
				const grouped = await collectInspectionFindingCandidates({
					findingPass: toFindingPass("performance"),
					snapshotFiles: candidateFiles,
					sourceRead,
				})
				const registrations = grouped
					.get("capacityAndDeploys")
					?.filter((candidate) => candidate.path === "src/jobs.js" && candidate.checkName === "workerQueue")
				expect(registrations?.map((candidate) => candidate.line)).toEqual([3, 6])
				expect(registrations?.[0]).toMatchObject({
					checkObservation:
						"One Worker dispatches to tasks.exportAll (hours 8) or tasks.checkout with shared concurrency 1.",
				})
			}
		}
	}
})

test("each source comparison uses a changed tree and the production incremental decision", async () => {
	for (const fixtureName of [
		"inventory-service",
		"shop-monorepo",
		"orders-api",
		"model-calls",
		"worker-deploys",
		"quality-store",
		"security-portal",
	]) {
		const inspectionFixture = await loadInspectionFixture(join(FIXTURE_REPOSITORIES_PATH, fixtureName))
		const fixturePlan = await fixtureReadPlan(
			fixtureName,
			inspectionFixture.snapshotFiles,
			inspectionFixture.labels.inspectionKind ?? "performance",
			"anthropicStandard",
		)
		expect(fixturePlan.target).not.toBe(fixturePlan.previous.map.digest)
		expect(fixturePlan.decision.mode).toBe("incremental")
		expect(fixturePlan.decision.paths).toContain(fixturePlan.changedPath)
		expect(fixturePlan.decision.paths.length).toBeLessThan(inspectionFixture.snapshotFiles.size)
	}
})

test("Agent readiness confirms an unchanged script target outside the incremental Quality selection", async () => {
	// Reproduce the saved Quality run without calling either model.
	const fixture = await loadInspectionFixture(join(FIXTURE_REPOSITORIES_PATH, "quality-store"))
	const { decision } = await fixtureReadPlan("quality-store", fixture.snapshotFiles, "quality")
	const selectedFiles = new Map(decision.paths.map((filePath) => [filePath, fixture.snapshotFiles.get(filePath) ?? ""]))
	expect(selectedFiles.has("shop.ts")).toBe(false)
	expect(fixture.snapshotFiles.has("shop.ts")).toBe(true)
	// Assert existence using the pinned tree without sending the implementation.
	const layoutText = toAgentReadinessLayout(readTestMap(selectedFiles), selectedFiles, fixture.snapshotFiles)
	expect(layoutText).toContain('"confirmedEntryOutsideRead":"shop.ts"')
	expect(layoutText).not.toContain(fixture.snapshotFiles.get("shop.ts") ?? "")
})

test("suite cost warnings require both reports to contain exactly the same fixtures and models", () => {
	const firstReport = { fixtureName: "first", modelIds: ["one"] }
	const secondReport = { fixtureName: "second", modelIds: ["two"] }
	const baseline = [firstReport, secondReport]
	// Reject incomplete or duplicated results before accepting a reordered suite.
	expect(hasComparableSuiteCosts([firstReport], baseline)).toBe(false)
	expect(hasComparableSuiteCosts([firstReport, firstReport], baseline)).toBe(false)
	expect(hasComparableSuiteCosts([firstReport, { ...secondReport, modelIds: ["one"] }], baseline)).toBe(false)
	expect(hasComparableSuiteCosts([secondReport, firstReport], baseline)).toBe(true)
})
