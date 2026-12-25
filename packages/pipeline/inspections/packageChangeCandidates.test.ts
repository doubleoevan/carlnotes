import { expect, mock, test } from "bun:test"
import {
	type InspectionPackageChange,
	packageChangeKinds,
	selectInspectionPackageChanges,
	toStoredPackageChanges,
} from "@carlnotes/contracts/inspectionPackageChanges"
import { groupPackageChanges } from "./groupPackageChanges"
import { toFreshInspectionFindingPass } from "./inspectionCheckpoint"
import { toInspectionFindingFingerprint } from "./inspectionFindingFingerprint"
import { stubInspectModel, toStubTextTurn } from "./inspectionModelTestStub"
import { packageChangeCandidates } from "./packageChangeCandidates"
import { findPackageChangeFindings } from "./packageChangeFinder"
import { dependency, files, source } from "./packageChangeTestFixtures"
import type { PackageDependency } from "./packageDependencies"
import { packageReplacementReviews } from "./packageReplacementReviews"
import { readTestDependencies, readTestSource } from "./sourceReadTestFixtures"
import { verifyPackageChanges } from "./verifyPackageChanges"

test("only cited compatible features survive", () => {
	// build candidates from the cited changes
	const rows = packageChangeCandidates(dependency, source)
	expect(rows[0]?.packageCallSites).toEqual(dependency.packageCallSites)
	expect(selectInspectionPackageChanges(rows, "PAG", ["New features"])).toHaveLength(1)
	// check the replacement filter and reject ineligible upgrades
	expect(selectInspectionPackageChanges(rows, "", ["Replacements"])).toEqual([])
	expect(packageChangeCandidates({ ...dependency, node: "16.0.0" }, source)).toEqual([])
	expect(packageChangeCandidates({ ...dependency, installedPackageVersion: "1.2.0" }, source)).toEqual([])
	expect(packageChangeCandidates({ ...dependency, packageCallSites: [] }, source)).toEqual([])
})

test.each([
	["many notes", 5_000, 10],
	["one note with many lines", 1, 5_000],
])("a workspace takes 1,000 changes from %s, and they share the list of an API's calls", (_, noteCount, lineCount) => {
	const [releaseNote] = source.changes
	const noteText = Array.from({ length: lineCount }, (_, lineIndex) => `- Add option ${lineIndex} to page`).join("\n")
	const releaseNotes = Array.from({ length: noteCount }, () => ({
		...releaseNote,
		version: "1.2.0",
		text: noteText,
		url: "",
	}))
	const packageChanges = packageChangeCandidates(dependency, { ...source, changes: releaseNotes })

	// expect one list of calls for every change of an API
	expect(packageChanges).toHaveLength(1_000)
	expect(packageChanges[0]?.packageCallSites).toEqual(dependency.packageCallSites)
	expect(packageChanges[1]?.packageCallSites).toBe(packageChanges[0]?.packageCallSites as never)
})

test("a change that two workspaces share adds no call to another change of the first workspace", () => {
	// both workspaces get the note of 1.2.0. only the first workspace gets the note of 1.1.0
	const secondCallSite = { filePath: "ui/list.ts", symbolName: "list", api: "page", line: 5 }
	const secondDependency = { ...dependency, workspace: "ui", packageCallSites: [secondCallSite] }
	const changes = [
		{ version: "1.2.0", text: "Add iteration to page", url: "https://github.com/example/pages/releases/tag/v1.2.0" },
		{ version: "1.1.0", text: "Add a limit to page", url: "https://github.com/example/pages/releases/tag/v1.1.0" },
	]
	const releaseEvidence = {
		...source,
		changes,
		packageMetadataByVersion: { ...source.packageMetadataByVersion, "1.1.0": {} },
		publishedAtByPackageVersion: { ...source.publishedAtByPackageVersion, "1.1.0": "2026-01-01" },
	}
	const firstChanges = packageChangeCandidates(dependency, releaseEvidence)
	const secondChanges = packageChangeCandidates(secondDependency, { ...releaseEvidence, changes: changes.slice(0, 1) })
	const groupedChanges = groupPackageChanges({
		packageChanges: [...firstChanges, ...secondChanges],
		dependencies: [dependency, secondDependency],
		snapshotFiles: files,
	})
	const callSitesByVersion = groupedChanges.map((row) => [row.targetPackageVersion, row.packageCallSites] as const)
	expect(Object.fromEntries(callSitesByVersion)).toEqual({
		"1.2.0": [...dependency.packageCallSites, secondCallSite],
		"1.1.0": dependency.packageCallSites,
	})
})

