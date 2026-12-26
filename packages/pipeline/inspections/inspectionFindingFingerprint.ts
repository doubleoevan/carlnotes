// an Inspection Finding's identity across Inspections: its fingerprint, the symbol's lines that its stored hash and its
// recheck read, and the match that treats a report under a longer or shorter name of one stored symbol as that stored
// row. pure functions with no model
import type { InspectionKind } from "@carlnotes/contracts/enums"
import { type LineRange, MODULE_SYMBOL_NAME } from "@carlnotes/contracts/inspectionFindings"
import type { InspectionFindingType } from "@carlnotes/contracts/inspections"

// a file of at most this many lines is read whole, and the windows of a longer file are cut at this many lines
const SYMBOL_LINES_LIMIT = 600

// each window holds the 50 lines before a line with the name, that line, and the 49 lines after it: 100 lines
const WINDOW_LINES_BEFORE = 50
const WINDOW_LINES_AFTER = 49

// the separators between a symbol name's segments: a dot, two colons, a hash, or the arrow and the backslash of PHP
const SYMBOL_SEGMENT_SEPARATOR = /\.|::|#|->|\\/

// what a fingerprint is of
export type InspectionFindingFingerprintParts = {
	inspectionKind: InspectionKind
	filePath: string
	symbolName: string
	findingType: InspectionFindingType
}

// what the match reads of a stored row or a report
export type InspectionFindingIdentity = Omit<InspectionFindingFingerprintParts, "inspectionKind"> & {
	fingerprint: string
	startLine?: number
	endLine?: number
	rolloutWorkerSites?: { path: string; line: number; symbolName?: string }[]
}

// a Topic's stored rows and a pass's reports
export type MatchStoredInspectionFindingsOptions<Report extends InspectionFindingIdentity> = {
	storedFindings: InspectionFindingIdentity[]
	onlyRollouts?: boolean
	reports: Report[]
}

// a text and the symbol name to look for in it
export type HoldsSymbolNameOptions = { text: string; symbolName: string }

// a file's text, and the symbol name and reported range of a finding in it
export type ReadSymbolLinesOptions = LineRange & { fileText: string; symbolName: string }

// the symbol's lines: the line ranges read in file order, their text joined by newlines, and whether the read was cut
export type SymbolLines = { ranges: LineRange[]; text: string; isCut: boolean }

/**
 * Returns a finding's fingerprint: the sha256 of its inspection kind, file path, full symbol name, and finding type.
 */
export function toInspectionFindingFingerprint({
	inspectionKind,
	filePath,
	symbolName,
	findingType,
}: InspectionFindingFingerprintParts): string {
	// Preserve the original hash inputs so existing dismissals and history still match.
	const stableFindingType =
		findingType === "adoptPackageFeature" ? "adopt" : findingType === "replacePackage" ? "replace" : findingType
	return toSha256Hex([inspectionKind, filePath, symbolName, stableFindingType].join("\n"))
}

/**
 * Returns the reports with each one that no stored fingerprint holds, but that names one stored symbol under a longer or
 * shorter name, given that stored row's fingerprint and symbol name.
 */
export function matchStoredInspectionFindings<Report extends InspectionFindingIdentity>({
	storedFindings,
	onlyRollouts,
	reports,
}: MatchStoredInspectionFindingsOptions<Report>): Report[] {
	// look each report up by the fingerprints already stored
	const storedFingerprints = new Set(storedFindings.map((storedFinding) => storedFinding.fingerprint))
	// Resolve exact identities and unique rollout citations before considering symbol aliases.
	const rolloutMatches = new Map<Report, string>()
	const claimedFingerprints = new Set<string>()
	for (const report of reports) {
		if (report.findingType !== "deployInterruptsLongWork" || storedFingerprints.has(report.fingerprint)) {
			continue
		}
		// A release can replace its worker as the primary citation without creating another finding.
		const prior = matchRolloutHistory(report, storedFindings, reports)
		if (prior) {
			rolloutMatches.set(report, prior.fingerprint)
			claimedFingerprints.add(prior.fingerprint)
		}
	}

	return reports.map((report) => {
		// Tech Stack action links reference the exact fingerprint saved during verification.
		if (
			report.findingType === "adopt" ||
			report.findingType === "replace" ||
			report.findingType === "adoptPackageFeature" ||
			report.findingType === "replacePackage" ||
			report.findingType === "reviewPackageChange" ||
			storedFingerprints.has(report.fingerprint)
		) {
			// the report as it is, with its own fingerprint
			return report
		}

		// Keep competing reports distinct even if a worker symbol changed names.
		const rolloutFingerprint = rolloutMatches.get(report)
		if (rolloutFingerprint) {
			return { ...report, fingerprint: rolloutFingerprint }
		}
		// skip symbol guesses during fallback publication
		if (onlyRollouts) {
			return report
		}
		// the stored rows and the reports of the report's file and finding type that share its last segment
		const groupStoredFindings = storedFindings.filter((storedFinding) => isSameSymbolGroup(storedFinding, report))
		const groupReports = reports.filter((groupReport) => isSameSymbolGroup(groupReport, report))

		// a group with more than one stored row or report has no match
		const [storedFinding] = groupStoredFindings
		if (groupStoredFindings.length !== 1 || groupReports.length !== 1 || !storedFinding) {
			return report
		}

		// the one stored row is the report's if one name is the end of the other
		if (
			claimedFingerprints.has(storedFinding.fingerprint) ||
			!isNameEndOfOther(storedFinding.symbolName, report.symbolName)
		) {
			return report
		}
		// use the historical name only for the unclaimed symbol
		return { ...report, fingerprint: storedFinding.fingerprint, symbolName: storedFinding.symbolName }
	})
}

