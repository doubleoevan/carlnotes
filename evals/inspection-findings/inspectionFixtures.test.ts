// the Inspection Findings fixtures: each loads with no request and matches its manifest, its 20 labels name real symbols
// by their fingerprints, a changed tree is refused, and a pass's findings are scored against the labels. the Security
// fixture's one secret-shaped value is its planted fake key
import { afterEach, expect, spyOn, test } from "bun:test"
import { cpSync, mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { type InspectionFixEffort, MODULE_SYMBOL_NAME } from "@carlnotes/contracts/inspectionFindings"
import { FINDING_TYPE_SUBJECTS, INSPECTION_KINDS } from "@carlnotes/contracts/inspections"
import {
	ARCHITECTURE_TEXT,
	restoreInspectionFindingModel,
	toReadFileTurn,
	toToolTurn,
} from "@carlnotes/pipeline/inspections/findInspectionFindingsTestFixtures"
import {
	holdsSymbolName,
	toInspectionFindingFingerprint,
} from "@carlnotes/pipeline/inspections/inspectionFindingFingerprint"
import { stubInspectModel, toStubTextTurn } from "@carlnotes/pipeline/inspections/inspectionModelTestStub"
import { buildInspectionMap } from "@carlnotes/pipeline/inspections/inspectionRepositoryMap"
import { runPerformanceStaticChecks } from "@carlnotes/pipeline/inspections/inspectionStaticChecks"
import { toInspectionScopePaths } from "@carlnotes/pipeline/inspections/inspectionSubjectContinuation"
import { findSecretValues, redactSecretValues } from "@carlnotes/pipeline/inspections/secretValues"
import {
	type VerifiedInspectionFinding,
	verifyInspectionFinding,
} from "@carlnotes/pipeline/inspections/verifyInspectionFinding"
import { scoreCarlNotesFixture } from "./carlNotesFixture"
import {
	BASELINE_PERFORMANCE_FIXTURE_NAMES,
	FIXTURE_REPOSITORIES_PATH,
	type InspectionFixtureLabels,
	loadInspectionFixture,
	PERFORMANCE_CONTROL_FIXTURE_NAMES,
	runFixtureInspectionFindingPass,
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
	for (const fixtureName of BASELINE_PERFORMANCE_FIXTURE_NAMES) {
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

	// the excluded folder is out of the snapshot, the root guide is in it
	expect(snapshotFiles.has("excluded/old.ts")).toBe(false)
	expect(snapshotFiles.has("AGENTS.md")).toBe(true)

	// each planted file is picked, and a naming label's fingerprint uses its module path
	for (const label of labels.plantedFindings) {
		expect(snapshotFiles.has(label.filePath)).toBe(true)
		const filePath =
			label.findingType === "moduleNamingAndComments" ? (label.filePath.split("/")[0] ?? ".") : label.filePath
		expect(label.fingerprint).toBe(toInspectionFindingFingerprint({ ...label, inspectionKind: "quality", filePath }))
	}
})

// the Security fixture's folder
const SECURITY_FIXTURE_PATH = join(FIXTURE_REPOSITORIES_PATH, "security-portal")

test("the locked Security repository plants weaknesses in all six subjects beside ten look-alikes, and leaves legacy out", async () => {
	refuseRequests()
	const { labels, snapshotFiles, treeEntries } = await loadInspectionFixture(SECURITY_FIXTURE_PATH)
	expect(labels.inspectionKind).toBe("security")
	expect(labels.plantedFindings).toHaveLength(10)
	expect(labels.cleanSymbols).toHaveLength(10)

	// the legacy workspace is in the tree and out of the snapshot
	expect(treeEntries.some(({ path }) => path === "legacy/reports.ts")).toBe(true)
	expect([...snapshotFiles.keys()].filter((snapshotPath) => snapshotPath.startsWith("legacy/"))).toEqual([])

	// each label names a real symbol in a picked file, and each planted one has its Security fingerprint
	for (const fixtureLabel of [...labels.plantedFindings, ...labels.cleanSymbols]) {
		expect(
			holdsSymbolName({ text: snapshotFiles.get(fixtureLabel.filePath) ?? "", symbolName: fixtureLabel.symbolName }),
		).toBe(true)
	}
	for (const plantedFinding of labels.plantedFindings) {
		expect(plantedFinding.fingerprint).toBe(
			toInspectionFindingFingerprint({ ...plantedFinding, inspectionKind: "security" }),
		)
	}

	// the planted weaknesses cover every Security subject
	const plantedSubjects = new Set(labels.plantedFindings.map(({ findingType }) => FINDING_TYPE_SUBJECTS[findingType]))
	expect([...plantedSubjects].sort()).toEqual([...INSPECTION_KINDS.security.subjects].sort())
	expect(fetchSpy).not.toHaveBeenCalled()
})

test("the Security repository's one secret-shaped value is the planted fake key, and redaction removes its marker", async () => {
	const { labels, treeEntries } = await loadInspectionFixture(SECURITY_FIXTURE_PATH)
	const secretMarker = labels.secretMarker ?? ""
	const secretLabel = labels.plantedFindings.find(({ findingType }) => findingType === "hardcodedSecret")
	expect(secretMarker.length).toBeGreaterThanOrEqual(12)

	// every file of the tree, dot files included, with the values the secret text pass finds in it
	const treeFiles = await Promise.all(
		treeEntries.map(async ({ path }) => {
			const fileText = await Bun.file(join(SECURITY_FIXTURE_PATH, "tree", path)).text()
			return { path, fileText, secretValues: findSecretValues(fileText) }
		}),
	)

	// the planted file alone holds a secret-shaped value or the marker, and it holds one key with the marker
	const secretFiles = treeFiles.filter(
		({ fileText, secretValues }) => secretValues.length > 0 || fileText.includes(secretMarker),
	)
	expect(secretFiles.map(({ path }) => path)).toEqual([secretLabel?.filePath ?? ""])
	const [secretFile] = secretFiles
	expect(secretFile?.secretValues).toHaveLength(1)
	expect(secretFile?.secretValues[0]).toContain(secretMarker)

	// the redacted file keeps no part of the marker's text
	expect(redactSecretValues(secretFile?.fileText ?? "")).not.toContain(secretMarker)
})

test("each Performance control label verifies at its exact operation and a miss, duplicate or guarded flag fails", async () => {
	refuseRequests()
	for (const name of PERFORMANCE_CONTROL_FIXTURE_NAMES) {
		// The tests use only the existing fixture reader and verifier.
		const { labels, snapshotFiles } = await loadInspectionFixture(join(FIXTURE_REPOSITORIES_PATH, name))
		expect(snapshotFiles.has("excluded/demo.js")).toBe(false)
		expect(snapshotFiles.has("excluded/preview.js")).toBe(false)
		expect(labels.plantedFindings).toHaveLength(name === "model-calls" ? 6 : 3)
		const reports = labels.plantedFindings.map((label) => {
			const result = verifyInspectionFinding({
				inspectionKind: "performance",
				snapshotFiles,
				report: {
					...label,
					startLine: 1,
					endLine: label.focusLine,
					controlCheckExplanation: "Checked call sites and options",
					mechanism: "Verified operation",
					fix: "Enforce a bound",
					impact: "medium",
					severity: "medium",
					isOnHotPath: false,
				},
			})
			// require a verified finding
			if (result.status !== "verified") {
				throw new Error(result.reason)
			}
			// check the verification result
			expect(result.inspectionFinding.fingerprint).toBe(label.fingerprint)
			expect(result.inspectionFinding.subject).toBe(FINDING_TYPE_SUBJECTS[label.findingType])
			return result.inspectionFinding
		})
		// score the complete report set
		const score = scoreInspectionFindings(labels, reports)
		expect(score.missedSymbols).toEqual([])
		expect(score.fixEffortMisses).toEqual([])
		expect(score.passedUnitCount).toBe(score.unitCount)
		// check missing, misplaced and duplicate inspection findings
		for (const report of reports) {
			const others = reports.filter((item) => item !== report)
			expect(scoreInspectionFindings(labels, others).missedSymbols).toHaveLength(1)
			expect(scoreInspectionFindings(labels, [...others, { ...report, focusLine: 1000 }]).missedSymbols).toHaveLength(1)
			expect(scoreInspectionFindings(labels, [...reports, report]).unlabelledFindings).toHaveLength(1)
		}
		// verify the labeled clean examples
		for (const clean of labels.cleanSymbols) {
			expect(snapshotFiles.get(clean.filePath)).toContain(clean.symbolName)
			expect(
				scoreInspectionFindings(labels, [...reports, toFinding(clean.filePath, clean.symbolName)]).flaggedCleanSymbols,
			).toHaveLength(1)
		}
	}
})

test("dogfood requires the pinned registration, both completed sessions and no guarded flags", () => {
	// A dry plan never implies the finder read the expected paths.
	const requiredPaths = scoreCarlNotesFixture({ snapshotFiles: new Map() }).missingPaths
	expect(requiredPaths).toContain("apps/worker/temporalWorkers.ts")
	const fixture = { snapshotFiles: new Map(requiredPaths.map((path) => [path, "synthetic"])) }
	expect(scoreCarlNotesFixture(fixture).isBarMet).toBe(false)

	// require the registration that runs both kinds of work
	const worker: VerifiedInspectionFinding = {
		...toFinding("apps/worker/temporalWorkers.ts", "createMainWorkers"),
		findingType: "sharedWorkerPool",
		subject: "capacityAndDeploys",
		focusLine: 262,
	}
	const pass = {
		inspectionFindings: [worker],
		passEnding: "finished" as const,
		unfinishedSubjects: [],
		coveredPathsBySubject: new Map([
			["aiCalls", new Set(requiredPaths)],
			["capacityAndDeploys", new Set(requiredPaths)],
		]),
	}
	expect(scoreCarlNotesFixture(fixture, pass).isBarMet).toBe(true)
	for (const inspectionFindings of [[], [worker, worker], [{ ...worker, focusLine: 118 }]]) {
		expect(scoreCarlNotesFixture(fixture, { ...pass, inspectionFindings }).isBarMet).toBe(false)
	}
	expect(scoreCarlNotesFixture(fixture, { ...pass, unfinishedSubjects: ["aiCalls"] }).isBarMet).toBe(false)

	// A generic duplicate on a protected call fails just like the specific finding.
	const filePath = "packages/pipeline/inspections/inspectionFindingTurn.ts"
	for (const findingType of ["unboundedModelConcurrency", "unboundedFanOut"] as const) {
		const guardedCallInspectionFinding = {
			...worker,
			filePath,
			findingType,
			subject: FINDING_TYPE_SUBJECTS[findingType],
		}
		expect(
			scoreCarlNotesFixture(fixture, { ...pass, inspectionFindings: [worker, guardedCallInspectionFinding] }),
		).toMatchObject({
			guardedModelCallFindingCount: 1,
			isBarMet: false,
		})
	}
	pass.coveredPathsBySubject.get("aiCalls")?.delete(filePath)
	expect(scoreCarlNotesFixture(fixture, pass)).toMatchObject({ missingPaths: [filePath], isBarMet: false })
})

test("a scripted pass covers both control fixtures and keeps only independently confirmed reports", async () => {
	// Service calls are refused. Scripted answers exercise the finder, verifier and guidance boundaries only.
	refuseRequests()
	try {
		for (const name of PERFORMANCE_CONTROL_FIXTURE_NAMES) {
			const fixture = await loadInspectionFixture(join(FIXTURE_REPOSITORIES_PATH, name))
			const { labels, snapshotFiles } = fixture
			const repositoryMap = buildInspectionMap(snapshotFiles)
			const candidatesBySubject = runPerformanceStaticChecks(snapshotFiles, repositoryMap)
			// Issue calls for applicable subjects only.
			const findingTurns = INSPECTION_KINDS.performance.subjects.flatMap((inspectionSubject) => {
				const scopePaths = toInspectionScopePaths({
					snapshotFiles,
					repositoryMap,
					inspectionSubject,
					candidates: candidatesBySubject.get(inspectionSubject),
				})
				if (!scopePaths.length) {
					return []
				}
				return [
					...scopePaths.map((filePath) => toReadFileTurn(filePath)),
					...labels.plantedFindings
						.filter((inspectionFindingCandidate) => inspectionFindingCandidate.subject === inspectionSubject)
						.map(({ filePath, symbolName, findingType, focusLine, fixEffort }) =>
							toToolTurn("reportInspectionFinding", {
								filePath,
								symbolName,
								findingType,
								focusLine,
								fixEffort,
								subject: inspectionSubject,
								startLine: 1,
								endLine: focusLine,
								controlCheckExplanation: "Checked the caller, guard and proxy.",
								mechanism: "Missing control.",
								fix: "Apply the bound.",
								impact: "medium",
								severity: "medium",
								isOnHotPath: false,
							}),
						),
					toStubTextTurn('{"riskPlaces":[]}'),
				]
			})
			// serve the scripted tool turns
			let confirmationCount = 0
			stubInspectModel(async (request) => {
				if (request.tools) {
					return findingTurns.shift()
				}
				// count confirmation requests and supply the reply
				if (JSON.stringify(request).includes("Check whether this specific performance issue")) {
					confirmationCount++
					return toStubTextTurn('{"confirmed":true,"guidance":"Set the bound and test both sides."}')
				}
				return toStubTextTurn(ARCHITECTURE_TEXT)
			})
			// run the fixture and check completion
			const pass = await runFixtureInspectionFindingPass(fixture)
			expect(pass.passEnding).toBe("finished")
			expect(pass.unfinishedSubjects).toHaveLength(0)
			expect(confirmationCount).toBe(labels.plantedFindings.length)
			// inspect the resulting findings
			expect(
				pass.inspectionFindings.every(
					(inspectionFinding) => inspectionFinding.evidenceDigest && inspectionFinding.fixGuidance,
				),
			).toBe(true)
			expect(scoreInspectionFindings(labels, pass.inspectionFindings).missedSymbols).toEqual([])
			// check coverage for each label
			for (const label of labels.plantedFindings) {
				expect(pass.coveredPathsBySubject.get(label.subject ?? "")?.has(label.filePath)).toBe(true)
			}
		}
	} finally {
		// restore the model mocks and the database connection pool
		restoreInspectionFindingModel()
	}
})