test("the four release filters rank adoptions before replacements and informational changes", () => {
	expect(packageChangeKinds).toEqual(["New features", "Breaking changes", "Replacements", "Deprecations"])
	const [feature] = packageChangeCandidates(dependency, source)
	if (!feature) {
		throw new Error("Missing feature fixture")
	}
	// A large score cannot move a replacement or an informational change ahead of a verified feature.
	const replacement: InspectionPackageChange = {
		...feature,
		packageChangeKinds: ["Replacements"],
		packageChangeImpactScore: 100,
	}
	const breaking: InspectionPackageChange = {
		...feature,
		packageChangeKinds: ["Breaking changes"],
		packageChangeImpactScore: 200,
	}
	expect(selectInspectionPackageChanges([breaking, replacement, feature])).toEqual([feature, replacement, breaking])
})

test("the tenth distinct call site changes adoption into a migration and a major release always requires one", async () => {
	try {
		stubInspectModel(async () => toStubTextTurn("", "refusal"))
		for (const [count, targetPackageVersion, expected, sameLine] of [
			[9, "1.2.0", false],
			[10, "1.2.0", true],
			[10, "1.2.0", true, true],
			[1, "2.0.0", true],
		] as const) {
			const snapshotFiles = new Map([
				["package.json", JSON.stringify({ engines: { node: ">=20" }, dependencies: { pages: "1.0.0" } })],
				["src/export.ts", `import {page} from "pages"\n${(sameLine ? "page(); " : "page()\n").repeat(count)}`],
			])
			const result: boolean[] = []
			await findPackageChangeFindings({
				inspectionKind: "upgrades",
				snapshotFiles,
				sourceRead: readTestSource(snapshotFiles, "upgrades"),
				modulePaths: null,
				context: { releases: [], pages: [], costDollars: 0 },
				pass: toFreshInspectionFindingPass(10),
				savePass: async () => {},
				packageChangeRead: {
					isPrivate: false,
					metadata: new Map(),
					loadPackageEvidence: async () => ({
						...source,
						latestStablePackageVersion: targetPackageVersion,
						packageMetadataByVersion: { "1.0.0": {}, [targetPackageVersion]: {} },
						publishedAtByPackageVersion: { [targetPackageVersion]: "2026-11-01" },
						changes: [{ version: targetPackageVersion, text: "Add iteration to page", url: source.url }],
					}),
					save: async (rows) => {
						result.push(...rows.map((row) => row.isPackageMigrationPlanRequired))
					},
				},
			})
			expect(result).toEqual([expected])
		}
	} finally {
		mock.restore()
	}
})

test("a feature needs a known publication date at the pinned inspection time", () => {
	// A worker retry after a release cannot add future evidence.
	const asOf = new Date("2026-12-08")
	for (const date of ["", "2026-12-09", "invalid"]) {
		expect(
			packageChangeCandidates(
				dependency,
				{ ...source, publishedAtByPackageVersion: { "1.2.0": date } },
				undefined,
				undefined,
				asOf,
			),
		).toEqual([])
	}
	expect(
		packageChangeCandidates(
			dependency,
			{ ...source, publishedAtByPackageVersion: { "1.2.0": "2026-12-08" } },
			undefined,
			undefined,
			asOf,
		),
	).toHaveLength(1)
})

test("a crash fix is not an adoption and an absent optional peer is allowed", () => {
	// An installed peer still needs to satisfy its declared range.
	const entry = { peerDependencies: { react: "^19" }, peerDependenciesMeta: { react: { optional: true } } }
	const release = { ...source, packageMetadataByVersion: { ...source.packageMetadataByVersion, "1.2.0": entry } }
	expect(packageChangeCandidates(dependency, release)).toHaveLength(1)
	expect(packageChangeCandidates({ ...dependency, peers: { react: "18.0.0" } }, release)).toEqual([])
	expect(packageChangeCandidates({ ...dependency, unresolvedPeers: new Set(["react"]) }, release)).toEqual([])
	expect(
		packageChangeCandidates(dependency, {
			...source,
			changes: [{ version: "1.2.0", url: source.url, text: "Fix a new crash in page." }],
		}),
	).toEqual([])
})