// Reuse an exact relocated site first, then a uniquely cited worker.
function matchRolloutHistory(
	report: InspectionFindingIdentity,
	stored: InspectionFindingIdentity[],
	reports: InspectionFindingIdentity[],
): InspectionFindingIdentity | undefined {
	// A previous publication may have moved the primary site while preserving the worker's fingerprint.
	const sameSite = (candidate: InspectionFindingIdentity, prior: InspectionFindingIdentity): boolean =>
		candidate.findingType === prior.findingType &&
		candidate.filePath === prior.filePath &&
		candidate.symbolName === prior.symbolName
	const relocated = stored.filter((prior) => sameSite(report, prior))

	// Restrict cross-file matches to a worker line verified when the report was accepted.
	const cites = (candidate: InspectionFindingIdentity, storedFinding: InspectionFindingIdentity): boolean =>
		candidate.findingType === storedFinding.findingType &&
		candidate.filePath !== storedFinding.filePath &&
		Boolean(
			candidate.rolloutWorkerSites?.some(
				(site) =>
					// require the verified worker name and path as well as the range.
					site.path === storedFinding.filePath &&
					site.symbolName === storedFinding.symbolName &&
					site.line >= (storedFinding.startLine ?? Infinity) &&
					site.line <= (storedFinding.endLine ?? storedFinding.startLine ?? 0),
			),
		)
	const matches = relocated.length ? relocated : stored.filter((storedFinding) => cites(report, storedFinding))
	const [prior] = matches
	// leave ambiguous or already claimed worker locations alone
	if (
		!prior ||
		matches.length !== 1 ||
		reports.some(
			(other) =>
				other !== report &&
				(other.fingerprint === prior.fingerprint ||
					sameSite(other, prior) ||
					(!relocated.length && cites(other, prior))),
		)
	) {
		return
	}
	// retain the historical identity
	return prior
}

/**
 * Returns the symbol's lines that a stored hash and a recheck read: the whole file up to 600 lines, or else 100 lines
 * around each line that holds the symbol name's last segment as a whole word, cut at 600 lines. A `<module>` finding's
 * lines are its reported range, clipped to the file.
 */
export function readSymbolLines({ fileText, symbolName, startLine, endLine }: ReadSymbolLinesOptions): SymbolLines {
	const fileLines = toFileLines(fileText)

	// a top-level finding reads its reported range, clipped to the file
	if (symbolName === MODULE_SYMBOL_NAME) {
		const clippedEndLine = Math.min(endLine, fileLines.length)
		const ranges = startLine <= clippedEndLine ? [{ startLine, endLine: clippedEndLine }] : []
		return toSymbolLines({ fileLines, ranges, isCut: false })
	}

	// a short file reads whole
	if (fileLines.length <= SYMBOL_LINES_LIMIT) {
		const ranges = fileLines.length > 0 ? [{ startLine: 1, endLine: fileLines.length }] : []
		return toSymbolLines({ fileLines, ranges, isCut: false })
	}

	// a long file reads the windows around each line with the name, cut at the limit
	const windows = toNameWindows({ fileLines, symbolName })
	return toSymbolLines({ fileLines, ...cutRanges(windows) })
}

/**
 * Returns the hash of a finding's symbol's lines, which a stored row keeps as last seen.
 */
export function toSymbolLinesHash(symbolLines: SymbolLines): string {
	return toSha256Hex(symbolLines.text)
}

/**
 * Checks whether a text holds a symbol name's last segment as a whole word, with no identifier character beside it.
 */
export function holdsSymbolName({ text, symbolName }: HoldsSymbolNameOptions): boolean {
	return toWholeWordPattern(symbolName).test(text)
}

