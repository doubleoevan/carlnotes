import type { InspectionKind } from "@carlnotes/contracts/enums"
import type { InspectionSubject } from "@carlnotes/contracts/inspections"
import type { InspectionRepositoryMap } from "./inspectionRepositoryMap"

// A static check identifies evidence for the shared finder to verify before it reports an Inspection Finding.
export type InspectionFindingCandidate<Kind extends InspectionKind = InspectionKind> = {
	subject: InspectionSubject
	path: string
	line: number
} & {
	// Tech Stack checks installed packages separately from code structure.
	upgrades: never
	performance: { checkName: "loopQuery" | "blockingRequest" | "unboundedRead"; entry: string }
	quality: {
		checkName:
			| "fileStructure"
			| "functionStructure"
			| "noStaticCallers"
			| "possibleImportCycle"
			| "declaredDependency"
			| "matchingTokenSequence"
		checkObservation: string
		matchingFilePath?: string
		matchingStartLine?: number
	}
}[Kind]

const blocking =
	/\b(?:readFileSync|writeFileSync|execSync|spawnSync|statSync|readdirSync|openSync|requests\.(?:get|post))\s*\(/
const query = /\.(?:query|execute|select|findMany|findUnique|findAll|fetchall|all)\s*\(/
const collection = /\.(?:select|findMany|findAll|fetchall|all)\s*\(/
const bound = /\b(?:limit|take|cursor|count|sum|aggregate|first|paginate|findUnique|findFirst)\s*[:(]|LIMIT\s+\d/i
const loop = /(?:\bfor\s*(?:\(|\w+\s+in\s)|\.(?:map|forEach|flatMap)\s*\()/
const database = /\b(?:db|prisma|session|pool|repository|connection|transaction|client)\b/i

// Only paths in the filtered map participate. Trace request reachability through the map, without loading project code.
function requestRoots(map: InspectionRepositoryMap): Map<string, string> {
	const roots = new Map<string, string>()
	const entries = new Map(map.files.map((file) => [file.path, file]))
	for (const file of map.files) {
		if (file.routes.length) {
			roots.set(file.path, file.path)
		}
	}
	for (const [path, root] of roots) {
		for (const ref of entries.get(path)?.references ?? []) {
			if (!roots.has(ref)) {
				roots.set(ref, root)
			}
		}
	}
	return roots
}

// Static checks identify code to verify. The finder decides whether to report it and assigns severity.
function findInspectionFindingCandidatesForLine(
	lines: string[],
	index: number,
	path: string,
	entry?: string,
): InspectionFindingCandidate<"performance">[] {
	const statement = lines[index] ?? ""
	const location = { path, line: index + 1, entry: entry ?? path }
	if (/^\s*(?:\/\/|#|\*)/.test(statement)) {
		return []
	}
	if (entry && blocking.test(statement)) {
		return [{ ...location, checkName: "blockingRequest", subject: "hotPathIo" }]
	}
	if (!query.test(statement)) {
		return []
	}
	const before = [...lines.slice(Math.max(0, index - 5), index), statement.split(";")[0] ?? ""].join("\n")
	if (!database.test(before)) {
		return []
	}
	if (loop.test(before.split(";").at(-1) ?? "")) {
		return [{ ...location, checkName: "loopQuery", subject: "databaseQueries" }]
	}
	const chain =
		lines
			.slice(index, index + 6)
			.join("\n")
			.split(";")[0] ?? ""
	if (collection.test(statement) && !bound.test(chain)) {
		return [{ ...location, checkName: "unboundedRead", subject: "databaseQueries" }]
	}
	return []
}

/** Bound the possible findings for each Performance subject. The prompt must confirm each against the snapshot. */
export function runPerformanceStaticChecks(
	files: Map<string, string>,
	map: InspectionRepositoryMap,
): Map<InspectionSubject, InspectionFindingCandidate<"performance">[]> {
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
				const inspectionFindingCandidates = bySubject.get(inspectionFindingCandidate.subject) ?? []
				if (inspectionFindingCandidates.length < 100) {
					inspectionFindingCandidates.push(inspectionFindingCandidate)
				}
				bySubject.set(inspectionFindingCandidate.subject, inspectionFindingCandidates)
			}
		}
	}
	return bySubject
}