test("earlier encrypted package rows keep their evidence, action and private guidance", () => {
	// Exercise the old wire names instead of using the current fixture to construct the report.
	const oldRow = {
		packageName: "pages",
		current: "1.0.0",
		target: "1.0.0",
		latest: "2.0.0",
		released: "2026-10-01",
		sites: [],
		workspaces: ["apps/web"],
		kinds: ["Deprecated calls in this repo"],
		reason: "Use another library.",
		change: "Retired",
		releaseUrl: source.url,
		score: 1,
		migration: false,
		fingerprint: "issue",
		upgradeActionId: "action",
	}
	const report = toStoredPackageChanges({
		rows: [oldRow],
		actionFixes: { action: "Private guidance" },
		incomplete: false,
	})
	expect(report).toEqual({
		rows: [
			{
				packageName: "pages",
				installedPackageVersion: "1.0.0",
				latestStablePackageVersion: "2.0.0",
				packageVersionPublishedAt: "2026-10-01",
				packageCallSites: [],
				declaringWorkspacePaths: ["apps/web"],
				packageChangeKinds: ["Deprecations"],
				packageChangeReason: "Use another library.",
				packageChangeSummary: "Retired",
				packageEvidenceUrl: source.url,
				packageChangeImpactScore: 1,
				isPackageMigrationPlanRequired: false,
				inspectionFindingFingerprint: "issue",
				packageChangeActionId: "action",
			},
		],
		fixGuidanceByPackageChangeActionId: { action: "Private guidance" },
		incomplete: false,
	})
	expect(toStoredPackageChanges(report)).toEqual(report)
	// Preserve the readable row without inventing a category for the damaged row.
	expect(toStoredPackageChanges({ rows: [{ ...oldRow, kinds: undefined }, oldRow], incomplete: false })).toMatchObject({
		incomplete: true,
		rows: [expect.objectContaining({ packageName: "pages", packageChangeKinds: ["Deprecations"] })],
	})
})

test("changing package finding names preserves history and replacement evidence", () => {
	// Existing issue dismissals must also match reports from a new worker.
	const parts = { inspectionKind: "upgrades" as const, filePath: "src/export.ts", symbolName: "list" }
	for (const [oldType, findingType] of [
		["adopt", "adoptPackageFeature"],
		["replace", "replacePackage"],
	] as const) {
		expect(toInspectionFindingFingerprint({ ...parts, findingType })).toBe(
			toInspectionFindingFingerprint({ ...parts, findingType: oldType }),
		)
	}
	// Old manifests keep their original comparison, but mixing two successor keys is ambiguous.
	const entry = {
		installed: "1.0.0",
		alternative: "next-pages",
		target: "2.0.0",
		apis: ["page"],
		benchmark: {
			filePath: "src/export.ts",
			line: 2,
			workload: "batch",
			metric: "latency",
			unit: "ms",
			before: 10,
			after: 7,
		},
	}
	const reviews = packageReplacementReviews({
		replacements: { pages: entry, other: { ...entry, replacementPackageName: "different" } },
	})
	expect(reviews.get("pages")).toMatchObject({
		replacementPackageName: "next-pages",
		replacementPackageVersion: "2.0.0",
		packageReplacementBenchmark: {
			benchmarkCallSiteLineNumber: 2,
			installedPackageMeasurement: 10,
			replacementPackageMeasurement: 7,
		},
	})
	expect(reviews.has("other")).toBe(false)
})

test("a successor names its own version and date without an upgrade target for the original package", () => {
	// The newer successor release is separate from the original package’s stable release.
	const successor = {
		...source,
		url: "https://www.npmjs.com/package/next-pages",
		latestStablePackageVersion: "2.0.0",
		packageMetadataByVersion: { "2.0.0": {} },
		publishedAtByPackageVersion: { "2.0.0": "2026-10-01" },
	}
	const rows = packageChangeCandidates(
		dependency,
		{ ...source, archived: true },
		"next-pages",
		successor,
		new Date("2026-11-01"),
	)
	const replacement = rows.find((row) => row.packageChangeKinds.includes("Replacements"))
	expect(replacement).toMatchObject({
		replacementPackageName: "next-pages",
		replacementPackageVersion: "2.0.0",
		packageVersionPublishedAt: "2026-10-01",
	})
	expect(replacement?.targetPackageVersion).toBeUndefined()
})

