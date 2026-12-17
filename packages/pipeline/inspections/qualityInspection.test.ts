import { expect, test } from "bun:test"
import { existsSync } from "node:fs"
import { isInspectionEnabled } from "@carlnotes/contracts/enums"
import { MODULE_SYMBOL_NAME } from "@carlnotes/contracts/inspectionFindings"
import { FINDING_TYPE_SUBJECTS, INSPECTION_KINDS } from "@carlnotes/contracts/inspections"
import { inspectionOwnerFrequency } from "@carlnotes/contracts/plans"
import { toInspectableFiles } from "./inspectableFiles"
import { currentGuidanceEvidence } from "./inspectionGuidanceEvidence"
import { countInspectedLines, toInspectionReportCard, toInspectionScore } from "./inspectionReportCard"
import { readInspectionRulebook } from "./inspectionRulebook"
import { expandQualityReadPaths, readQualityInspectionFindingCandidates } from "./qualityReader"
import { toRunMarkerConfig, toVerifiedTestFinding } from "./repositoryReaderTestFixtures"
import { limitedSeverity, toUniqueInspectionFindings, type VerifiedInspectionFinding } from "./verifyInspectionFinding"

const snapshotFiles = new Map([
	["src/a.ts", "export const x=1\nexport const y=2\nexport const z=3"],
	["src/b.ts", "export const copy=1"],
	["other/c.ts", "export const copy=1"],
])
const base = {
	filePath: "src/a.ts",
	symbolName: MODULE_SYMBOL_NAME,
	findingType: "moduleNamingAndComments",
	subject: "namingAndComments",
	namingEvidence: "ordinary",
	startLine: 1,
	endLine: 3,
	focusLine: 1,
	mechanism: "Callers use several names for receipts.",
	fix: "Use receipt consistently.",
	severity: "critical",
	impact: "high",
	isOnHotPath: false,
	fixEffort: "small",
}
const others = [
	{ path: "src/a.ts", line: 2 },
	{ path: "src/a.ts", line: 3 },
]
function verified(fields: Record<string, unknown>): VerifiedInspectionFinding {
	return toVerifiedTestFinding({ inspectionKind: "quality", report: { ...base, ...fields }, snapshotFiles })
}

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
	expect(() => verified({ findingType: "unboundedQuery" })).toThrow()
	expect(() => verified({ subject: "structure" })).toThrow()
})

test("module evidence is distinct, stable across anchors and limited to medium", () => {
	// a repeated site and a site in another module are refused
	expect(() => verified({ relatedSites: [others[0], others[0]] })).toThrow()
	expect(() => verified({ relatedSites: [...others, { path: "other/c.ts", line: 1 }] })).toThrow()

	// two anchors in one module are one finding, limited to medium
	const first = verified({ relatedSites: others })
	const next = verified({ filePath: "src/b.ts", endLine: 1, namingEvidence: "contradiction" })
	expect(first.affectedSites).toBe(3)
	expect(next.severity).toBe("medium")
	expect(toUniqueInspectionFindings([first, next])).toHaveLength(1)
	expect(verified({ namingEvidence: "brokenWrittenRule", relatedSites: [others[0]] }).affectedSites).toBe(2)
	expect(() => verified({ namingEvidence: "brokenWrittenRule" })).toThrow()
})

test("a count cannot establish separate responsibilities, and a duplicate needs two real sites", () => {
	const structure = { subject: "structure", findingType: "mixedResponsibilities" }
	expect(() => verified(structure)).toThrow()
	expect(() => verified({ ...structure, responsibilities: ["billing", "Billing"] })).toThrow()
	expect(verified({ ...structure, responsibilities: ["billing", "shipping"] }).severity).toBe("high")

	// a duplicate needs a second real site
	const repeated = { subject: "duplication", findingType: "duplicateLogic" }
	expect(() => verified(repeated)).toThrow()
	expect(() => verified({ ...repeated, relatedSites: [{ path: "src/b.ts", line: 8 }] })).toThrow()
	expect(verified({ ...repeated, relatedSites: [{ path: "other/c.ts", line: 1 }] }).affectedModules).toBe(2)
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
	expect(selectedInspectionFiles.files.map((f) => f.path)).toEqual(paths.slice(0, 5))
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
		const inspectionFindingCandidates = await readQualityInspectionFindingCandidates(selection)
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
		...verified({ relatedSites: others }),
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

test("guide references stop after one local hop and digest changes beyond the preview invalidate guidance", () => {
	const files = new Map([
		...snapshotFiles,
		["AGENTS.md", "[policy](docs/style.md) [copy](docs/style.md) [external](https://example.com/a.md)"],
		["docs/style.md", `# Terms\n[more](more.md)\n${"x".repeat(3000)}`],
		["docs/more.md", "not applicable"],
	])
	const guides = readInspectionRulebook(files)
	expect(guides.map((g) => g.path)).toEqual(["AGENTS.md", "docs/style.md"])
	expect(guides[1]?.isTextTruncated).toBe(true)
	expect(guides[1]?.sections).toEqual([{ heading: "Terms", firstLine: 1, lastLine: 3 }])

	// a changed guide changes the guidance digest
	const inspectionFinding = verified({ relatedSites: others })
	const prior = currentGuidanceEvidence(files, inspectionFinding).digest
	const newer = new Map(files)
	newer.set("docs/style.md", `${files.get("docs/style.md")} updated`)
	expect(currentGuidanceEvidence(newer, inspectionFinding).digest).not.toBe(prior)
})

test("the dependency check runs even without a JS entry point", async () => {
	const inspectionFindingCandidates = await readQualityInspectionFindingCandidates(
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

test("incremental reads include unchanged copies, linked guides and workspace context", async () => {
	const source = Array.from({ length: 24 }, (_, i) => `export const value${i} = ${i}`).join("\n")
	const files = new Map([
		["a.ts", source],
		["b.ts", source],
		["other.ts", "export const unrelated=0"],
		["AGENTS.md", "[terms](docs/terms.md)"],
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

test("shared tokens carry the other path and line separately from the check observation", async () => {
	const source = Array.from({ length: 18 }, (_, i) => `const value${i} = ${i}`).join("\n")
	const inspectionFindingCandidates = await readQualityInspectionFindingCandidates(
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
