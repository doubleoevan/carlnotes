import { createHash } from "node:crypto"
import { parse } from "@babel/parser"
import type { InspectionSubject } from "@carlnotes/contracts/inspections"
import { buildInspectionMap } from "./inspectionRepositoryMap"
import type { InspectionFindingCandidate } from "./inspectionStaticChecks"

const MAX_TOKEN_WINDOWS = 100_000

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
		const count = counts.get(subject) ?? 0
		if (count >= 1000) {
			if (subject === "duplication") {
				hasCompleteDuplicatePairs = false
			}
			return
		}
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
			.filter(([path]) => /\.[cm]?[jt]sx?$/i.test(path))
			.sort(([leftPath], [rightPath]) => leftPath.localeCompare(rightPath)),
	)
	// Static checks supply evidence for verification. A missing static reference cannot exclude runtime consumers.
	for (const [path, text] of files) {
		if (/(^|\/)package\.json$/.test(path)) {
			checkManifestDependencies(path, text, reportInspectionFindingCandidate)
		}
	}
	const windows = new Map<string, { path: string; line: number }>()
	const map = buildInspectionMap(sources)
	for (const file of map.files) {
		// surface counts and possible unused declarations for verification
		const path = file.path
		const declared = file.symbols.filter((symbol) => symbol.exported && /^(?:[A-Z]|use[A-Z])/.test(symbol.name))
		if (file.lines > 400 || declared.length >= 3) {
			reportInspectionFindingCandidate(
				"structure",
				path,
				1,
				"fileStructure",
				`${file.lines} lines, ${declared.length} public declarations`,
			)
		}
		if (!file.callers.length) {
			reportInspectionFindingCandidate("cleanup", path, 1, "noStaticCallers", "No static callers in selection")
		}
		inspectSource(path, sources.get(path) ?? "", windows, reportInspectionFindingCandidate)
	}
	// visit each edge once and identify back edges on the active path
	const edges = new Map(map.files.map((file) => [file.path, file.references]))
	const seen = new Set<string>()
	const active = new Set<string>()
	function visit(path: string): void {
		if (seen.has(path) || active.size >= 512) {
			return
		}
		seen.add(path)
		active.add(path)
		for (const next of edges.get(path) ?? []) {
			if (active.has(next)) {
				reportInspectionFindingCandidate(
					"structure",
					path,
					1,
					"possibleImportCycle",
					[...Array.from(active).slice(Array.from(active).indexOf(next)), next].join(" → "),
				)
			} else {
				visit(next)
			}
		}
		active.delete(path)
	}
	for (const path of edges.keys()) {
		visit(path)
	}
	// A bounded index can miss later copies even when it produced very few matches.
	return {
		inspectionFindingCandidates,
		hasCompleteDuplicatePairs: hasCompleteDuplicatePairs && windows.size < MAX_TOKEN_WINDOWS,
	}
}

// inspect syntax nodes without following any name into the repository
function checkManifestDependencies(
	path: string,
	text: string,
	reportInspectionFindingCandidate: ReportInspectionFindingCandidate,
): void {
	try {
		const manifest = JSON.parse(text)
		for (const group of ["dependencies", "devDependencies", "optionalDependencies"]) {
			for (const name of Object.keys(manifest[group] ?? {}).slice(0, 250)) {
				const line = text.slice(0, text.indexOf(JSON.stringify(name))).split("\n").length
				reportInspectionFindingCandidate("cleanup", path, line, "declaredDependency", name)
			}
		}
	} catch {
		// Leave malformed manifests to the text reader.
		return
	}
}

function inspectFunctions(
	value: unknown,
	path: string,
	reportInspectionFindingCandidate: ReportInspectionFindingCandidate,
	depth: number,
): void {
	if (!value || typeof value !== "object") {
		return
	}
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
	const { start, end } = node.loc
	const nested = depth + Number(/^(If|For|While|Switch|Try|DoWhile).*Statement$/.test(node.type))
	if ((/Function|Method/.test(node.type) && end.line - start.line + 1 > 80) || (nested === 4 && depth === 3)) {
		reportInspectionFindingCandidate("structure", path, start.line, "functionStructure", node.type)
	}
	for (const child of Object.values(node)) {
		inspectFunctions(child, path, reportInspectionFindingCandidate, nested)
	}
}

// Invalid or unsupported syntax leaves the map and the manual read available.
function inspectSource(
	path: string,
	text: string,
	windows: Map<string, { path: string; line: number }>,
	reportInspectionFindingCandidate: ReportInspectionFindingCandidate,
): void {
	try {
		// parse text directly and keep comments out of clone comparison
		const tree = parse(text, {
			sourceType: "unambiguous",
			tokens: true,
			plugins: [
				...(/\.[cm]?tsx?$/i.test(path) ? ["typescript" as const] : []),
				...(/jsx?$|tsx$/i.test(path) ? ["jsx" as const] : []),
			],
		})
		const tokens = (tree.tokens ?? []).filter((token) => typeof token.type !== "string")
		const words = tokens.map((token) =>
			token.type.label === "name" ? "identifier" : text.slice(token.start, token.end),
		)
		for (let i = 0; i + 50 <= words.length; i++) {
			// keep comparison work bounded for large generated-looking inputs
			const key = createHash("sha256")
				.update(words.slice(i, i + 50).join("\0"))
				.digest("hex")
			const prior = windows.get(key)
			const line = tokens[i]?.loc?.start.line ?? 1
			if (prior) {
				reportInspectionFindingCandidate(
					"duplication",
					path,
					line,
					"matchingTokenSequence",
					"50 matching tokens",
					prior,
				)
				i += 49
			} else if (windows.size < MAX_TOKEN_WINDOWS) {
				windows.set(key, { path, line })
			}
		}
		inspectFunctions(tree.program, path, reportInspectionFindingCandidate, 0)
	} catch {
		return
	}
}
