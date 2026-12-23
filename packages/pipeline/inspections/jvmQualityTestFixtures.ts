// run the Quality checks on Java and Kotlin files whose read a test writes by hand in the shape that the source reader
// returns
import type { SourceReaderFile } from "@carlnotes/contracts/sourceReader"
import type { InspectionFindingCandidate } from "./inspectionStaticChecks"
import { runTestQualityChecks, toTestSourceRead, toTestSourceReaderFile } from "./sourceReadTestFixtures"

export type QualityLead = InspectionFindingCandidate<"quality">
export type MapFields = NonNullable<Parameters<typeof toTestSourceReaderFile>[1]>
export type ReadFields = Omit<Parameters<typeof toTestSourceRead>[0], "files">
type SourceText = { openingLines: string[]; closingLines?: string[]; lineCount: number }

// the folders of the billing module's Kotlin package and of the orders module's Java package
export const BILLING_FOLDER = "billing/src/main/kotlin/com/acme/billing"
export const ORDERS_FOLDER = "orders/src/main/java/com/acme/orders"

/**
 * Finds the Quality leads of a snapshot with the map entries that a test writes by hand.
 */
export function findQualityLeads(
	files: Map<string, string>,
	mapFieldsByPath: Record<string, MapFields>,
	readFields: ReadFields = {},
): Promise<QualityLead[]> {
	// write the entry of each named file that the snapshot holds, with the size of the file's text
	const sourceFiles = Object.entries(mapFieldsByPath)
		.filter(([filePath]) => files.has(filePath))
		.map(([filePath, mapFields]) => {
			const fileText = files.get(filePath) ?? ""
			const fileSize = { bytes: Buffer.byteLength(fileText), lines: fileText.split("\n").length }
			return toTestSourceReaderFile(filePath, { ...fileSize, ...mapFields })
		})

	// run the checks on the read that the pipeline joins from the entries
	return runTestQualityChecks(files, toTestSourceRead({ files: sourceFiles, ...readFields }))
}

/**
 * Returns one line for a lead with its check, its place and what the check saw.
 */
export function toLeadText({ checkName, path, line, checkObservation }: QualityLead): string {
	return `${checkName} ${path}:${line} ${checkObservation}`
}

/**
 * Returns a source text of an exact number of lines, with blank lines between the opening and the closing lines.
 */
export function toSourceText({ openingLines, closingLines = [], lineCount }: SourceText): string {
	// the duplicate search matches no blank line
	const blankLines = Array.from({ length: lineCount - openingLines.length - closingLines.length }, () => "")
	return [...openingLines, ...blankLines, ...closingLines].join("\n")
}

/**
 * Returns a top-level declaration that another file can use.
 */
export function toDeclaredSymbol(
	symbolName: string,
	symbolKind: SourceReaderFile["symbols"][number]["kind"],
	line: number,
): SourceReaderFile["symbols"][number] {
	return { name: symbolName, kind: symbolKind, line, endLine: line, exported: true }
}
