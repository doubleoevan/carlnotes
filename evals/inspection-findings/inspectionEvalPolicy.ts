// Evaluate the same pinned targets with independent model receipts and a real predecessor for incremental reads.
import type { InspectionKind, InspectionModel } from "@carlnotes/contracts/enums"
import { toInspectionModelAliases } from "@carlnotes/models/inspectionModelAliases"
import { decideInspectionRead } from "@carlnotes/pipeline/inspections/inspectionReadDecision"
import { expandIncrementalReadPaths } from "@carlnotes/pipeline/inspections/inspectionReadEvidence"
import { buildInspectionMap, unchangedInspectionFiles } from "@carlnotes/pipeline/inspections/inspectionRepositoryMap"
import { INSPECTION_SCOPE_VERSION } from "@carlnotes/pipeline/inspections/inspectionScopes"

// Apply edits to the locked target without reading its labels. These are older implementations.
const predecessorEdits: Record<string, [string, string, string]> = {
	"orders-api": [
		"src/templates/order.html",
		"Thanks for your order. Your total is",
		"Your order is confirmed. Amount paid:",
	],
	"inventory-service": [
		"app/suppliers.py",
		"response = requests.get(supplier.rating_url, timeout=10)",
		"async with httpx.AsyncClient(timeout=10) as client:\n        response = await client.get(supplier.rating_url)",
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
}

/** Reject an escalated, empty or incompatible comparison before either tree costs money. */
export async function fixtureReadPlan(
	fixtureName: string,
	snapshotFiles: Map<string, string>,
	inspectionKind: InspectionKind,
	inspectionModel?: InspectionModel,
): Promise<{
	predecessor: Map<string, string>
	previous: NonNullable<Parameters<typeof decideInspectionRead>[0]["previous"]>
	decision: ReturnType<typeof decideInspectionRead>
	unchangedFiles: Set<string>
	target: string
	changedPath: string
}> {
	const predecessorEdit = predecessorEdits[fixtureName]
	if (!predecessorEdit) {
		throw new Error("Unknown paired fixture")
	}
	// Check the pinned target before constructing its predecessor.
	const [changedPath, targetText, priorText] = predecessorEdit
	const fileText = snapshotFiles.get(changedPath)
	if (!fileText?.includes(targetText)) {
		throw new Error(`Pinned fixture no longer matches ${fixtureName}`)
	}
	// Build the two actual trees and keep predecessor work outside the target score.
	const predecessorFiles = new Map(snapshotFiles)
	predecessorFiles.set(changedPath, fileText.replace(targetText, priorText))
	const targetMap = buildInspectionMap(snapshotFiles)
	const predecessorMap = buildInspectionMap(predecessorFiles)
	const readIdentity = {
		selection: fixtureName,
		alias: toInspectionModelAliases(inspectionKind, inspectionModel).fullRead,
		rules: `scope-${INSPECTION_SCOPE_VERSION}`,
	}
	const previousEvidence = { ...readIdentity, map: predecessorMap, lastFullAt: "2026-12-10T00:00:00Z" }
	const readDecision = decideInspectionRead({
		...readIdentity,
		previous: previousEvidence,
		current: targetMap,
		first: false,
		isAncestor: true,
		now: new Date("2026-12-16T00:00:00Z"),
	})
	await expandIncrementalReadPaths({
		decision: readDecision,
		previous: predecessorMap,
		map: targetMap,
		snapshotFiles: snapshotFiles,
		inspectionKind: inspectionKind,
	})
	// Require the fixture edit to exercise a real incremental read.
	if (
		readDecision.mode !== "incremental" ||
		!readDecision.paths.includes(changedPath) ||
		readDecision.paths.length >= snapshotFiles.size
	) {
		throw new Error(`Invalid incremental decision for ${fixtureName} ${readDecision.reasons.join(",")}`)
	}
	return {
		predecessor: predecessorFiles,
		previous: previousEvidence,
		decision: readDecision,
		unchangedFiles: unchangedInspectionFiles(predecessorMap, targetMap),
		target: targetMap.digest,
		changedPath: changedPath,
	}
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
		// Require settled receipts and complete coverage on the intended model.
		evalScore.complete &&
		evalScore.offRoute === 0 &&
		evalScore.unsettled === 0 &&
		evalScore.checks
	)
}

/** Decide all three eligible defaults together, only after both supported modes clear the same bar. */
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
	// Compare at receipt precision. A missing price is distinct from a genuine free run.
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

export function toInspectionEvalSuite(fixtureName: string): string {
	switch (fixtureName) {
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
		default:
			return "performance"
	}
}
