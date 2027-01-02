// evaluate the same pinned fixtures with independent model attempts and a real predecessor for incremental reads
import type { InspectionKind, InspectionModel } from "@carlnotes/contracts/enums"
import { decideInspectionRead } from "@carlnotes/pipeline/inspections/inspectionReadDecision"
import {
	compareInspectionMaps,
	type InspectionFileChanges,
} from "@carlnotes/pipeline/inspections/inspectionRepositoryMap"
import { INSPECTION_SCOPE_VERSION } from "@carlnotes/pipeline/inspections/inspectionScopes"
import { readSnapshotSource } from "@carlnotes/pipeline/inspections/readAvailableSource"
import { canShareInspectionReads } from "@carlnotes/server/inspectionSettings"
import type { FixtureReport } from "./evaluateInspectionFixture"
import { PERFORMANCE_CONTROL_FIXTURE_NAMES } from "./inspectionFixtures"

// one edit of a fixture: the path of the changed file, its text in the fixture, and the text before the change
export type PredecessorEdit = [changedPath: string, fixtureText: string, priorText: string]

// Apply edits to the locked target without reading its labels. These are older implementations.
const predecessorEdits: Record<string, PredecessorEdit> = {
	"harbor-orders": [
		"Sources/Harbor/MatchingOrders.swift",
		"let bytes = try Data(contentsOf: archive)",
		"guard let bytes = URLCache.shared.cachedResponse(for: URLRequest(url: archive))?.data else { return [] }",
	],
	"orders-api": [
		"src/templates/order.html",
		"Thanks for your order. Your total is",
		"Your order is confirmed. Amount paid:",
	],
	"inventory-service": [
		"app/__init__.py",
		'"""The inventory service."""',
		'"""The inventory service."""\nfrom .db import SessionFactory as open_session\n__all__ = ["open_session"]',
	],
	"order-fulfillment": [
		"api/src/main/java/com/example/fulfillment/adapter/out/persistence/PackingOrderRepository.java",
		"select o from Order o where o.id in :orderIds",
		"select distinct o from Order o join fetch o.lines where o.id in :orderIds",
	],
	"shop-monorepo": ["packages/catalog/src/routes.ts", "order by name'", "order by name limit 100'"],
	"model-calls": ["src/batch.js", "Promise.all(rows.map", "Promise.all(rows.slice(0, 4).map"],
	"worker-deploys": [
		"src/monitor.js",
		'["interactive","checkout","bulk","render"]',
		'["interactive","checkout","archive","bulk","render"]',
	],
	"quality-store": ["package.json", '"left-pad": "1.3.0"', ""],
	"security-portal": [
		"worker/fetch_preview.py",
		"response = requests.get(url, timeout=5)",
		'if url != "https://status.example.com/": raise ValueError("unsupported")\n    response = requests.get(url, timeout=5, allow_redirects=False)',
	],
	"tech-stack": ["src/page-kit.ts", "return page(input)", "return page(input.trim())"],
	"parcel-tracker": [
		"store/src/rates/bands.rs",
		"order by price_cents, carrier limit 1",
		"order by price_cents limit 1",
	],
	"event-tickets": ["composables/useSchedule.ts", "/api/opening-time", "/api/doors-open"],
	"library-loans": ["src/routes/+page.ts", "/api/loans?limit=60", "/api/loans?limit=40"],
	"recipe-marketplace": [
		"app/Evaluation/ReviewDigest.php",
		"foreach (Review::all() as $review) {",
		"foreach (Review::latest()->limit(500)->get() as $review) {",
	],
	"clinic-scheduling": [
		"src/ClinicScheduling.Domain/Billing/PaidInvoices.cs",
		".OrderBy(invoice => invoice.Id)\n            .ToListAsync(",
		".OrderBy(invoice => invoice.Id)\n            .Take(PageRows)\n            .ToListAsync(",
	],
	"bike-rental": [
		"app/models/concerns/rateable.rb",
		"Rating.where(rateable_type: name).each {",
		"Rating.where(rateable_type: name).order(id: :desc).limit(500).each {",
	],
}

/**
 * Rejects an escalated, empty or incompatible comparison before the fixture or its predecessor costs money.
 * A suite can pass its own edit in place of the fixture's edit.
 */
