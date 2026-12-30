// the Inspection Findings fixtures: each loads with no request and matches its manifest, its 20 labels name real symbols
// by their fingerprints, and a changed tree is refused. the Security fixture's one secret-shaped value is its planted
// fake key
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
import { refuseRequests } from "./inspectionEvalTestFixtures"
import {
	BASELINE_PERFORMANCE_FIXTURE_NAMES,
	FIXTURE_REPOSITORIES_PATH,
	GO_FIXTURE_NAMES,
	type InspectionFixture,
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
	await expect(loadInspectionFixture(folderPath)).rejects.toThrow("hashes to")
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

test("the PHP repository plants nine Performance issues beside nine controls, and needs no request", async () => {
	const fetchSpy = refuseRequests()
	const recipeFixture = await loadNamedFixture("recipe-marketplace")
	const { labels: fixtureLabels, snapshotFiles } = recipeFixture
	expect(fixtureLabels.cleanSymbols).toHaveLength(9)
	expect(
		Object.fromEntries(Map.groupBy(fixtureLabels.plantedFindings, ({ findingType }) => findingType)),
	).toMatchObject({
		nPlusOneQuery: { length: 4 },
		unboundedQuery: { length: 2 },
		unboundedFanOut: { length: 1 },
		synchronousIoOnHotPath: { length: 2 },
	})

	// name the whole file in a template's labels, because a template has no symbol
	const templateLabels = [...fixtureLabels.plantedFindings, ...fixtureLabels.cleanSymbols].filter(({ filePath }) =>
		filePath.endsWith(".blade.php"),
	)
	expect(templateLabels.map(({ symbolName }) => symbolName)).toEqual([MODULE_SYMBOL_NAME, MODULE_SYMBOL_NAME])

	// expect the project's settings and its evaluation folder in the snapshot, and none of the tests
	const appPaths = ["composer.json", "config/horizon.php", "app/Evaluation/ReviewDigest.php", "routes/web.php"]
	expect([...snapshotFiles.keys()]).toEqual(expect.arrayContaining(appPaths))
	expect([...snapshotFiles.keys()].filter((snapshotPath) => snapshotPath.startsWith("tests/"))).toEqual([])
	expect(fetchSpy).not.toHaveBeenCalled()
})

test("the .NET repository plants seven Performance issues beside seven controls, and needs no request", async () => {
	const fetchSpy = refuseRequests()
	const clinicFixture = await loadNamedFixture("clinic-scheduling")
	const { labels: fixtureLabels, snapshotFiles } = clinicFixture
	expectLabelsInFiles(clinicFixture)
	expect(fixtureLabels.cleanSymbols).toHaveLength(7)
	expect(
		Object.fromEntries(Map.groupBy(fixtureLabels.plantedFindings, ({ findingType }) => findingType)),
	).toMatchObject({
		nPlusOneQuery: { length: 2 },
		unboundedQuery: { length: 1 },
		unboundedFanOut: { length: 1 },
		synchronousIoOnHotPath: { length: 2 },
		unboundedModelSpend: { length: 1 },
	})

	// the solution, the projects below src and a page are in the snapshot. the test project is not
	const projectNames = ["ClinicScheduling.Api", "ClinicScheduling.Domain", "ClinicScheduling.Kiosk"]
	const projectPaths = projectNames.map((projectName) => `src/${projectName}/${projectName}.csproj`)
	expect([...snapshotFiles.keys()]).toEqual(
		expect.arrayContaining([
			"ClinicScheduling.slnx",
			...projectPaths,
			"src/ClinicScheduling.Api/Pages/Patients/Notes.cshtml",
		]),
	)
	expect([...snapshotFiles.keys()].filter((snapshotPath) => snapshotPath.startsWith("tests/"))).toEqual([])
	expect(fetchSpy).not.toHaveBeenCalled()
})

test("the Rails repository plants ten Performance issues beside ten controls, and needs no request", async () => {
	const fetchSpy = refuseRequests()
	const bikeFixture = await loadNamedFixture("bike-rental")
	const { labels: fixtureLabels, snapshotFiles } = bikeFixture
	expectLabelsInFiles(bikeFixture)
	expect(fixtureLabels.cleanSymbols).toHaveLength(10)
	expect(
		Object.fromEntries(Map.groupBy(fixtureLabels.plantedFindings, ({ findingType }) => findingType)),
	).toMatchObject({
		nPlusOneQuery: { length: 5 },
		unboundedQuery: { length: 2 },
		unboundedFanOut: { length: 1 },
		synchronousIoOnHotPath: { length: 2 },
	})

	// a namespace folder keeps its files even if it has the name of an excluded folder. the test folder is left out
	expect([...snapshotFiles.keys()]).toEqual(
		expect.arrayContaining(["Gemfile", "Rakefile", "app/services/vendor/part_prices.rb", "lib/tasks/queues.rake"]),
	)
	expect([...snapshotFiles.keys()].filter((snapshotPath) => snapshotPath.startsWith("test/"))).toEqual([])
	expect(fetchSpy).not.toHaveBeenCalled()
})

test("a fixture run refuses a request to GitHub and to each package registry, and passes any other on", async () => {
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
		// Refuse each host of crates.io, Maven Central, Packagist, NuGet and RubyGems.org, two of GitHub and one registry of
		// each other language.
		const refusedHosts = [
			["crates.io", "index.crates.io", "static.crates.io"],
			["repo1.maven.org", "repo.maven.apache.org"],
			["packagist.org", "repo.packagist.org", "api.nuget.org", "www.nuget.org"],
			["rubygems.org", "index.rubygems.org"],
			["github.com", "api.github.com"],
			["pypi.org", "registry.npmjs.org", "proxy.golang.org"],
		]
		// Send one request to each host.
		for (const hostname of refusedHosts.flat()) {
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
	expect(labelsPaths).toHaveLength(18)
	expect(labelsPaths).toEqual(
		expect.arrayContaining(["event-tickets/labels.json", "library-loans/labels.json", "harbor-orders/labels.json"]),
	)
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
