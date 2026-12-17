import type { InspectionSubject } from "@carlnotes/contracts/inspections"
import { findInspectionClones } from "./inspectionClonePairs"
import { buildInspectionMap } from "./inspectionRepositoryMap"
import {
	type InspectionFindingCandidate,
	MAX_SUBJECT_CANDIDATES,
	parseSourceFile,
	SCRIPT_PATH_PATTERN,
} from "./inspectionStaticChecks"
import { collectQualityInspectionFindingCandidates } from "./qualityInspectionFindingCandidates"

type ReportInspectionFindingCandidate = (
	subject: InspectionSubject,
	path: string,
	line: number,
	checkName: InspectionFindingCandidate<"quality">["checkName"],
	checkObservation: string,
	matchingLocation?: { path: string; line: number },
) => void

/** Reads fixed syntax only, with no file resolver, config discovery, or repository plugins. */
export function runQualityStaticChecks(files: Map<string, string>): {
	inspectionFindingCandidates: InspectionFindingCandidate<"quality">[]
	hasCompleteDuplicatePairs: boolean
} {
	// Bound the possible findings for each Quality subject.
	const inspectionFindingCandidates: InspectionFindingCandidate<"quality">[] = []
	const counts = new Map<InspectionSubject, number>()
	let hasCompleteDuplicatePairs = true
	const reportInspectionFindingCandidate: ReportInspectionFindingCandidate = (
		subject,
		path,
		line,
		checkName,
		checkObservation,
		matchingLocation,
	) => {
		// a subject past the candidate limit keeps no more, and leaves the duplicate pairs incomplete
		const count = counts.get(subject) ?? 0
		if (count >= MAX_SUBJECT_CANDIDATES) {
			if (subject === "duplication") {
				hasCompleteDuplicatePairs = false
			}
			return
		}

		// the candidate, with a duplicate's matching site
		counts.set(subject, count + 1)
		inspectionFindingCandidates.push({
			subject,
			path,
			line,
			checkName,
			checkObservation,
			...(matchingLocation
				? { matchingFilePath: matchingLocation.path, matchingStartLine: matchingLocation.line }
				: {}),
		})
	}
	// compare token windows across source files and trace static imports only
	const sources = new Map(
		[...files]
			.filter(([filePath]) => SCRIPT_PATH_PATTERN.test(filePath))
			.sort(([leftPath], [rightPath]) => leftPath.localeCompare(rightPath)),
	)
	// Rank likely unused symbols, paths, dependencies and misplaced imports ahead of the rest.
	const repositoryMap = buildInspectionMap(sources)
	for (const inspectionFindingCandidate of collectQualityInspectionFindingCandidates(files, repositoryMap)) {
		reportInspectionFindingCandidate(
			inspectionFindingCandidate.subject,
			inspectionFindingCandidate.path,
			inspectionFindingCandidate.line,
			inspectionFindingCandidate.checkName,
			inspectionFindingCandidate.checkObservation,
			inspectionFindingCandidate.matchingFilePath
				? { path: inspectionFindingCandidate.matchingFilePath, line: inspectionFindingCandidate.matchingStartLine ?? 1 }
				: undefined,
		)
	}

	// Supply both sites for verification across languages.
	const inspectionClones = findInspectionClones(files)
	for (const { left: leftSpan, right: rightSpan } of inspectionClones.pairs) {
		reportInspectionFindingCandidate(
			"duplication",
			rightSpan.path,
			rightSpan.line,
			"matchingTokenSequence",
			"At least 50 matching tokens",
			leftSpan,
		)
	}
	// Include declarations and functions as additional leads.
	for (const mapFile of repositoryMap.files) {
		// surface counts and possible unused declarations for verification
		const path = mapFile.path
		const declared = mapFile.symbols.filter((symbol) => symbol.exported && /^(?:[A-Z]|use[A-Z])/.test(symbol.name))
		if (mapFile.lines > 400 || declared.length >= 3) {
			reportInspectionFindingCandidate(
				"structure",
				path,
				1,
				"fileStructure",
				`${mapFile.lines} lines, ${declared.length} public declarations`,
			)
		}

		// Inspect syntax without following a name into the repository.
		inspectSource(path, sources.get(path) ?? "", reportInspectionFindingCandidate)
	}
	// visit each edge once and identify back edges on the active path
	const edges = new Map(repositoryMap.files.map((mapFile) => [mapFile.path, mapFile.references]))
	const seen = new Set<string>()
	const active = new Set<string>()
	function visit(path: string): void {
		if (seen.has(path) || active.size >= 512) {
			return
		}

		// an edge back into the active path is a possible cycle
		seen.add(path)
		active.add(path)
		for (const next of edges.get(path) ?? []) {
			if (active.has(next)) {
				reportInspectionFindingCandidate(
					"structure",
					path,
					1,
					"possibleImportCycle",
					[...Array.from(active).slice(Array.from(active).indexOf(next)), next].join(" → ").slice(0, 1024),
					{ path: next, line: 1 },
				)
			} else {
				visit(next)
			}
		}
		active.delete(path)
	}

	// every file starts a visit
	for (const path of edges.keys()) {
		visit(path)
	}
	// A bounded index can miss later copies even when it produced very few matches.
	return {
		inspectionFindingCandidates,
		hasCompleteDuplicatePairs: hasCompleteDuplicatePairs && inspectionClones.complete,
	}
}

// report a long function or deep nesting, and walk into each child
function inspectFunctions(
	value: unknown,
	path: string,
	reportInspectionFindingCandidate: ReportInspectionFindingCandidate,
	depth: number,
): void {
	// a value that is not an object holds no syntax
	if (!value || typeof value !== "object") {
		return
	}

	// a list's items are walked in turn
	if (Array.isArray(value)) {
		for (const child of value) {
			inspectFunctions(child, path, reportInspectionFindingCandidate, depth)
		}
		return
	}
	// only syntax nodes have a type and a source range
	const node = value as { type?: string; loc?: { start: { line: number }; end: { line: number } } }
	if (!node.type || !node.loc) {
		return
	}

	// a long function or a fourth nesting level is a candidate
	const { start, end } = node.loc
	const nested = depth + Number(/^(If|For|While|Switch|Try|DoWhile).*Statement$/.test(node.type))
	if ((/Function|Method/.test(node.type) && end.line - start.line + 1 > 80) || (nested === 4 && depth === 3)) {
		reportInspectionFindingCandidate("structure", path, start.line, "functionStructure", node.type)
	}

	// each child one nesting level deeper if this node nests
	for (const child of Object.values(node)) {
		inspectFunctions(child, path, reportInspectionFindingCandidate, nested)
	}
}

// Invalid or unsupported syntax leaves the map and the manual read available.
function inspectSource(
	path: string,
	text: string,
	reportInspectionFindingCandidate: ReportInspectionFindingCandidate,
): void {
	try {
		// Check the size and nesting of each parsed function.
		const syntaxTree = parseSourceFile({ path, text })
		inspectFunctions(syntaxTree.program, path, reportInspectionFindingCandidate, 0)
	} catch {
		return
	}
}
