import { expect, test } from "bun:test"
import { existsSync } from "node:fs"
import { isInspectionEnabled } from "@carlnotes/contracts/enums"
import { FINDING_TYPE_SUBJECTS, INSPECTION_KINDS } from "@carlnotes/contracts/inspections"
import { inspectionOwnerFrequency } from "@carlnotes/contracts/plans"
import { toInspectableFiles } from "./inspectableFiles"
import { currentGuidanceEvidence } from "./inspectionGuidanceEvidence"
import { countInspectedLines, toInspectionReportCard, toInspectionScore } from "./inspectionReportCard"
import { readInspectionRulebook } from "./inspectionRulebook"
import type { InspectionFindingCandidate } from "./inspectionStaticChecks"
import { expandQualityReadPaths, readQualityInspectionFindingCandidates } from "./qualityReader"
import { toRunMarkerConfig } from "./repositoryReaderTestFixtures"
import { readTestSource, runTestQualityChecks, toTestSnapshotEvidence } from "./sourceReadTestFixtures"
import { limitedSeverity } from "./verifyInspectionFinding"
import {
	QUALITY_RELATED_SITES,
	QUALITY_SNAPSHOT_FILES,
	toVerifiedQualityFinding,
} from "./verifyInspectionFindingTestFixtures"

test("the 34 Quality checks use seven subjects and one shared type for checks 17 to 23", () => {
	const { subjects, findingTypes } = INSPECTION_KINDS.quality
	expect(subjects).toHaveLength(7)
	expect(findingTypes).toHaveLength(34 - 6)
	for (const type of findingTypes) {
		expect(subjects).toContain(FINDING_TYPE_SUBJECTS[type])
		expect(limitedSeverity("quality", type, "critical")).not.toBe("critical")
	}
	// Each renamed finding type still grades the subject whose check produced it.
	expect(FINDING_TYPE_SUBJECTS).toMatchObject({
		crossedModuleBoundary: "structure",
		brokenWrittenRule: "conventions",
		conflictingAgentGuidance: "agentReadiness",
		missingOrStaleRootAgentGuidance: "agentReadiness",
		missingModuleAgentGuidance: "agentReadiness",
		missingOrBrokenCommand: "agentReadiness",
		undocumentedDomainVocabulary: "agentReadiness",
		unclearEntryPointOrUntypedBoundary: "agentReadiness",
	})
	expect(limitedSeverity("quality", "missingModuleAgentGuidance", "high")).toBe("low")
	expect(limitedSeverity("performance", "unboundedQuery", "critical")).toBe("critical")
	expect(() => toVerifiedQualityFinding({ findingType: "unboundedQuery" })).toThrow()
	expect(() => toVerifiedQualityFinding({ subject: "structure" })).toThrow()
})

test("a Quality selection keeps scoped guidance and tests without siblings or generated code", () => {
	const paths = [
		"AGENTS.md",
		"apps/AGENTS.md",
		"apps/cart/CLAUDE.md",
		"apps/cart/src/a.test.ts",
		"apps/cart/src/file.unfamiliar",
		"apps/cart/src/file.gen.ts",
		"apps/other/AGENTS.md",
		"apps/cart/node_modules/a.ts",
		"apps/cart/a.png",
	]
	const treeEntries = paths.map((path) => ({ path, size: 10 }))
	const selectedInspectionFiles = toInspectableFiles({
		treeEntries,
		inspectionKind: "quality",
		memberPaths: ["apps/cart", "apps/other"],
		modulePaths: ["apps/cart"],
	})
	expect(selectedInspectionFiles.files.map((inspectionFinding) => inspectionFinding.path)).toEqual(paths.slice(0, 4))
	const files = new Map(paths.map((path) => [path, "rule"]))
	expect(readInspectionRulebook(files, "apps/cart/src/file.unfamiliar").map((rule) => rule.path)).toEqual(
		paths.slice(0, 3).reverse(),
	)
	expect(
		countInspectedLines(
			new Map([
				["AGENTS.md", "rule"],
				["main.lua", "return 1"],
			]),
			"quality",
		),
	).toBe(1)
})

