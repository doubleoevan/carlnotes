// validate each submitted range against the pinned source before deriving a finding's identity

import { MODULE_SYMBOL_NAME } from "@carlnotes/contracts/inspectionFindings"
import type { InspectionFindingType } from "@carlnotes/contracts/inspections"
import { COMPONENT_PATH_PATTERN } from "./componentFiles"
import { isMsbuildFile } from "./dotnetManifestPaths"
import { findingDecision, type InspectionDecision } from "./inspectionDecisions"
import { holdsSymbolName, toFileLines } from "./inspectionFindingFingerprint"
import type { PerformanceFindingReport } from "./inspectionFindingReports"
import type { InspectionRepositoryMapFile } from "./inspectionRepositoryMap"
import { readSymbolRanges } from "./inspectionSymbolRanges"
import { isJvmBuildFile } from "./packageManifestPaths"
import { swiftMetadataPattern, swiftProjectPattern } from "./swiftPaths"
import { type FailedRule, MAX_FINDING_RANGE_LINES, type VerificationRule } from "./verificationRules"
import { isFileFindingType } from "./verifyQualityInspectionFinding"

const MAX_REFUSAL_RANGES = 5

type Site = NonNullable<PerformanceFindingReport["supportingSites"]>[number]
type FindingLocations = {
	report: PerformanceFindingReport
	findingType: InspectionFindingType
	snapshotFiles: Map<string, string>
	mapFilesByPath?: ReadonlyMap<string, InspectionRepositoryMapFile>
}
// why a location is refused. the reason can name a private path or symbol, and the problem never does
type LocationRefusal = { reason: string; problem: VerificationRule }

/** Checks the parsed copy and returns private corrections apart from the public finding. */
export function verifyFindingLocations({
	report,
	findingType,
	snapshotFiles,
	mapFilesByPath,
}: FindingLocations): { reason: string; failedRule: FailedRule } | { corrections: InspectionDecision[] } {
	const corrections: InspectionDecision[] = []
	const sites = [report, ...(report.supportingSites ?? [])]
	// tell the locations of a report with several sites apart by the focus line
	const refuseSite = ({ reason, problem }: LocationRefusal, { focusLine }: Site) => ({
		reason,
		failedRule: sites.length > 1 ? { problem, focusLine } : problem,
	})
	for (const site of sites) {
		// apply identical range rules to the primary and supporting evidence
		const text = snapshotFiles.get(site.filePath)
		if (text === undefined) {
			return refuseSite({ reason: `the snapshot holds no file at ${site.filePath}`, problem: "unknownFile" }, site)
		}
		const fileLines = toFileLines(text)
		const isFile = site === report && isFileFindingType(findingType)
		const mapFile = isFile ? undefined : mapFilesByPath?.get(site.filePath)
		// preserve the submitted span for the size check and the decision
		const { startLine, endLine, focusLine, filePath } = site
		const rangeRefusal = toRangeRefusal({
			site,
			fileLines,
			mapFile,
			report,
			canOmitName: site === report && canOmitSymbolName(filePath, findingType),
		})
		if (rangeRefusal) {
			return refuseSite(rangeRefusal, site)
		}
		if (endLine > fileLines.length) {
			// move only the end after verifying the retained text and the original focus
			site.endLine = fileLines.length
			corrections.push(
				findingDecision(
					{ filePath, startLine, focusLine, findingType },
					"verification",
					"clamped",
					`Clamped lines ${startLine} to ${endLine} at the last source line ${site.endLine}. The cited focus and text still match.`,
				),
			)
		}
	}
	if (findingType === "moduleNamingAndComments" && report.symbolName !== MODULE_SYMBOL_NAME) {
		corrections.push(
			findingDecision(
				report,
				"verification",
				"normalized",
				"Grouped the verified naming evidence in one module under <module>.",
			),
		)
	}
	return { corrections }
}

// a naming group cites several declarations of a module. a Maven, Gradle or .NET build can decide a package's version on
// a line that names no package, such as a property. the source reader found that line
function canOmitSymbolName(filePath: string, findingType: InspectionFindingType): boolean {
	const isPackageDeclaration = findingType === "reviewPackageChange" || findingType === "replacePackage"
	const isBuildFile =
		swiftProjectPattern.test(filePath) ||
		swiftMetadataPattern.test(filePath) ||
		// Keep project settings eligible as file-level evidence.
		isJvmBuildFile(filePath) ||
		isMsbuildFile(filePath)
	return findingType === "moduleNamingAndComments" || (isPackageDeclaration && isBuildFile)
}

type Location = {
	site: Site
	fileLines: string[]
	mapFile: InspectionRepositoryMapFile | undefined
	report: PerformanceFindingReport
	canOmitName: boolean
}

