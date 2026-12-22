// the Quality verification tests cover a naming group's evidence, separate responsibilities, two copies of a duplicate
// and a finding of the whole file stored under the module symbol, no matter which symbol drew attention to the file
import { expect, test } from "bun:test"
import { MODULE_SYMBOL_NAME } from "@carlnotes/contracts/inspectionFindings"
import { readTestSource } from "./sourceReadTestFixtures"
import { toUniqueInspectionFindings, verifyInspectionFinding } from "./verifyInspectionFinding"
import {
	MAPPED_SNAPSHOT_FILES,
	QUALITY_RELATED_SITES,
	REPORT,
	toVerifiedQualityFinding,
} from "./verifyInspectionFindingTestFixtures"

test("a finding of the whole file is not held to the symbol that drew attention", () => {
	const { map } = readTestSource(MAPPED_SNAPSHOT_FILES, "quality")
	const verification = verifyInspectionFinding({
		inspectionKind: "quality",
		report: {
			...REPORT,
			findingType: "mixedResponsibilities",
			subject: "structure",
			startLine: 37,
			endLine: 75,
			focusLine: 39,
			responsibilities: ["list orders", "archive orders"],
		},
		snapshotFiles: MAPPED_SNAPSHOT_FILES,
		mapFilesByPath: new Map(map.files.map((mapFile) => [mapFile.path, mapFile])),
	})
	expect(verification).toMatchObject({ status: "verified", inspectionFinding: { symbolName: MODULE_SYMBOL_NAME } })
})

test("module evidence is distinct, stable across anchors and limited to medium", () => {
	// a repeated site and a site in another module are refused
	expect(() =>
		toVerifiedQualityFinding({ relatedSites: [QUALITY_RELATED_SITES[0], QUALITY_RELATED_SITES[0]] }),
	).toThrow()
	expect(() =>
		toVerifiedQualityFinding({ relatedSites: [...QUALITY_RELATED_SITES, { path: "other/c.ts", line: 1 }] }),
	).toThrow()

	// two anchors in one module are one finding, limited to medium
	const first = toVerifiedQualityFinding({ relatedSites: QUALITY_RELATED_SITES })
	const next = toVerifiedQualityFinding({ filePath: "src/b.ts", endLine: 1, namingEvidence: "contradiction" })
	expect(first.affectedSites).toBe(3)
	expect(next.severity).toBe("medium")
	expect(toUniqueInspectionFindings([first, next])).toHaveLength(1)
	expect(
		toVerifiedQualityFinding({ namingEvidence: "brokenWrittenRule", relatedSites: [QUALITY_RELATED_SITES[0]] })
			.affectedSites,
	).toBe(2)
	expect(() => toVerifiedQualityFinding({ namingEvidence: "brokenWrittenRule" })).toThrow()
})

test("a count cannot establish separate responsibilities, and a duplicate needs two real sites", () => {
	const structure = { subject: "structure", findingType: "mixedResponsibilities" }
	expect(() => toVerifiedQualityFinding(structure)).toThrow()
	expect(() => toVerifiedQualityFinding({ ...structure, responsibilities: ["billing", "Billing"] })).toThrow()
	expect(toVerifiedQualityFinding({ ...structure, responsibilities: ["billing", "shipping"] }).severity).toBe("high")

	// a duplicate needs a second real site
	const repeated = { subject: "duplication", findingType: "duplicateLogic" }
	expect(() => toVerifiedQualityFinding(repeated)).toThrow()
	expect(() => toVerifiedQualityFinding({ ...repeated, relatedSites: [{ path: "src/b.ts", line: 8 }] })).toThrow()
	expect(
		toVerifiedQualityFinding({ ...repeated, relatedSites: [{ path: "other/c.ts", line: 1 }] }).affectedModules,
	).toBe(2)
})

test("group the receipt exports even when the primary names one of three mapped functions", () => {
	// verify a citation spanning all three declarations against the source reader's ranges
	const filePath = "vocabulary/receipt.ts"
	const snapshotFiles = new Map([
		[
			filePath,
			[
				"export function getData(receipt: {amount:number}) { return receipt.amount }",
				"export function handle(receipt: {paid:boolean}) { return receipt.paid }",
				"export function processBill(receipt: {id:string}) { return receipt.id }",
			].join("\n"),
		],
	])
	const { map } = readTestSource(snapshotFiles, "quality")
	const mapFilesByPath = new Map(map.files.map((file) => [file.path, file]))
	// keep the original site threshold and the same module identity for every spelling
	const report = {
		...REPORT,
		filePath,
		symbolName: "processBill",
		findingType: "moduleNamingAndComments",
		subject: "namingAndComments",
		startLine: 1,
		focusLine: 3,
		endLine: 3,
		namingEvidence: "ordinary",
		relatedSites: [
			{ path: filePath, line: 1 },
			{ path: filePath, line: 2 },
		],
	}
	function verify(symbolName: string, endLine: number): ReturnType<typeof verifyInspectionFinding> {
		return verifyInspectionFinding({
			inspectionKind: "quality",
			report: { ...report, symbolName, endLine },
			snapshotFiles,
			mapFilesByPath,
		})
	}
	const canonical = verify(MODULE_SYMBOL_NAME, 3)
	if (canonical.status !== "verified") {
		throw Error(canonical.reason)
	}
	// accept the mapped name with or without the trailing overrun
	for (const endLine of [3, 4]) {
		expect(verify("processBill", endLine)).toMatchObject({
			status: "verified",
			inspectionFinding: canonical.inspectionFinding,
			corrections: expect.arrayContaining([expect.objectContaining({ outcome: "normalized" })]),
		})
	}
})

test("explain each missing condition in the naming evidence", () => {
	// preserve the distinct site thresholds after normalizing the symbol
	const repeated = [QUALITY_RELATED_SITES[0], QUALITY_RELATED_SITES[0]]
	expect(() => toVerifiedQualityFinding({ symbolName: "x", relatedSites: repeated })).toThrow(
		"ordinary requires 3 distinct cited lines in module src. Found 2, missing 1",
	)
	expect(() => toVerifiedQualityFinding({ namingEvidence: "brokenWrittenRule" })).toThrow(
		"brokenWrittenRule requires 2",
	)
	expect(() => toVerifiedQualityFinding({ namingEvidence: undefined })).toThrow("Missing namingEvidence")
	// identify each invalid path or line
	expect(() =>
		toVerifiedQualityFinding({ relatedSites: [...QUALITY_RELATED_SITES, { path: "other/c.ts", line: 1 }] }),
	).toThrow("outside module src: other/c.ts")
	expect(() => toVerifiedQualityFinding({ relatedSites: [{ path: "src/b.ts", line: 10 }] })).toThrow("src/b.ts:10")
})