test("the isolated pre-pass never loads a config and survives syntax outside its parser", async () => {
	const { marker, config } = toRunMarkerConfig("quality-reader-")
	const files = new Map([
		["babel.config.js", config],
		["knip.config.ts", config],
		["a.ts", "import {b} from './b'\nexport const a = b"],
		["b.ts", "import {a} from './a'\nexport const b = a"],
		["unreadable.ts", "const ="],
		["main.py", "pass"],
	])
	for (const selection of [files, new Map(files)]) {
		const inspectionFindingCandidates = await readQualityInspectionFindingCandidates(
			selection,
			readTestSource(selection, "quality"),
		)
		expect(
			inspectionFindingCandidates.some(
				(inspectionFindingCandidate) => inspectionFindingCandidate.checkName === "possibleImportCycle",
			),
		).toBe(true)
		expect(
			inspectionFindingCandidates.some((inspectionFindingCandidate) => inspectionFindingCandidate.path === "main.py"),
		).toBe(false)
		expect(existsSync(marker)).toBe(false)
	}
})

test("Quality retains the existing grading weights and uses the owner’s plan frequency", () => {
	const inspectionFinding = {
		...toVerifiedQualityFinding({ relatedSites: QUALITY_RELATED_SITES }),
		status: "reopened" as const,
		isNotInspected: false,
	}
	const report = toInspectionReportCard({
		inspectionKind: "quality",
		findings: [inspectionFinding, { ...inspectionFinding, isNotInspected: true }],
		inspectedLineCount: 10000,
		fixedCount: 0,
	})
	expect(report.subjects).toHaveLength(7)
	expect(report.score).toBe(toInspectionScore(3 * 1.5, 10000))
	expect(inspectionOwnerFrequency("enterprise", "quality", false)).toBe("monthly")
	expect(inspectionOwnerFrequency("enterprise", "upgrades", false)).toBe("weekly")
	expect(inspectionOwnerFrequency("enterpriseGrowth", "quality", false)).toBe("weekly")
})

test("Performance and Quality are enabled by default and Quality can be rolled back independently", () => {
	expect(isInspectionEnabled("performance")).toBe(true)
	expect(isInspectionEnabled("quality")).toBe(true)
	expect(isInspectionEnabled("quality", false)).toBe(false)
	expect(isInspectionEnabled("performance", false)).toBe(true)
	expect(isInspectionEnabled("security", false)).toBe(true)
	expect(isInspectionEnabled("upgrades", false)).toBe(true)
})

test("guide references stop after one local hop", () => {
	const files = new Map([
		...QUALITY_SNAPSHOT_FILES,
		["AGENTS.md", "[policy](docs/style.md) [copy](docs/style.md) [external](https://example.com/a.md)"],
		["docs/style.md", `# Terms\n[more](more.md)\n${"x".repeat(3000)}`],
		["docs/more.md", "not applicable"],
	])
	const guides = readInspectionRulebook(files)
	expect(guides.map((g) => g.path)).toEqual(["AGENTS.md", "docs/style.md"])
	expect(guides[1]?.isTextTruncated).toBe(true)
	expect(guides[1]?.sections).toEqual([{ heading: "Terms", firstLine: 1, lastLine: 3 }])
})

test("a changed guide changes the guidance digest only if the second check can read the change", () => {
	// the check reads the first 2,000 characters of a guide, whether there are more, and every heading
	const longGuide = `# Terms\n${"x".repeat(3000)}`
	const unreadChanges = [
		[`${longGuide} noun`, `${longGuide} verb`],
		[`${longGuide}\n# Names`, `${longGuide}\n\n# Names`],
	]
	const readChanges = [
		[longGuide, longGuide.replace("Terms", "Words")],
		[longGuide, `${longGuide}\n# Names`],
		[longGuide, longGuide.slice(0, 2000)],
	]

	// compare the digests before and after each change
	const inspectionFinding = toVerifiedQualityFinding({ relatedSites: QUALITY_RELATED_SITES })
	const countDigests = (guideTexts: string[]): number => {
		const digests = guideTexts.map((guideText) => {
			const files = new Map(QUALITY_SNAPSHOT_FILES).set("AGENTS.md", guideText)
			return currentGuidanceEvidence(toTestSnapshotEvidence(files), inspectionFinding).digest
		})
		return new Set(digests).size
	}

	// only a change that the check can read gives another digest
	expect(unreadChanges.map(countDigests)).toEqual([1, 1])
	expect(readChanges.map(countDigests)).toEqual([2, 2, 2])
})

