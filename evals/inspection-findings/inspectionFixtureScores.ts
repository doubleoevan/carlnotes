// a finding pass's findings scored against a fixture's labels
import { MODULE_SYMBOL_NAME } from "@carlnotes/contracts/inspectionFindings"
import {
	holdsSymbolName,
	matchStoredInspectionFindings,
} from "@carlnotes/pipeline/inspections/inspectionFindingFingerprint"
import type { VerifiedInspectionFinding } from "@carlnotes/pipeline/inspections/verifyInspectionFinding"
import type { InspectionFixtureLabels, LabelledSymbol } from "./inspectionFixtures"

// a finding as the report names it
type FindingLine = Pick<VerifiedInspectionFinding, "filePath" | "symbolName" | "findingType" | "mechanism">

// one fixture's score: each label found, missed or flagged, the left-out findings and the unlabelled findings.
// a person reads and labels each unlabelled finding before the score is recorded
export type InspectionFixtureScore = {
	// each label by its file and symbol
	foundSymbols: string[]
	missedSymbols: string[]
	flaggedCleanSymbols: string[]
	// the findings that no clean label names, first outside the picked modules and then inside them
	leftOutFindings: FindingLine[]
	unlabelledFindings: FindingLine[]
	// findings on a symbol that another kind's labels plant. these findings count neither for nor against this kind
	otherKindFindings: FindingLine[]
	// each found planted issue whose fix effort differs from its label's, with the labelled and reported efforts
	fixEffortMisses: string[]
	// one unit for each labelled symbol
	passedUnitCount: number
	unitCount: number
}

/**
 * Scores a pass's findings against a fixture's labels.
 */
export function scoreInspectionFindings(
	labels: InspectionFixtureLabels,
	reportedInspectionFindings: VerifiedInspectionFinding[],
): InspectionFixtureScore {
	// match a report of a method with or without its class to the label that names both, as a later Inspection matches
	// the report to a stored row. a label with a bare name is found by its exact fingerprint alone
	const inspectionFindings = matchStoredInspectionFindings({
		storedFindings: labels.plantedFindings.filter(({ symbolName }) => symbolName.includes(".")),
		reports: toLabelledFindings(labels, reportedInspectionFindings),
	})

	// the planted issues found by fingerprint and the findings that match the planted issues
	const matchedInspectionFindings = new Set<VerifiedInspectionFinding>()
	const foundPlantedFindings = labels.plantedFindings.filter((planted) => {
		// look for the matching planted fingerprint
		const matchingInspectionFinding = inspectionFindings.find(
			(inspectionFinding) =>
				inspectionFinding.fingerprint === planted.fingerprint &&
				(!planted.subject ||
					// verify the finding identity if a subject is specified
					(inspectionFinding.findingType === planted.findingType &&
						inspectionFinding.subject === planted.subject &&
						inspectionFinding.filePath === planted.filePath &&
						inspectionFinding.symbolName === planted.symbolName)) &&
				(!planted.focusLine || inspectionFinding.focusLine === planted.focusLine),
		)
		if (matchingInspectionFinding) {
			matchedInspectionFindings.add(matchingInspectionFinding)
		}
		return !!matchingInspectionFinding
	})
	const missedPlantedFindings = labels.plantedFindings.filter((planted) => !foundPlantedFindings.includes(planted))
	const otherInspectionFindings = inspectionFindings.filter(
		(inspectionFinding) => !matchedInspectionFindings.delete(inspectionFinding),
	)

	// the clean symbols that a finding flags and the findings in a module that the labels left out
	const flaggedClean = labels.cleanSymbols.filter((cleanSymbol) =>
		otherInspectionFindings.some((inspectionFinding) => isLabelledSymbolFlagged(cleanSymbol, inspectionFinding)),
	)
	const leftOutFindings = otherInspectionFindings.filter((inspectionFinding) =>
		isLeftOut(labels.modulePaths, inspectionFinding.filePath),
	)

	// the findings that no label of this kind names and that sit in a picked module
	const extraFindings = otherInspectionFindings.filter(
		(inspectionFinding) =>
			!isLeftOut(labels.modulePaths, inspectionFinding.filePath) &&
			!labels.cleanSymbols.some((cleanSymbol) => isLabelledSymbolFlagged(cleanSymbol, inspectionFinding)),
	)

	// keep findings on another kind's planted symbols apart from unlabelled findings
	const isOnOtherKindPlantedSymbol = (inspectionFinding: VerifiedInspectionFinding): boolean =>
		(labels.otherKindSymbols ?? []).some((otherKindSymbol) =>
			isLabelledSymbolFlagged(otherKindSymbol, inspectionFinding),
		)
	const otherKindFindings = extraFindings.filter(isOnOtherKindPlantedSymbol)
	const unlabelledFindings = extraFindings.filter((inspectionFinding) => !isOnOtherKindPlantedSymbol(inspectionFinding))

	// the found planted issues whose finding names another fix effort than the label's
	const fixEffortByFingerprint = new Map(
		inspectionFindings.map((inspectionFinding) => [inspectionFinding.fingerprint, inspectionFinding.fixEffort]),
	)
	const fixEffortMisses = foundPlantedFindings.flatMap((planted) => {
		const reportedFixEffort = fixEffortByFingerprint.get(planted.fingerprint)
		return reportedFixEffort === planted.fixEffort
			? []
			: [
					`${toSymbolLabel(planted)} ${planted.findingType}: labelled ${planted.fixEffort}, reported ${reportedFixEffort}`,
				]
	})

	// one unit for each labelled symbol. a planted symbol passes if found and a clean symbol passes if not flagged
	return {
		foundSymbols: foundPlantedFindings.map(toSymbolLabel),
		missedSymbols: missedPlantedFindings.map(toSymbolLabel),
		flaggedCleanSymbols: flaggedClean.map(toSymbolLabel),
		leftOutFindings: leftOutFindings.map(toFindingLine),
		unlabelledFindings: unlabelledFindings.map(toFindingLine),
		otherKindFindings: otherKindFindings.map(toFindingLine),
		fixEffortMisses,
		passedUnitCount: foundPlantedFindings.length + labels.cleanSymbols.length - flaggedClean.length,
		unitCount: labels.plantedFindings.length + labels.cleanSymbols.length,
	}
}