function toRangeRefusal({ site, fileLines, mapFile, report, canOmitName }: Location): LocationRefusal | null {
	// never repair a reversed, oversized or displaced citation
	const { filePath, startLine, focusLine, symbolName } = site
	const submitted = `lines ${startLine} to ${site.endLine}`
	if (site.endLine < startLine) {
		return { reason: `endLine ${site.endLine} is before startLine ${startLine}`, problem: "reversedRange" }
	}
	if (site.endLine - startLine + 1 > MAX_FINDING_RANGE_LINES) {
		return { reason: `${submitted} are over the limit of ${MAX_FINDING_RANGE_LINES} lines`, problem: "rangeTooLong" }
	}
	// keep the original focus inside the surviving part of the range
	const endLine = Math.min(site.endLine, fileLines.length)
	if (startLine > endLine || focusLine < startLine || focusLine > endLine) {
		return {
			reason: `focusLine ${focusLine} is outside ${submitted} in ${filePath} (${fileLines.length} lines)`,
			problem: "focusOutsideRange",
		}
	}
	// a citation with no name must still identify real source text if its range is clipped
	if (endLine === site.endLine && canOmitName) {
		return null
	}
	// verify the cited focus against the retained text
	if (endLine < site.endLine) {
		const focus = fileLines[focusLine - 1]?.trim()
		if (!focus || (symbolName === MODULE_SYMBOL_NAME && !citesModuleText(focus, report))) {
			return {
				reason: `No matching cited text at ${filePath}:${focusLine} after clipping ${submitted}`,
				problem: "rangePastFileEnd",
			}
		}
	}
	// require the retained span to pass the original symbol checks
	const symbolRefusal = toSymbolRefusal({ filePath, startLine, endLine, focusLine, symbolName }, fileLines, mapFile)
	return symbolRefusal && endLine < site.endLine
		? { ...symbolRefusal, reason: `${filePath} has ${fileLines.length} lines. ${symbolRefusal.reason}` }
		: symbolRefusal
}

// require an actual source term when there is no named symbol to verify
function citesModuleText(focus: string, report: PerformanceFindingReport): boolean {
	// match whole identifiers in the explanation, excluding syntax shared by unrelated declarations
	const terms = new Set(focus.match(/[\p{L}_$][\p{L}\p{N}_$]*/gu))
	const cited = [report.mechanism, report.controlCheckExplanation].join(" ").match(/[\p{L}_$][\p{L}\p{N}_$]*/gu) ?? []
	return cited.some(
		(word) =>
			// Prefer a term that appears in both the report and the code.
			terms.has(word) &&
			!(
				COMPONENT_PATH_PATTERN.test(report.filePath) &&
				/^(?:template|script|style|setup|lang|each|slot|bind|component|svelte)$/.test(word)
			) &&
			!/^(?:export|default|const|let|var|function|return|async|await|class|def|func|if|else|for|from|import|the|and|this|true|false|null|pub|fn|use|mod|impl|struct|enum|actor|protocol|extension|typealias|guard|throws|rethrows|trait|mut|match|self|super|crate|abstract|alias|as|attr_(?:accessor|reader|writer)|base|begin|bool|case|catch|do|echo|elsif|end|ensure|extend|extends|final|foreach|get|global|implements|in|include|int|interface|internal|is|lock|module|namespace|new|next|nil|not|object|or|out|override|partial|php|prepend|private|protected|public|readonly|record|ref|require|require_once|require_relative|rescue|sealed|set|static|string|switch|then|throw|try|unless|until|using|virtual|void|when|where|while|yield)$/.test(
				word,
			),
	)
}

function toSymbolRefusal(
	site: Site,
	fileLines: string[],
	mapFile: InspectionRepositoryMapFile | undefined,
): LocationRefusal | null {
	// check the original symbol against the actual source range
	const { filePath, symbolName, startLine, endLine } = site
	const lines = `lines ${startLine} to ${endLine}`
	// require a mapped symbol to enclose the entire span
	if (symbolName === MODULE_SYMBOL_NAME) {
		return null
	}
	const symbolRanges = readSymbolRanges({ mapFile, symbolName })
	if (symbolRanges.some((symbolRange) => symbolRange.startLine <= startLine && endLine <= symbolRange.endLine)) {
		return null
	}

	// name the symbol's own lines so the reviewer can correct the range
	if (symbolRanges.length) {
		const symbolLines = symbolRanges
			.slice(0, MAX_REFUSAL_RANGES)
			.map((symbolRange) => `lines ${symbolRange.startLine} to ${symbolRange.endLine}`)
			.join(" or ")
		return {
			reason: `${lines} are not inside ${symbolName}, which is ${symbolLines} of ${filePath}`,
			problem: "symbolRange",
		}
	}

	// require an unmapped name to occur as a whole word
	const rangeText = fileLines.slice(startLine - 1, endLine).join("\n")
	if (!holdsSymbolName({ text: rangeText, symbolName })) {
		return {
			reason: `the last segment of ${symbolName} appears nowhere in ${lines} of ${filePath}`,
			problem: "symbolOutsideRange",
		}
	}
	return null
}