test("the guidance digest covers the first 12 guides of an issue and no other guide", () => {
	// 13 guides in the order of their paths
	const linkedGuidePaths = Array.from({ length: 12 }, (_, i) => `docs/guide-${String(i + 1).padStart(2, "0")}.md`)
	const files = new Map([
		...QUALITY_SNAPSHOT_FILES,
		["AGENTS.md", linkedGuidePaths.map((guidePath) => `[guide](${guidePath})`).join("\n")],
		...linkedGuidePaths.map((guidePath) => [guidePath, "Name the noun."] as const),
	])
	const guidePaths = readInspectionRulebook(files).map((guide) => guide.path)
	expect(guidePaths).toEqual(["AGENTS.md", ...linkedGuidePaths])

	// change each guide in turn
	const inspectionFinding = toVerifiedQualityFinding({ relatedSites: QUALITY_RELATED_SITES })
	const toGuidanceDigest = (snapshotFiles: Map<string, string>): string =>
		currentGuidanceEvidence(toTestSnapshotEvidence(snapshotFiles), inspectionFinding).digest

	// keep the guides whose change leaves the digest as it is
	const guidePathsWithoutEffect = guidePaths.filter((guidePath) => {
		const filesWithChangedGuide = new Map(files).set(guidePath, `${files.get(guidePath)} Name the verb.`)
		return toGuidanceDigest(filesWithChangedGuide) === toGuidanceDigest(files)
	})
	expect(guidePathsWithoutEffect).toEqual(["docs/guide-12.md"])
})

test("the dependency check runs even without a JS entry point", async () => {
	const inspectionFindingCandidates = await runTestQualityChecks(
		new Map([["package.json", '{"dependencies":{"example":"1"}}']]),
	)
	expect(inspectionFindingCandidates).toContainEqual({
		subject: "cleanup",
		path: "package.json",
		line: 1,
		checkName: "declaredDependency",
		checkObservation: "example",
	})
})

test("the Quality checks trace a Go program through its packages and its go.mod", async () => {
	const files = new Map([
		[
			"go.mod",
			"module example.com/freight\n\nrequire (\n\tgithub.com/go-chi/chi/v5 v5.1.0\n\tgithub.com/lib/pq v1.10.9\n\tgolang.org/x/net v0.30.0 // indirect\n)\n",
		],
		[
			"cmd/api/serve.go",
			'package main\n\nimport (\n\tm "github.com/go-chi/chi/v5/middleware"\n\t"example.com/freight/rates"\n)\n\nfunc main() {\n\tm.Logger(rates.List())\n}\n',
		],
		["rates/list.go", "package rates\n\nfunc List() int {\n\treturn toCents(1)\n}\n"],
		[
			"rates/cents.go",
			"package rates\n\ntype Cents int\ntype Euros int\n\nfunc (c Cents) Round() int { return 0 }\n\nfunc toCents(amount int) int {\n\treturn amount\n}\n",
		],
		["legacy/rates.go", "package legacy\n\nfunc List() {}\n"],
		["units/units.go", "package units\n\nfunc One() {}\n"],
		["units/units_test.go", 'package units\n\nimport "testing"\n\nfunc TestOne(t *testing.T) { One() }\n'],
	])

	// the package that nothing reaches, the exported names that nothing uses and the module that nothing imports
	const toLead = ({ checkName, path, line, checkObservation }: InspectionFindingCandidate<"quality">): string =>
		`${checkName} ${path}:${line} ${checkObservation}`
	expect((await runTestQualityChecks(files)).map(toLead)).toEqual([
		"noStaticCallers legacy/rates.go:1 No static path from a known entry. Verify dynamic consumers.",
		"unusedExport rates/cents.go:4 Euros",
		"declaredDependency go.mod:5 github.com/lib/pq",
	])

	// a module with no program is a library. other repositories import the packages of a library
	files.delete("cmd/api/serve.go")
	expect((await runTestQualityChecks(files)).map(toLead)).toEqual([
		"declaredDependency go.mod:4 github.com/go-chi/chi/v5",
		"declaredDependency go.mod:5 github.com/lib/pq",
	])
})

test("a long Go file and a nested Go function are Structure leads, and its public names are not", async () => {
	const nestedFunction =
		"func Find() {\n\tfor {\n\t\tif Open {\n\t\t\tswitch {\n\t\t\tdefault:\n\t\t\t\tif Open {\n\t\t\t\t}\n\t\t\t}\n\t\t}\n\t}\n}\n"
	const files = new Map([
		["rates/find.go", `package rates\n\n${nestedFunction}`],
		["rates/open.go", "package rates\n\nvar Open, Closed, Late bool\n\nfunc Read() {\n\tFind()\n}\n"],
		["rates/table.go", `package rates\n${"\n".repeat(400)}\n`],
	])
	expect(
		(await runTestQualityChecks(files)).map(({ checkName, path, line }) => `${checkName} ${path}:${line}`),
	).toEqual(["functionStructure rates/find.go:8", "fileStructure rates/table.go:1"])
})

