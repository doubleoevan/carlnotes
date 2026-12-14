// fingerprint tests: one fingerprint for each symbol name, the match of a longer or shorter name of one stored symbol,
// and the symbol's lines of a short file, a long file, a cut read, and top-level code
import { describe, expect, test } from "bun:test"
import { MODULE_SYMBOL_NAME } from "@carlnotes/contracts/inspectionFindings"
import {
	type InspectionFindingIdentity,
	matchStoredInspectionFindings,
	readSymbolLines,
	toInspectionFindingFingerprint,
	toSymbolLinesHash,
} from "./inspectionFindingFingerprint"

// the file of the match tests
const FILE_PATH = "src/orders.py"

// a file of numbered lines that hold no symbol name, with the given lines replaced
function toFileText(lineCount: number, namedLines: Record<number, string> = {}): string {
	const fileLines = Array.from({ length: lineCount }, (_, i) => namedLines[i + 1] ?? `value${i + 1} = ${i + 1}`)
	return `${fileLines.join("\n")}\n`
}

// a stored row or a report of the query in a loop in one symbol of the match tests' file
function toIdentity(symbolName: string): InspectionFindingIdentity {
	const fingerprintParts = { filePath: FILE_PATH, symbolName, findingType: "nPlusOneQuery" } as const
	const fingerprint = toInspectionFindingFingerprint({ inspectionKind: "performance", ...fingerprintParts })
	return { ...fingerprintParts, fingerprint }
}

describe("the fingerprint and the match", () => {
	// a method named with and without its class is two fingerprints and one stored row
	test("matches a report under a shorter name to the stored row", () => {
		const storedFinding = toIdentity("OrderService.listOrders")
		const report = toIdentity("listOrders")
		expect(report.fingerprint).not.toBe(storedFinding.fingerprint)

		// the report takes the stored row's fingerprint and symbol name
		const [matchedReport] = matchStoredInspectionFindings({ storedFindings: [storedFinding], reports: [report] })
		expect(matchedReport).toEqual(storedFinding)
	})

	// a longer name of the stored symbol is matched the same way
	test("matches a report under a longer name to the stored row", () => {
		const storedFinding = toIdentity("listOrders")
		const reports = [toIdentity("OrderService.listOrders")]
		expect(matchStoredInspectionFindings({ storedFindings: [storedFinding], reports })).toEqual([storedFinding])
	})

	// two classes' methods of one name are two findings, because neither name is the end of the other
	test("keeps two classes' methods of one name apart", () => {
		const storedFinding = toIdentity("OrderViewSet.get_queryset")
		const report = toIdentity("CustomerViewSet.get_queryset")
		expect(report.fingerprint).not.toBe(storedFinding.fingerprint)
		expect(matchStoredInspectionFindings({ storedFindings: [storedFinding], reports: [report] })).toEqual([report])
	})

	// two stored rows that share the last segment leave the report new
	test("leaves a report new if two stored rows share its last segment", () => {
		const storedFindings = [toIdentity("OrderViewSet.get_queryset"), toIdentity("CustomerViewSet.get_queryset")]
		const report = toIdentity("get_queryset")
		expect(matchStoredInspectionFindings({ storedFindings, reports: [report] })).toEqual([report])
	})

	// a report of the stored fingerprint and a second report under the shorter name are two reports of the group
	test("leaves a report new if two reports share its last segment", () => {
		const storedFinding = toIdentity("OrderService.listOrders")
		const reports = [storedFinding, toIdentity("listOrders")]
		expect(matchStoredInspectionFindings({ storedFindings: [storedFinding], reports })).toEqual(reports)
	})

	// another file or another finding type is never the stored row
	test("matches only within one file and finding type", () => {
		const storedFinding = toIdentity("OrderService.listOrders")
		const otherFileReport = { ...toIdentity("listOrders"), filePath: "src/customers.py" }
		const otherTypeReport = { ...toIdentity("listOrders"), findingType: "unboundedQuery" as const }
		const reports = [otherFileReport, otherTypeReport]
		expect(matchStoredInspectionFindings({ storedFindings: [storedFinding], reports })).toEqual(reports)
	})
})