/**
 * Returns a file's lines, with no empty line after a final newline.
 */
export function toFileLines(fileText: string): string[] {
	const fileLines = fileText.split(/\r?\n/)
	return fileLines.at(-1) === "" ? fileLines.slice(0, -1) : fileLines
}

// the sha256 of a text as hex
function toSha256Hex(text: string): string {
	return new Bun.CryptoHasher("sha256").update(text).digest("hex")
}

// a symbol name's segments. a separator at the start of a name, as in `#total`, has no segment in front
function toSymbolSegments(symbolName: string): string[] {
	const [firstSegment = "", ...otherSegments] = symbolName.split(SYMBOL_SEGMENT_SEPARATOR)
	return firstSegment || !otherSegments.length ? [firstSegment, ...otherSegments] : otherSegments
}

// a symbol name's last segment, as `listOrders` of `OrderService.listOrders`
function toSymbolLastSegment(symbolName: string): string {
	return toSymbolSegments(symbolName).at(-1) ?? symbolName
}

// check that two findings name one file and finding type and share the last segment of their symbol names
function isSameSymbolGroup(
	inspectionFinding: InspectionFindingIdentity,
	otherFinding: InspectionFindingIdentity,
): boolean {
	return (
		inspectionFinding.filePath === otherFinding.filePath &&
		inspectionFinding.findingType === otherFinding.findingType &&
		toSymbolLastSegment(inspectionFinding.symbolName) === toSymbolLastSegment(otherFinding.symbolName)
	)
}

// check that the shorter name's segments are the last segments of the longer name
function isNameEndOfOther(symbolName: string, otherSymbolName: string): boolean {
	// order the two names by their segment counts
	const symbolSegments = toSymbolSegments(symbolName)
	const otherSegments = toSymbolSegments(otherSymbolName)
	const [shorterSegments, longerSegments] =
		symbolSegments.length <= otherSegments.length ? [symbolSegments, otherSegments] : [otherSegments, symbolSegments]

	// compare the shorter name with the end of the longer one
	const offset = longerSegments.length - shorterSegments.length
	return shorterSegments.every((segment, i) => segment === longerSegments[offset + i])
}

// a pattern of the last segment with no identifier character on either side
function toWholeWordPattern(symbolName: string): RegExp {
	const escapedSegment = RegExp.escape(toSymbolLastSegment(symbolName))
	return new RegExp(`(?<![A-Za-z0-9_$])${escapedSegment}(?![A-Za-z0-9_$])`)
}

// the window around each line that holds the name, in file order, with windows that touch merged into one
function toNameWindows({ fileLines, symbolName }: { fileLines: string[]; symbolName: string }): LineRange[] {
	const wholeWordPattern = toWholeWordPattern(symbolName)
	const windows: LineRange[] = []
	for (const [i, fileLine] of fileLines.entries()) {
		if (!wholeWordPattern.test(fileLine)) {
			continue
		}

		// the window of this line, clipped to the file
		const lineNumber = i + 1
		const startLine = Math.max(1, lineNumber - WINDOW_LINES_BEFORE)
		const endLine = Math.min(fileLines.length, lineNumber + WINDOW_LINES_AFTER)

		// merge a window that overlaps or touches the one before it
		const previousWindow = windows.at(-1)
		if (previousWindow && startLine <= previousWindow.endLine + 1) {
			previousWindow.endLine = endLine
			continue
		}
		windows.push({ startLine, endLine })
	}

	return windows
}

// the windows in file order up to the limit, with the window that passes it cut short
function cutRanges(windows: LineRange[]): { ranges: LineRange[]; isCut: boolean } {
	const ranges: LineRange[] = []
	let lineCount = 0
	for (const window of windows) {
		// a window that fits is kept whole
		const linesLeft = SYMBOL_LINES_LIMIT - lineCount
		const windowLineCount = window.endLine - window.startLine + 1
		if (windowLineCount <= linesLeft) {
			ranges.push(window)
			lineCount += windowLineCount
			continue
		}

		// the window that passes the limit keeps the lines left, and the read is cut
		if (linesLeft > 0) {
			ranges.push({ startLine: window.startLine, endLine: window.startLine + linesLeft - 1 })
		}
		return { ranges, isCut: true }
	}
	return { ranges, isCut: false }
}

// the text of the ranges' lines, joined by newlines
function toSymbolLines({
	fileLines,
	ranges,
	isCut,
}: {
	fileLines: string[]
	ranges: LineRange[]
	isCut: boolean
}): SymbolLines {
	const rangeLines = ranges.flatMap((range) => fileLines.slice(range.startLine - 1, range.endLine))
	return { ranges, text: rangeLines.join("\n"), isCut }
}