test("a long TypeScript function and a deeply nested statement are Structure leads", async () => {
	// a function of 81 lines, a function of 80 lines and a statement at the fourth level of nesting.
	// the bodies are blank lines. no copy check matches blank lines
	const toFunction = (functionName: string, lineCount: number): string =>
		`export function ${functionName}() {\n${"\n".repeat(lineCount - 2)}}\n`
	const nestedFunction =
		"export function findLate() {\n\tfor (const row of rows) {\n\t\tif (row) {\n\t\t\twhile (open) {\n\t\t\t\ttry {\n\t\t\t\t\trun()\n\t\t\t\t} catch {}\n\t\t\t}\n\t\t}\n\t}\n}\n"
	const files = new Map([
		[
			"src/index.ts",
			'import { findLate } from "./late"\nimport { build, sum } from "./reports"\nbuild()\nsum()\nfindLate()\n',
		],
		["src/late.ts", nestedFunction],
		["src/reports.ts", `${toFunction("build", 81)}${toFunction("sum", 80)}`],
	])
	expect(
		(await runTestQualityChecks(files)).map(
			({ checkName, path, line, checkObservation }) => `${checkName} ${path}:${line} ${checkObservation}`,
		),
	).toEqual(["functionStructure src/late.ts:5 TryStatement", "functionStructure src/reports.ts:1 FunctionDeclaration"])
})

test("incremental reads include unchanged copies, linked guides and workspace context", async () => {
	const source = Array.from({ length: 24 }, (_, i) => `export const value${i} = ${i}`).join("\n")
	const files = new Map([
		["a.ts", source],
		["b.ts", source],
		["other.ts", "export const unrelated=0"],
		["AGENTS.md", "[terms](docs/terms.md#names-(old))"],
		["docs/terms.md", "vocabulary"],
		["package.json", "{}"],
	])
	// The unchanged copy costs source bytes. Mandatory guides and manifests have separate coverage.
	const size = Buffer.byteLength(source)
	expect(await expandQualityReadPaths(files, ["a.ts"], size - 1)).toBeNull()
	expect(await expandQualityReadPaths(files, ["a.ts"], size)).toEqual([
		"AGENTS.md",
		"a.ts",
		"b.ts",
		"docs/terms.md",
		"package.json",
	])
})

test("a saturated token index forces full coverage even with few matching windows", async () => {
	// Distinct literal pairs fill the index before either copy is visited.
	const values = Array.from({ length: 50_050 }, (_, index) => index).join(",")
	const files = new Map([
		["a.ts", `const values = [${values}]`],
		["b.ts", `const copy = [${values.slice(0, 200)}]`],
		["c.ts", `const copy = [${values.slice(0, 200)}]`],
	])
	expect(await expandQualityReadPaths(files, ["b.ts"], 2048)).toBeNull()
})

test("a large file that holds no copy leaves the read incremental, and a copy in a later round is found", async () => {
	// the large file passes the token limit and shares no run of tokens with the change
	const toSource = (constantName: string): string =>
		Array.from({ length: 24 }, (_, index) => `export const ${constantName}${index} = ${index}`).join("\n")
	const files = new Map([
		["a.ts", toSource("rate")],
		["b.ts", `${toSource("rate")}\n${toSource("route")}`],
		["c.ts", toSource("route")],
		["data.ts", Array.from({ length: 110_000 }, (_, index) => `row${index}`).join(" ")],
	])
	expect(await expandQualityReadPaths(files, ["a.ts"], 10_000)).toEqual(["a.ts", "b.ts", "c.ts"])
})

test("shared tokens carry the other path and line separately from the check observation", async () => {
	const source = Array.from({ length: 18 }, (_, i) => `const value${i} = ${i}`).join("\n")
	const inspectionFindingCandidates = await runTestQualityChecks(
		new Map([
			["a:copy.ts", source],
			["b.ts", source],
		]),
	)
	expect(inspectionFindingCandidates).toContainEqual(
		expect.objectContaining({
			checkName: "matchingTokenSequence",
			path: "b.ts",
			matchingFilePath: "a:copy.ts",
			matchingStartLine: 1,
		}),
	)
})

test("a shared guide applies once in each module that links it", () => {
	const links = "[first](../../docs/style.md) [again](../../docs/style.md)"
	const files = new Map([
		["apps/a/AGENTS.md", links],
		["apps/b/AGENTS.md", links],
		["docs/style.md", "Shared convention"],
	])
	for (const directoryPath of ["apps/a", "apps/b"]) {
		const entries = readInspectionRulebook(files, `${directoryPath}/index.ts`)
		expect(entries.filter((entry) => entry.path === "docs/style.md").map((entry) => entry.scope)).toEqual([
			directoryPath,
		])
	}
	expect(readInspectionRulebook(files, "apps/c/index.ts")).toHaveLength(0)
})