describe("the symbol's lines", () => {
	// a file of at most 600 lines is read whole
	test("reads a file of 300 lines whole", () => {
		const fileText = toFileText(300, { 45: "def listOrders(self):" })
		const symbolLines = readSymbolLines({ fileText, symbolName: "OrderService.listOrders", startLine: 40, endLine: 62 })
		expect(symbolLines).toEqual({ ranges: [{ startLine: 1, endLine: 300 }], text: fileText.trimEnd(), isCut: false })
	})

	// a long file reads 100 lines around each line with the whole word, and a longer name adds no lines
	test("reads 100 lines around each line of a long file with the whole word", () => {
		const namedLines = { 400: "def listOrders(self):", 900: "def listOrdersByDay(self):", 1500: "self.listOrders()" }
		const fileText = toFileText(2_000, namedLines)
		const symbolLines = readSymbolLines({
			fileText,
			symbolName: "OrderService.listOrders",
			startLine: 400,
			endLine: 420,
		})

		// two windows of 100 lines, uncut
		const expectedRanges = [
			{ startLine: 350, endLine: 449 },
			{ startLine: 1_450, endLine: 1_549 },
		]
		expect(symbolLines.ranges).toEqual(expectedRanges)
		expect(symbolLines.isCut).toBe(false)

		// the text is those 200 lines in file order
		const fileLines = fileText.split("\n")
		const expectedLines = [...fileLines.slice(349, 449), ...fileLines.slice(1_449, 1_549)]
		expect(symbolLines.text).toBe(expectedLines.join("\n"))
	})

	// windows that overlap are merged into one
	test("merges windows that overlap", () => {
		const fileText = toFileText(2_000, { 400: "def listOrders(self):", 430: "self.listOrders()" })
		const symbolLines = readSymbolLines({ fileText, symbolName: "listOrders", startLine: 400, endLine: 410 })
		expect(symbolLines.ranges).toEqual([{ startLine: 350, endLine: 479 }])
	})

	// a name on 40 lines far apart is cut at 600 lines and marked
	test("cuts a read over 600 lines and marks it", () => {
		const namedLines = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [(i + 1) * 120, "x = cache.get(key)"]))
		const fileText = toFileText(5_000, namedLines)
		const symbolLines = readSymbolLines({ fileText, symbolName: "OrderCache.get", startLine: 120, endLine: 130 })

		// six whole windows are kept, and the read is cut
		expect(symbolLines.text.split("\n")).toHaveLength(600)
		expect(symbolLines.ranges).toHaveLength(6)
		expect(symbolLines.isCut).toBe(true)
	})

	// top-level code reads its reported range, clipped to the file
	test("reads a top-level finding's reported range", () => {
		const fileText = toFileText(80)
		const symbolLines = readSymbolLines({ fileText, symbolName: MODULE_SYMBOL_NAME, startLine: 3, endLine: 9 })
		expect(symbolLines.ranges).toEqual([{ startLine: 3, endLine: 9 }])
		expect(readSymbolLines({ fileText, symbolName: MODULE_SYMBOL_NAME, startLine: 70, endLine: 95 }).ranges).toEqual([
			{ startLine: 70, endLine: 80 },
		])
	})

	// the hash is of the text alone, so the same lines give the same hash
	test("hashes the same lines the same way", () => {
		const fileText = toFileText(300, { 45: "def listOrders(self):" })
		const symbolLines = readSymbolLines({ fileText, symbolName: "listOrders", startLine: 40, endLine: 62 })
		const movedSymbolLines = readSymbolLines({ fileText, symbolName: "listOrders", startLine: 50, endLine: 72 })
		expect(toSymbolLinesHash(movedSymbolLines)).toBe(toSymbolLinesHash(symbolLines))
	})
})
