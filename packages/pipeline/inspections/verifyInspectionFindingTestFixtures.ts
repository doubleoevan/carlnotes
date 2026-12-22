// the verification tests' shared reports and snapshots. one report passes every check.
// a mapped file has two classes that each declare listOrders. a Quality report covers a module of three exports
import { MODULE_SYMBOL_NAME } from "@carlnotes/contracts/inspectionFindings"
import { toVerifiedTestFinding } from "./repositoryReaderTestFixtures"
import { type VerifiedInspectionFinding, verifyInspectionFinding } from "./verifyInspectionFinding"

// a report that passes every check
export const REPORT = {
	filePath: "src/orders.ts",
	symbolName: "OrderService.listOrders",
	findingType: "nPlusOneQuery",
	startLine: 40,
	endLine: 62,
	focusLine: 51,
	mechanism: "Each order loads its customer with one query inside the loop.",
	fix: "Load every customer of the page in one query before the loop.",
	impact: "high",
	severity: "critical",
	isOnHotPath: true,
	subject: "databaseQueries",
	fixEffort: "small",
}

// two classes that each declare listOrders, on lines 38 to 64 with a doc comment and on lines 70 to 74
const mappedLines = Array.from({ length: 80 }, () => "")
mappedLines[36] = "export class OrderService {"
mappedLines[37] = "\t/** Lists the orders of a page. */"
mappedLines[38] = "\tasync listOrders() {"
mappedLines[49] = "\t\treturn db.each(readPage)"
mappedLines[63] = "\t}"
mappedLines[64] = "}"

// the second class
mappedLines[68] = "class ArchiveService {"
mappedLines[69] = "\tlistOrders() {"
mappedLines[73] = "\t}"
mappedLines[74] = "}"

// the snapshot of the mapped file
export const MAPPED_SNAPSHOT_FILES = new Map([["src/orders.ts", mappedLines.join("\n")]])

// a module of three exports and two files with the same line
export const QUALITY_SNAPSHOT_FILES = new Map([
	["src/a.ts", "export const x=1\nexport const y=2\nexport const z=3"],
	["src/b.ts", "export const copy=1"],
	["other/c.ts", "export const copy=1"],
])
// a Naming and comments report that groups ordinary evidence in one module
const QUALITY_REPORT = {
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
// the module's other two lines
export const QUALITY_RELATED_SITES = [
	{ path: "src/a.ts", line: 2 },
	{ path: "src/a.ts", line: 3 },
]
/**
 * Verifies the Quality report with the given fields replacing its own. Throws an error if the report is refused.
 */
export function toVerifiedQualityFinding(findingFields: Record<string, unknown>): VerifiedInspectionFinding {
	return toVerifiedTestFinding({
		inspectionKind: "quality",
		report: { ...QUALITY_REPORT, ...findingFields },
		snapshotFiles: QUALITY_SNAPSHOT_FILES,
	})
}

// Keep the top-level read on line 5 separate from the method on line 45.
export const ORDERS_FILE_LINES = Array.from({ length: 300 }, (_, i) => `const value${i + 1} = ${i + 1}`)
ORDERS_FILE_LINES[4] = "const template = readFileSync('page.html')"
ORDERS_FILE_LINES[44] = "async listOrders() {"

// Include the final newline when checking the physical end of the file.
export const SNAPSHOT_FILES = new Map([["src/orders.ts", `${ORDERS_FILE_LINES.join("\n")}\n`]])

// Allow tests to supply a shorter snapshot without changing the shared evidence.
export function verifyPerformanceReport(
	report: Record<string, unknown>,
	snapshotFiles: Map<string, string> = SNAPSHOT_FILES,
): ReturnType<typeof verifyInspectionFinding> {
	return verifyInspectionFinding({ inspectionKind: "performance", report, snapshotFiles })
}