test("a call site's report needs the imported name in its own lines, no matter which symbol of that name the map holds", () => {
	// a method shares the imported name. the map lists the method's lines
	const exportText = 'import { page } from "pages"\npage()\nexport class Reports {\n\tpage() {\n\t\treturn 1\n\t}\n}'
	const callFiles = new Map([...files, ["src/export.ts", exportText]])
	const mapFile = readTestSource(callFiles).map.files.find((sourceFile) => sourceFile.path === "src/export.ts")
	expect(mapFile?.symbols).toContainEqual(expect.objectContaining({ name: "page", line: 4, endLine: 6 }))

	// the call on line 2 is outside the method. the report of the call is verified with no symbol range
	const toVerifiedFindings = (callLine: number): ReturnType<typeof verifyPackageChanges>["inspectionFindings"] => {
		const callSite = { filePath: "src/export.ts", symbolName: "page", api: "page", line: callLine }
		const calledDependency = { ...dependency, packageCallSites: [callSite] }
		const dependencies = [calledDependency]
		const packageChanges = packageChangeCandidates(calledDependency, source)
		return verifyPackageChanges({
			orderedPackageChanges: groupPackageChanges({ packageChanges, dependencies, snapshotFiles: callFiles }),
			dependencies,
			packageManifests: [],
			snapshotFiles: callFiles,
		}).inspectionFindings
	}
	expect(toVerifiedFindings(2)).toMatchObject([{ filePath: "src/export.ts", symbolName: "page", startLine: 2 }])

	// a line that does not hold the name is refused
	expect(toVerifiedFindings(3)).toEqual([])
})

test("a deprecated direct dependency without imports gets a review at the declaration, never a guessed upgrade", () => {
	// Resolve the installed version and cite its actual key, even when it is a development tool.
	const manifest = new Map([["package.json", '{\n "devDependencies": {\n  "pages": "1.0.0"\n }\n}']])
	const { dependencies } = readTestDependencies(manifest)
	const { packageManifests } = readTestSource(manifest, "upgrades")
	const [declared] = dependencies
	if (!declared) {
		throw new Error("missing declaration")
	}
	const rows = packageChangeCandidates(declared, {
		...source,
		packageMetadataByVersion: { "1.0.0": { deprecated: "No longer maintained" } },
		changes: [],
	})
	const verifyInput = { orderedPackageChanges: rows, dependencies, packageManifests }
	const { inspectionFindings } = verifyPackageChanges({ ...verifyInput, snapshotFiles: manifest })
	expect(inspectionFindings).toHaveLength(1)
	expect(inspectionFindings[0]).toMatchObject({
		filePath: "package.json",
		symbolName: "pages",
		focusLine: 3,
		findingType: "reviewPackageChange",
		fixEffort: "medium",
	})
	expect(inspectionFindings[0]?.fix).toContain("leave the dependency unchanged")
	expect(rows[0]?.inspectionFindingFingerprint).toBe(inspectionFindings[0]?.fingerprint)
	expect(rows[0]?.packageCallSites).toEqual([])
	expect(verifyPackageChanges({ ...verifyInput, snapshotFiles: new Map() }).inspectionFindings).toEqual([])
})

test("a release note that names the end of a crate path matches each call site whose longer path ends with it", () => {
	const toCallSite = (apiName: string, callLine: number): PackageDependency["packageCallSites"][number] => ({
		filePath: "src/main.rs",
		symbolName: "open",
		api: apiName,
		line: callLine,
	})
	const toMatchedLines = (notedPath: string, ...callSites: PackageDependency["packageCallSites"]): number[] => {
		// one release note names the path, and each row cites the call sites that the note matched
		const crateDependency: PackageDependency = {
			...dependency,
			ecosystem: "cargo",
			packageName: "kettle",
			packageManager: "cargo",
			node: null,
			packageCallSites: callSites,
		}
		const releaseNote = { version: "1.2.0", text: `- Add a timeout to \`${notedPath}\``, url: source.url }
		const packageChanges = packageChangeCandidates(crateDependency, { ...source, changes: [releaseNote] })
		return packageChanges.flatMap((packageChange) =>
			packageChange.packageCallSites.map((packageCallSite) => packageCallSite.line),
		)
	}
	const longPathCallSite = toCallSite("flow::pipes::valves::Valve::open", 2)
	const shortPathCallSite = toCallSite("valves::Valve::open", 3)
	const otherItemCallSite = toCallSite("valves::Valve::close", 4)

	// two to four names match the end of each longer path, and a path that ends with another item stays out
	expect(toMatchedLines("Valve::open", longPathCallSite, shortPathCallSite, otherItemCallSite)).toEqual([2, 3])
	expect(toMatchedLines("pipes::valves::Valve::open", longPathCallSite, shortPathCallSite, otherItemCallSite)).toEqual([
		2,
	])

	// a call site of the whole path is found first, and one name alone never matches the end of a path
	expect(toMatchedLines("Valve::open", longPathCallSite, toCallSite("Valve::open", 5))).toEqual([5])
	expect(toMatchedLines("open", longPathCallSite, shortPathCallSite)).toEqual([])
})
