import { parse } from "@babel/parser"
import type { InspectionKind } from "@carlnotes/contracts/enums"
import type { InspectionSubject } from "@carlnotes/contracts/inspections"
import type { InspectionRepositoryMap } from "./inspectionRepositoryMap"

// the Security pre-pass's checks: a sink called with a value that is not constant, or a secret-shaped value
type SecurityCheckName =
	| "shellCommand"
	| "dynamicCode"
	| "rawQuery"
	| "rawHtml"
	| "fileSystemPath"
	| "requestUrl"
	| "secretShapedValue"

// A static check identifies evidence for the shared finder to verify before it reports an Inspection Finding.
export type InspectionFindingCandidate<Kind extends InspectionKind = InspectionKind> = {
	subject: InspectionSubject
	path: string
	line: number
} & {
	// Tech Stack checks installed packages separately from code structure.
	upgrades: never
	// a Performance check, and the request or job entry that reaches its line
	performance: { checkName: "loopQuery" | "blockingRequest" | "unboundedRead"; entry: string }
	// a Quality check
	quality: {
		checkName:
			| "fileStructure"
			| "functionStructure"
			| "noStaticCallers"
			| "possibleImportCycle"
			| "declaredDependency"
			| "matchingTokenSequence"
		// what the check saw, and a duplicate's matching site
		checkObservation: string
		matchingFilePath?: string
		matchingStartLine?: number
	}
	// a Security sink's call or a secret-shaped value, whose observation shows a secret only redacted
	security: { checkName: SecurityCheckName; checkObservation: string }
}[Kind]

// a JavaScript or TypeScript file, which the Quality and Security checks parse
export const SCRIPT_PATH_PATTERN = /\.[cm]?[jt]sx?$/i

// the most candidates the Quality and Security checks keep for one subject
export const MAX_SUBJECT_CANDIDATES = 1000

/**
 * Parses a JavaScript or TypeScript file's text directly, with no file resolver, config discovery or repository
 * plugins, keeping its token list if asked, and throws an error on syntax the parser cannot read.
 */
export function parseSourceFile({
	path: filePath,
	text: fileText,
	isTokenListKept = false,
}: {
	path: string
	text: string
	isTokenListKept?: boolean
}): ReturnType<typeof parse> {
	return parse(fileText, {
		sourceType: "unambiguous",
		tokens: isTokenListKept,
		plugins: [
			...(/\.[cm]?tsx?$/i.test(filePath) ? ["typescript" as const] : []),
			...(/jsx?$|tsx$/i.test(filePath) ? ["jsx" as const] : []),
		],
	})
}

// the line patterns of the Performance checks
const blocking =
	/\b(?:readFileSync|writeFileSync|execSync|spawnSync|statSync|readdirSync|openSync|requests\.(?:get|post))\s*\(/
const query = /\.(?:query|execute|select|findMany|findUnique|findAll|fetchall|all)\s*\(/
const collection = /\.(?:select|findMany|findAll|fetchall|all)\s*\(/
const bound = /\b(?:limit|take|cursor|count|sum|aggregate|first|paginate|findUnique|findFirst)\s*[:(]|LIMIT\s+\d/i
const loop = /(?:\bfor\s*(?:\(|\w+\s+in\s)|\.(?:map|forEach|flatMap)\s*\()/
const database = /\b(?:db|prisma|session|pool|repository|connection|transaction|client)\b/i

// Only paths in the filtered map participate. Trace request reachability through the map, without loading project code.
function requestRoots(map: InspectionRepositoryMap): Map<string, string> {
	// each file with a route is its own root
	const roots = new Map<string, string>()
	const entries = new Map(map.files.map((file) => [file.path, file]))
	for (const file of map.files) {
		if (file.routes.length) {
			roots.set(file.path, file.path)
		}
	}

	// a file a reached file references is reached from the same root
	for (const [path, root] of roots) {
		for (const ref of entries.get(path)?.references ?? []) {
			if (!roots.has(ref)) {
				roots.set(ref, root)
			}
		}
	}

	// each reached file with its root
	return roots
}

// Static checks identify code to verify. The finder decides whether to report it and assigns severity.
function findInspectionFindingCandidatesForLine(
	lines: string[],
	index: number,
	path: string,
	entry?: string,
): InspectionFindingCandidate<"performance">[] {
	// a comment line is skipped, and a blocking call on a request path is a candidate
	const statement = lines[index] ?? ""
	const location = { path, line: index + 1, entry: entry ?? path }
	if (/^\s*(?:\/\/|#|\*)/.test(statement)) {
		return []
	}
	if (entry && blocking.test(statement)) {
		return [{ ...location, checkName: "blockingRequest", subject: "hotPathIo" }]
	}

	// a database query inside a loop is a candidate
	if (!query.test(statement)) {
		return []
	}

	// the five lines before it name a database, and a loop around it makes it a candidate
	const before = [...lines.slice(Math.max(0, index - 5), index), statement.split(";")[0] ?? ""].join("\n")
	if (!database.test(before)) {
		return []
	}
	if (loop.test(before.split(";").at(-1) ?? "")) {
		return [{ ...location, checkName: "loopQuery", subject: "databaseQueries" }]
	}

	// a collection read with no bound in its chain is a candidate
	const chain =
		lines
			.slice(index, index + 6)
			.join("\n")
			.split(";")[0] ?? ""
	if (collection.test(statement) && !bound.test(chain)) {
		return [{ ...location, checkName: "unboundedRead", subject: "databaseQueries" }]
	}

	// no check matched the line
	return []
}

/** Bound the possible findings for each Performance subject. The prompt must confirm each against the snapshot. */
export function runPerformanceStaticChecks(
	files: Map<string, string>,
	map: InspectionRepositoryMap,
): Map<InspectionSubject, InspectionFindingCandidate<"performance">[]> {
	// each line of each mapped file, with the root that reaches the file
	const roots = requestRoots(map)
	const bySubject = new Map<InspectionSubject, InspectionFindingCandidate<"performance">[]>()
	for (const { path } of map.files) {
		const lines = files.get(path)?.split("\n") ?? []
		for (let index = 0; index < lines.length; index++) {
			for (const inspectionFindingCandidate of findInspectionFindingCandidatesForLine(
				lines,
				index,
				path,
				roots.get(path),
			)) {
				// at most 100 candidates for each subject
				const inspectionFindingCandidates = bySubject.get(inspectionFindingCandidate.subject) ?? []
				if (inspectionFindingCandidates.length < 100) {
					inspectionFindingCandidates.push(inspectionFindingCandidate)
				}
				bySubject.set(inspectionFindingCandidate.subject, inspectionFindingCandidates)
			}
		}
	}

	// the candidates by subject
	return bySubject
}
