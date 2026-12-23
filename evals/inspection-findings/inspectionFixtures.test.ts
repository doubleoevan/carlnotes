// the Inspection Findings fixtures: each loads with no request and matches its manifest, its 20 labels name real symbols
// by their fingerprints, a changed tree is refused, and a pass's findings are scored against the labels. the Security
// fixture's one secret-shaped value is its planted fake key
import { expect, test } from "bun:test"
import { cpSync, mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { MODULE_SYMBOL_NAME } from "@carlnotes/contracts/inspectionFindings"
import { FINDING_TYPE_SUBJECTS, INSPECTION_KINDS } from "@carlnotes/contracts/inspections"
import { isSyntaxLanguage } from "@carlnotes/contracts/sourceReader"
import {
	holdsSymbolName,
	toInspectionFindingFingerprint,
} from "@carlnotes/pipeline/inspections/inspectionFindingFingerprint"
import { readSymbolRanges } from "@carlnotes/pipeline/inspections/inspectionSymbolRanges"
import { findSecretValues, redactSecretValues } from "@carlnotes/pipeline/inspections/secretValues"
import { readTestMap } from "@carlnotes/pipeline/inspections/sourceReadTestFixtures"
import { refuseRequests, toTestInspectionFinding } from "./inspectionEvalTestFixtures"
import { scoreInspectionFindings } from "./inspectionFixtureScores"
import {
	BASELINE_PERFORMANCE_FIXTURE_NAMES,
	FIXTURE_REPOSITORIES_PATH,
	GO_FIXTURE_NAMES,
	type InspectionFixture,
	type InspectionFixtureLabels,
	loadInspectionFixture,
	loadNamedFixture,
	refuseRepositoryRequests,
} from "./inspectionFixtures"

test("each fixture loads with no request, and its labels name real symbols by their fingerprints", async () => {
	const fetchSpy = refuseRequests()
	let unitCount = 0
	for (const fixtureName of BASELINE_PERFORMANCE_FIXTURE_NAMES) {
		// the tree matches its manifest, and the snapshot holds every picked labelled file
		const { labels, snapshotFiles } = await loadInspectionFixture(join(FIXTURE_REPOSITORIES_PATH, fixtureName))
		for (const plantedLabel of labels.plantedFindings) {
			const fileText = snapshotFiles.get(plantedLabel.filePath) ?? ""
			expect(holdsSymbolName({ text: fileText, symbolName: plantedLabel.symbolName })).toBe(true)
			expect(toInspectionFindingFingerprint({ inspectionKind: "performance", ...plantedLabel })).toBe(
				plantedLabel.fingerprint,
			)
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

test("a planted issue is found by its fingerprint, and a clean or left-out flag fails the score", () => {
	// the planted issue found, nothing else reported: every unit passes
	const cleanRun = scoreInspectionFindings(LABELS, [
		toTestInspectionFinding("packages/cart/src/cartLines.ts", "loadCartLines", "planted"),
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
		toTestInspectionFinding("packages/cart/src/cartLines.ts", "loadCartLines"),
		toTestInspectionFinding("packages/cart/src/cartLines.ts", "CartStore.loadWishlistLines"),
		toTestInspectionFinding("packages/cart/src/startupKeys.ts", "WEBHOOK_KEY"),
		toTestInspectionFinding("packages/admin/src/reports.ts", "listOrderAuthors"),
	])
	expect(flaggedRun.missedSymbols).toEqual(["packages/cart/src/cartLines.ts loadCartLines"])
	expect(flaggedRun.flaggedCleanSymbols).toHaveLength(2)
	expect(flaggedRun.leftOutFindings.map(({ filePath }) => filePath)).toEqual(["packages/admin/src/reports.ts"])
	expect(flaggedRun.unlabelledFindings.map(({ symbolName }) => symbolName)).toEqual(["loadCartLines"])
	expect(flaggedRun.passedUnitCount).toBe(0)
})

test("a report of a planted method with or without its class is the label that names both", () => {
	// a Java method that the label names with its class
	const filePath = "orders/src/main/java/com/acme/orders/OrderService.java"
	const classLabels: InspectionFixtureLabels = {
		modulePaths: null,
		plantedFindings: [
			{
				filePath,
				symbolName: "OrderService.listOrders",
				findingType: "nPlusOneQuery",
				fixEffort: "small",
				fingerprint: "planted",
			},
		],
		cleanSymbols: [],
	}

	// the bare name and the qualified name are both found, and a method of another class is not
	for (const symbolName of ["listOrders", "orders.OrderService.listOrders"]) {
		const namedRun = scoreInspectionFindings(classLabels, [toTestInspectionFinding(filePath, symbolName)])
		expect(namedRun).toMatchObject({ passedUnitCount: 1, missedSymbols: [], unlabelledFindings: [] })
	}
	const otherClassRun = scoreInspectionFindings(classLabels, [
		toTestInspectionFinding(filePath, "InvoiceService.listOrders"),
	])
	expect(otherClassRun.missedSymbols).toEqual([`${filePath} OrderService.listOrders`])
	expect(otherClassRun.unlabelledFindings).toHaveLength(1)

	// a label with a bare name is found by its exact fingerprint alone
	const bareNameRun = scoreInspectionFindings(LABELS, [
		toTestInspectionFinding("packages/cart/src/cartLines.ts", "CartStore.loadCartLines"),
	])
	expect(bareNameRun.missedSymbols).toEqual(["packages/cart/src/cartLines.ts loadCartLines"])
})

test("a finding on a symbol that the fixture plants for another kind counts neither way", () => {
	const labels = { ...LABELS, otherKindSymbols: [{ filePath: "packages/cart/src/search.ts", symbolName: "findCarts" }] }
	const sharedRun = scoreInspectionFindings(labels, [
		toTestInspectionFinding("packages/cart/src/search.ts", "findCarts"),
		toTestInspectionFinding("packages/cart/src/search.ts", "countCarts"),
	])

	// a neighbour in the same file still counts
	expect(sharedRun.otherKindFindings.map(({ symbolName }) => symbolName)).toEqual(["findCarts"])
	expect(sharedRun.unlabelledFindings.map(({ symbolName }) => symbolName)).toEqual(["countCarts"])
})

test("a found issue whose fix effort differs from its label's is listed with both, and its unit still passes", () => {
	const fixEffortRun = scoreInspectionFindings(LABELS, [
		toTestInspectionFinding("packages/cart/src/cartLines.ts", "loadCartLines", "planted", "medium"),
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
	const fetchSpy = refuseRequests()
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

// check that each label names a symbol of its file, or the whole file, and that each planted label has a finding type and
// the fingerprint of its kind
function expectLabelsInFiles({ labels, snapshotFiles }: InspectionFixture): void {
	for (const { filePath, symbolName } of [...labels.plantedFindings, ...labels.cleanSymbols]) {
		const fileText = snapshotFiles.get(filePath) ?? ""
		const isSymbolInFile = symbolName === MODULE_SYMBOL_NAME || holdsSymbolName({ text: fileText, symbolName })
		expect({ filePath, symbolName, isSymbolInFile: isSymbolInFile && fileText !== "" }).toEqual({
			filePath,
			symbolName,
			isSymbolInFile: true,
		})
	}

	// each planted label has its kind's fingerprint and one of its finding types
	const inspectionKind = labels.inspectionKind ?? "performance"
	for (const plantedLabel of labels.plantedFindings) {
		expect(plantedLabel.fingerprint).toBe(toInspectionFindingFingerprint({ ...plantedLabel, inspectionKind }))
		expect<readonly string[]>(INSPECTION_KINDS[inspectionKind].findingTypes).toContain(plantedLabel.findingType)
	}
}

test("the Go repository plants issues for three kinds beside look-alikes, and needs no request", async () => {
	const fetchSpy = refuseRequests()
	for (const fixtureName of GO_FIXTURE_NAMES) {
		// the gateway and rates modules and the workspace file are in every kind's snapshot
		const fixture = await loadNamedFixture(fixtureName)
		const { labels, snapshotFiles } = fixture
		expect(fixtureName).toEndWith(labels.inspectionKind ?? "performance")
		expect([...snapshotFiles.keys()]).toEqual(expect.arrayContaining(["go.work", "gateway/go.mod", "rates/go.mod"]))

		// each kind plants at least five issues beside at least five look-alikes
		expect(labels.plantedFindings.length).toBeGreaterThanOrEqual(5)
		expect(labels.cleanSymbols.length).toBeGreaterThanOrEqual(5)
		expectLabelsInFiles(fixture)
	}
	expect(fetchSpy).not.toHaveBeenCalled()
})

test("the Rust repository plants four Performance issues beside four controls, and needs no request", async () => {
	const fetchSpy = refuseRequests()
	const fixture = await loadNamedFixture("parcel-tracker")
	const { labels, snapshotFiles } = fixture
	expect(labels.plantedFindings).toHaveLength(4)
	expect(labels.cleanSymbols).toHaveLength(4)
	expectLabelsInFiles(fixture)

	// the workspace root and every member's manifest are in the snapshot, and the lock file is metadata alone
	const manifestPaths = ["Cargo.toml", "api/Cargo.toml", "store/Cargo.toml", "worker/Cargo.toml"]
	expect([...snapshotFiles.keys()]).toEqual(expect.arrayContaining(manifestPaths))
	expect(snapshotFiles.has("Cargo.lock")).toBe(false)
	expect(fetchSpy).not.toHaveBeenCalled()
})

test("the JVM repository plants four Performance issues beside four controls in each language with no request", async () => {
	const fetchSpy = refuseRequests()
	const fixture = await loadNamedFixture("order-fulfillment")
	const { labels, snapshotFiles } = fixture
	expectLabelsInFiles(fixture)

	// each language plants one issue of each of the four types
	for (const fileExtension of [".java", ".kt"]) {
		const plantedLabels = labels.plantedFindings.filter(({ filePath }) => filePath.endsWith(fileExtension))
		expect(plantedLabels.map(({ findingType }) => findingType).sort()).toEqual([
			"nPlusOneQuery",
			"synchronousIoOnHotPath",
			"unboundedFanOut",
			"unboundedQuery",
		])
		expect(labels.cleanSymbols.filter(({ filePath }) => filePath.endsWith(fileExtension))).toHaveLength(4)
	}
	expect([labels.plantedFindings.length, labels.cleanSymbols.length]).toEqual([8, 8])

	// the build files, the version catalog and the package below an `out` folder are in the snapshot. the tests are not
	const buildFilePaths = ["settings.gradle.kts", "build.gradle.kts", "api/build.gradle.kts", "worker/build.gradle.kts"]
	expect([...snapshotFiles.keys()]).toEqual(expect.arrayContaining([...buildFilePaths, "gradle/libs.versions.toml"]))
	expect([...snapshotFiles.keys()].filter((path) => path.includes("/adapter/out/persistence/"))).toHaveLength(5)
	expect([...snapshotFiles.keys()].filter((path) => path.includes("/src/test/"))).toEqual([])
	expect(fetchSpy).not.toHaveBeenCalled()
})

test("a fixture run refuses a request to GitHub, crates.io, Maven Central and each other registry, and passes any other on", async () => {
	const savedFetch = globalThis.fetch
	// Replace fetch with a stub that keeps each address that the refusal passes on.
	const passedAddresses: string[] = []
	const stubFetch = async (fetchInput: Parameters<typeof fetch>[0]): Promise<Response> => {
		passedAddresses.push(String(fetchInput))
		return new Response("ok")
	}
	globalThis.fetch = Object.assign(stubFetch, { preconnect: savedFetch.preconnect })
	try {
		refuseRepositoryRequests()
		// Refuse every host of crates.io and Maven Central, two GitHub hosts and one registry of each other language by name.
		const refusedHosts = ["crates.io", "index.crates.io", "static.crates.io", "github.com", "api.github.com"]
		const mavenHosts = ["repo1.maven.org", "repo.maven.apache.org"]
		const otherRegistryHosts = ["pypi.org", "registry.npmjs.org", "proxy.golang.org"]
		for (const hostname of [...refusedHosts, ...mavenHosts, ...otherRegistryHosts]) {
			const sendRequest = (): Promise<Response> => fetch(`https://${hostname}/api/v1/crates/serde`)
			expect(sendRequest).toThrow(`an inspection eval sent a request to ${hostname}`)
		}
		// Pass a request to the local model proxy on to the fetch that the refusal replaced.
		await fetch("http://127.0.0.1:4000/health")
		expect(passedAddresses).toEqual(["http://127.0.0.1:4000/health"])
	} finally {
		// Put the test runner's fetch back.
		globalThis.fetch = savedFetch
	}
})

test("each label in a fully supported language names a symbol whose lines the map holds", async () => {
	refuseRequests()
	const labelsPaths = [...new Bun.Glob("*/labels*.json").scanSync(FIXTURE_REPOSITORIES_PATH)]
	expect(labelsPaths).toHaveLength(12)
	for (const labelsPath of labelsPaths) {
		// a fixture is named by its folder and by its inspection kind if each kind has labels of its own
		const fixtureName = labelsPath.replace(/\/labels-?/, "/").replace(/\/?\.json$/, "")
		const { labels, snapshotFiles } = await loadNamedFixture(fixtureName)
		const mapFilesByPath = new Map(readTestMap(snapshotFiles).files.map((mapFile) => [mapFile.path, mapFile]))
		for (const label of [...labels.plantedFindings, ...labels.cleanSymbols]) {
			// a label of a left-out module, of top-level code or in a language read as lines has no symbol lines
			const mapFile = mapFilesByPath.get(label.filePath)
			if (!mapFile || label.symbolName === MODULE_SYMBOL_NAME || !isSyntaxLanguage(mapFile.language)) {
				continue
			}

			// check that the repository map holds the label's symbol lines
			const symbolRanges = readSymbolRanges({ mapFile, symbolName: label.symbolName })
			expect([fixtureName, label.symbolName, symbolRanges.length]).not.toContain(0)

			// check that a symbol range holds the label's focus line if the label names a focus line
			const focusLine = "focusLine" in label ? label.focusLine : undefined
			if (typeof focusLine === "number") {
				expect(symbolRanges.some(({ startLine, endLine }) => startLine <= focusLine && focusLine <= endLine)).toBe(true)
			}
		}
	}
})