// the verified findings, where a finding of a planted issue at another of its symbols gets the issue's identity. a
// second finding of one issue keeps its own identity
function toLabelledFindings(
	{ plantedFindings }: InspectionFixtureLabels,
	verifiedFindings: VerifiedInspectionFinding[],
): VerifiedInspectionFinding[] {
	const reportedFingerprints = new Set(verifiedFindings.map(({ fingerprint }) => fingerprint))
	return verifiedFindings.map((verifiedFinding) => {
		// find the planted issue that has no finding yet and lists the finding's symbol
		const plantedFinding = plantedFindings.find(
			({ fingerprint, findingType, otherIssueSymbols = [] }) =>
				!reportedFingerprints.has(fingerprint) &&
				findingType === verifiedFinding.findingType &&
				otherIssueSymbols.some((otherIssueSymbol) => isLabelledSymbolFlagged(otherIssueSymbol, verifiedFinding)),
		)
		if (!plantedFinding) {
			return verifiedFinding
		}

		// count the issue once
		const { filePath, symbolName, fingerprint } = plantedFinding
		reportedFingerprints.add(fingerprint)
		return { ...verifiedFinding, filePath, symbolName, fingerprint }
	})
}

// a finding flags a labelled symbol if the finding is in the symbol's file under the symbol's name.
// a finding anywhere in the file flags the <module> symbol
function isLabelledSymbolFlagged(
	{ filePath, symbolName }: LabelledSymbol,
	inspectionFinding: VerifiedInspectionFinding,
): boolean {
	return (
		inspectionFinding.filePath === filePath &&
		(symbolName === MODULE_SYMBOL_NAME || holdsSymbolName({ text: inspectionFinding.symbolName, symbolName }))
	)
}

// a file outside every picked module path. nothing is left out if no module paths are picked
function isLeftOut(modulePaths: string[] | null, filePath: string): boolean {
	return (
		modulePaths !== null &&
		!modulePaths.some((modulePath) =>
			modulePath === "." ? !filePath.includes("/") : filePath.startsWith(`${modulePath}/`),
		)
	)
}

// a label as its file and symbol
function toSymbolLabel({ filePath, symbolName }: { filePath: string; symbolName: string }): string {
	return `${filePath} ${symbolName}`
}

// the fields of a finding that the report shows
function toFindingLine({ filePath, symbolName, findingType, mechanism }: VerifiedInspectionFinding): FindingLine {
	return { filePath, symbolName, findingType, mechanism }
}
