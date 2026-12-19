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