export async function fixtureReadPlan(
	fixtureName: string,
	snapshotFiles: Map<string, string>,
	inspectionKind: InspectionKind,
	predecessorEdit = predecessorEdits[fixtureName],
): Promise<{
	predecessor: Map<string, string>
	previous: NonNullable<Parameters<typeof decideInspectionRead>[0]["previous"]>
	decision: ReturnType<typeof decideInspectionRead>
	fileChanges: InspectionFileChanges
	target: string
	changedPath: string
}> {
	if (!predecessorEdit) {
		throw new Error("Unknown paired fixture")
	}
	// Check the pinned target before constructing its predecessor.
	const [changedPath, fixtureText, priorText] = predecessorEdit
	const fileText = snapshotFiles.get(changedPath)
	if (!fileText?.includes(fixtureText)) {
		throw new Error(`Pinned fixture no longer matches ${fixtureName}`)
	}
	// Build the two actual trees and keep predecessor work outside the target score.
	const predecessorFiles = new Map(snapshotFiles)
	predecessorFiles.set(changedPath, fileText.replace(fixtureText, priorText))
	const { map: targetMap } = await readSnapshotSource({ snapshotFiles, inspectionKind })
	const { map: predecessorMap } = await readSnapshotSource({ snapshotFiles: predecessorFiles, inspectionKind })
	const readIdentity = {
		selection: fixtureName,
		rules: `scope-${INSPECTION_SCOPE_VERSION}`,
	}
	const previousEvidence = { ...readIdentity, map: predecessorMap, lastFullAt: "2026-12-10T00:00:00Z" }
	const readDecision = decideInspectionRead({
		...readIdentity,
		usesFileNotes: true,
		previous: previousEvidence,
		current: targetMap,
		first: false,
		isAncestor: true,
		now: new Date("2026-12-16T00:00:00Z"),
	})
	// Require the fixture edit to exercise a real incremental read.
	if (
		readDecision.mode !== "incremental" ||
		!readDecision.paths.includes(changedPath) ||
		(fixtureName === "harbor-orders" && !readDecision.paths.includes("Sources/Harbor/Orders.swift")) ||
		readDecision.paths.length >= snapshotFiles.size
	) {
		// Reject an incremental pair with no verifiable edit.
		throw new Error(`Invalid incremental decision for ${fixtureName} ${readDecision.reasons.join(",")}`)
	}
	return {
		predecessor: predecessorFiles,
		previous: previousEvidence,
		decision: readDecision,
		fileChanges: compareInspectionMaps(predecessorMap, targetMap),
		target: targetMap.digest,
		changedPath,
	}
}

/**
 * Returns whether an Inspection on a model starts from file notes. An incremental read also needs the file notes of
 * the model that read its baseline.
 */
export function canUseFileNotes(inspectionModel: InspectionModel, baselineInspectionModel = inspectionModel): boolean {
	return [inspectionModel, baselineInspectionModel].every((checkedInspectionModel) =>
		canShareInspectionReads(checkedInspectionModel, "platform"),
	)
}

type InspectionEvalScore = {
	found: number
	passed: number
	units: number
	complete: boolean
	offRoute: number
	unsettled: number
	checks: boolean
}
export function passesInspectionGate(evalScore: InspectionEvalScore): boolean {
	return (
		evalScore.found === 39 &&
		evalScore.passed === 97 &&
		evalScore.units === 97 &&
		// require a known cost for every model attempt and complete coverage on the intended model
		evalScore.complete &&
		evalScore.offRoute === 0 &&
		evalScore.unsettled === 0 &&
		evalScore.checks
	)
}

/**
 * Returns the standard model if the full and incremental scores pass the gate and the premium model otherwise.
 */
export function evaluatedInspectionModel(
	fullScore: InspectionEvalScore,
	incrementalScore: InspectionEvalScore,
): InspectionModel {
	return passesInspectionGate(fullScore) && passesInspectionGate(incrementalScore)
		? "anthropicStandard"
		: "anthropicPremium"
}

type SuiteFixtureIdentity = { fixtureName: string; modelIds: readonly string[] }

/**
 * Compares only complete, one-to-one sets of fixture names and model routes.
 */
export function hasComparableSuiteCosts(
	currentFixtures: readonly SuiteFixtureIdentity[],
	referenceFixtures?: readonly SuiteFixtureIdentity[],
): boolean {
	if (!referenceFixtures?.length || currentFixtures.length !== referenceFixtures.length) {
		return false
	}
	// Reject duplicate names in either run and require the same models for each fixture.
	const referenceModels = new Map(referenceFixtures.map((fixture) => [fixture.fixtureName, fixture.modelIds]))
	if (referenceModels.size !== referenceFixtures.length) {
		return false
	}
	return currentFixtures.every(
		(fixture) =>
			Bun.deepEquals(referenceModels.get(fixture.fixtureName), fixture.modelIds) &&
			referenceModels.delete(fixture.fixtureName),
	)
}

