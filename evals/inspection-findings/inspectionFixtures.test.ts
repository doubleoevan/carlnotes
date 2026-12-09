// the Inspection Findings fixtures: each loads with no request and matches its manifest, its 20 labels name real symbols
// by their fingerprints, a changed tree is refused, and a pass's findings are scored against the labels
import { afterEach, expect, spyOn, test } from "bun:test"
import { cpSync, mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { type InspectionFixEffort, MODULE_SYMBOL_NAME } from "@carlnotes/contracts/inspections"
import {
	holdsSymbolName,
	toInspectionFindingFingerprint,
} from "@carlnotes/pipeline/inspections/inspectionFindingFingerprint"
import type { VerifiedInspectionFinding } from "@carlnotes/pipeline/inspections/verifyInspectionFinding"
import {
	FIXTURE_REPOSITORIES_PATH,
	type InspectionFixtureLabels,
	loadInspectionFixture,
	SCORED_FIXTURE_NAMES,
	scoreInspectionFindings,
} from "./inspectionFixtures"

// a fetch that fails the test if the fixture load sends anything to GitHub, Exa, or anywhere else
let fetchSpy: ReturnType<typeof spyOn> | null = null
afterEach(() => {
	fetchSpy?.mockRestore()
	fetchSpy = null
})

// replace fetch with one that throws
function refuseRequests(): void {
	fetchSpy = spyOn(globalThis, "fetch").mockImplementation((() => {
		throw new Error("the fixture load sent a request")
	}) as unknown as typeof fetch)
}

test("each fixture loads with no request, and its labels name real symbols by their fingerprints", async () => {
	refuseRequests()
	let unitCount = 0
	for (const fixtureName of SCORED_FIXTURE_NAMES) {
		// the tree matches its manifest, and the snapshot holds every picked labelled file
		const { labels, snapshotFiles } = await loadInspectionFixture(join(FIXTURE_REPOSITORIES_PATH, fixtureName))
		for (const planted of labels.plantedFindings) {
			const fileText = snapshotFiles.get(planted.filePath) ?? ""
			expect(holdsSymbolName({ text: fileText, symbolName: planted.symbolName })).toBe(true)
			expect(toInspectionFindingFingerprint({ inspectionKind: "performance", ...planted })).toBe(planted.fingerprint)
		}

		// a clean symbol in a picked module is in the snapshot, and one in a module left out is not
		for (const clean of labels.cleanSymbols) {
			const fileText = snapshotFiles.get(clean.filePath)
			const isPicked = labels.modulePaths?.some((modulePath) => clean.filePath.startsWith(`${modulePath}/`)) ?? true
			expect(fileText === undefined).toBe(!isPicked)

			// a named clean symbol is in its file
			if (fileText !== undefined && clean.symbolName !== MODULE_SYMBOL_NAME) {
				expect(holdsSymbolName({ text: fileText, symbolName: clean.symbolName })).toBe(true)
			}
		}
		unitCount += labels.plantedFindings.length + labels.cleanSymbols.length
	}

	// 10 planted issues and 10 clean symbols
	expect(unitCount).toBe(20)
	expect(fetchSpy).not.toHaveBeenCalled()
})

test("a fixture whose tree changed after its manifest was written is refused", async () => {
	// a copy of a fixture with one file edited
	const folderPath = join(mkdtempSync(join(tmpdir(), "inspection-fixture-")), "orders-api")
	cpSync(join(FIXTURE_REPOSITORIES_PATH, "orders-api"), folderPath, { recursive: true })
	writeFileSync(join(folderPath, "tree", "src", "events.ts"), "export const changed = true\n")

	// the load rejects before the pass could read it
	refuseRequests()
	expect(loadInspectionFixture(folderPath)).rejects.toThrow("hashes to")
})

// a fixture's labels: one planted issue in a picked module, a clean symbol beside it, and a clean module-level read
const LABELS: InspectionFixtureLabels = {
	modulePaths: ["packages/cart"],
	plantedFindings: [
		{
			filePath: "packages/cart/src/cartLines.ts",
			symbolName: "loadCartLines",
			findingType: "nPlusOneQuery",
			fixEffort: "small",
			fingerprint: "planted",
		},
	],
	cleanSymbols: [
		{ filePath: "packages/cart/src/cartLines.ts", symbolName: "loadWishlistLines" },
		{ filePath: "packages/cart/src/startupKeys.ts", symbolName: MODULE_SYMBOL_NAME },
	],
}

// a verified finding in a file under a symbol, with a fingerprint of its own unless given one, and a small fix unless
// given another fix effort
function toFinding(
	filePath: string,
	symbolName: string,
	fingerprint = `${filePath}:${symbolName}`,
	fixEffort: InspectionFixEffort = "small",
): VerifiedInspectionFinding {
	return {
		filePath,
		symbolName,
		fingerprint,
		findingType: "nPlusOneQuery",
		fixEffort,
		mechanism: "a query",
	} as VerifiedInspectionFinding
}

test("a planted issue is found by its fingerprint, and a clean or left-out flag fails the score", () => {
	// the planted issue found, nothing else reported: every unit passes
	const cleanRun = scoreInspectionFindings(LABELS, [
		toFinding("packages/cart/src/cartLines.ts", "loadCartLines", "planted"),
	])
	expect(cleanRun).toMatchObject({
		passedUnitCount: 3,
		unitCount: 3,
		missedSymbols: [],
		flaggedCleanSymbols: [],
		fixEffortMisses: [],
	})

	// the planted symbol under another fingerprint is missed and unlabelled, a clean method and the module file are
	// flagged, and a finding outside the picked module is left out
	const flaggedRun = scoreInspectionFindings(LABELS, [
		toFinding("packages/cart/src/cartLines.ts", "loadCartLines"),
		toFinding("packages/cart/src/cartLines.ts", "CartStore.loadWishlistLines"),
		toFinding("packages/cart/src/startupKeys.ts", "WEBHOOK_KEY"),
		toFinding("packages/admin/src/reports.ts", "listOrderAuthors"),
	])
	expect(flaggedRun.missedSymbols).toEqual(["packages/cart/src/cartLines.ts loadCartLines"])
	expect(flaggedRun.flaggedCleanSymbols).toHaveLength(2)
	expect(flaggedRun.leftOutFindings.map(({ filePath }) => filePath)).toEqual(["packages/admin/src/reports.ts"])
	expect(flaggedRun.unlabelledFindings.map(({ symbolName }) => symbolName)).toEqual(["loadCartLines"])
	expect(flaggedRun.passedUnitCount).toBe(0)
})

test("a found issue whose fix effort differs from its label's is listed with both, and its unit still passes", () => {
	const fixEffortRun = scoreInspectionFindings(LABELS, [
		toFinding("packages/cart/src/cartLines.ts", "loadCartLines", "planted", "medium"),
	])
	expect(fixEffortRun.fixEffortMisses).toEqual([
		"packages/cart/src/cartLines.ts loadCartLines nPlusOneQuery: labelled small, reported medium",
	])
	expect(fixEffortRun.passedUnitCount).toBe(3)
})

test("the locked Quality repository covers all seven subjects and excludes the unselected module", async () => {
	const fixture = await loadInspectionFixture(join(FIXTURE_REPOSITORIES_PATH, "quality-store"))
	const { labels, snapshotFiles } = fixture
	expect(labels.cleanSymbols).toHaveLength(10)
	expect(labels.plantedFindings).toHaveLength(10)
	expect(snapshotFiles.has("excluded/old.ts")).toBe(false)
	expect(snapshotFiles.has("AGENTS.md")).toBe(true)
	for (const label of labels.plantedFindings) {
		expect(snapshotFiles.has(label.filePath)).toBe(true)
		const filePath =
			label.findingType === "moduleNamingAndComments" ? (label.filePath.split("/")[0] ?? ".") : label.filePath
		expect(label.fingerprint).toBe(toInspectionFindingFingerprint({ ...label, inspectionKind: "quality", filePath }))
	}
})