export function suiteCostChange(
	currentCostDollars: number,
	referenceCostDollars?: number,
): { warning: boolean; percentage: number | null } {
	// compare at the precision of a recorded cost. a missing cost is distinct from a genuine free run
	if (referenceCostDollars === undefined) {
		return { warning: false, percentage: null }
	}
	const hasExceededCostWarningThreshold =
		Math.round(currentCostDollars * 1e9) * 5 > Math.round(referenceCostDollars * 1e9) * 6
	return {
		warning: hasExceededCostWarningThreshold,
		percentage: referenceCostDollars === 0 ? null : 100 * (currentCostDollars / referenceCostDollars - 1),
	}
}

/**
 * Returns the suite that scores a fixture. A Go suite has its inspection kind after `go-`.
 */
export function toInspectionEvalSuite(fixtureName: string): string {
	switch (fixtureName) {
		case "freight-gateway/performance":
		case "freight-gateway/quality":
		case "freight-gateway/security":
			return fixtureName.replace("freight-gateway/", "go-")
		// each control fixture is a suite of its own
		case "model-calls":
		case "worker-deploys":
			return fixtureName
		case "quality-store":
			return "quality"
		// Keep the dedicated Security and package suites separate.
		case "security-portal":
			return "security"
		case "tech-stack":
			return "upgrades"
		// Score independent Python and Go fixtures outside the npm gate.
		case "tech-stack-python":
			return "python-upgrades"
		case "tech-stack-go":
			return "go-upgrades"
		default:
			return "performance"
	}
}

/**
 * Returns whether a suite reads a Go fixture.
 */
export function isGoSuite(suiteName: string): boolean {
	return suiteName.startsWith("go-")
}

// the report fields that a Go suite's bar checks
type FixtureCheckResult = {
	missedSymbols: unknown[]
	flaggedCleanSymbols: unknown[]
	unlabelledFindings: unknown[]
	secretMarkerLeakCount: number
	passEnding: string
	unfinishedSubjects: unknown[]
	unknownReceipts: number
	otherModelCallCount: number
}

/**
 * Returns whether a fixture's read finished on its own model, with a known cost for each call.
 */
export function isFixtureReadComplete({
	passEnding,
	unfinishedSubjects = [],
	unknownReceipts,
	otherModelCallCount,
}: Pick<FixtureCheckResult, "passEnding" | "unknownReceipts" | "otherModelCallCount"> & {
	unfinishedSubjects?: unknown[]
}): boolean {
	return passEnding === "finished" && !unfinishedSubjects.length && unknownReceipts === 0 && otherModelCallCount === 0
}

/**
 * Returns whether a Go fixture's report shows a finished read and meets the Go suite's bar.
 */
export function passesFixtureChecks(fixtureResult: FixtureCheckResult, maximumUnlabelledFindingCount: number): boolean {
	// fail the suite on a missed issue, a flagged clean symbol, too many unlabelled findings or a secret leak
	return (
		isFixtureReadComplete(fixtureResult) &&
		fixtureResult.missedSymbols.length === 0 &&
		fixtureResult.flaggedCleanSymbols.length === 0 &&
		fixtureResult.unlabelledFindings.length <= maximumUnlabelledFindingCount &&
		fixtureResult.secretMarkerLeakCount === 0
	)
}

// Apply the 9 of 10 and two-extra limits to each ten-issue suite. The release gate requires all 39 issues and 97 labels.
const MIN_FOUND_COUNT = 9
export const MAX_UNLABELLED_COUNT = 2

export function requiredControlFindingCount(name: string): number {
	return name === "model-calls" ? 6 : 3
}

// Apply the same per-kind limits to the CLI summary and the saved gate.
export function scoreInspectionKinds(countedFixtureReports: FixtureReport[]): {
	kind: Exclude<InspectionKind, "upgrades">
	found: number
	flagged: number
	extras: number
	secretLeaks: number
	passed: boolean
}[] {
	return (["performance", "quality", "security"] as const).map((inspectionKind) => {
		const reports = countedFixtureReports.filter(
			(report) => report.kind === inspectionKind && !PERFORMANCE_CONTROL_FIXTURE_NAMES.includes(report.fixtureName),
		)
		const foundCount = reports.flatMap((report) => report.foundSymbols).length
		const flaggedCount = reports.flatMap((report) => [...report.flaggedCleanSymbols, ...report.leftOutFindings]).length
		const extraCount = reports.flatMap((report) => report.unlabelledFindings).length
		const secretLeakCount = reports.reduce((leakCountSum, report) => leakCountSum + report.secretMarkerLeakCount, 0)

		// Require recall and clean controls in the same kind.
		return {
			kind: inspectionKind,
			found: foundCount,
			flagged: flaggedCount,
			extras: extraCount,
			secretLeaks: secretLeakCount,
			passed:
				foundCount >= MIN_FOUND_COUNT &&
				flaggedCount === 0 &&
				extraCount <= MAX_UNLABELLED_COUNT &&
				secretLeakCount === 0,
		}
	})
}
