import type { InspectionSubject } from "@carlnotes/contracts/inspections"
import type { InspectionRepositoryMap } from "./inspectionRepositoryMap"

type Lead = {
	subject: InspectionSubject
	rule: "loopQuery" | "blockingRequest" | "unboundedRead"
	path: string
	line: number
	entry: string
}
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

// Suggest candidates only. Neither severity nor a finding can originate in this pass.
function candidates(lines: string[], index: number, path: string, entry?: string): Lead[] {
	const statement = lines[index] ?? ""
	const location = { path, line: index + 1, entry: entry ?? path }
	if (/^\s*(?:\/\/|#|\*)/.test(statement)) {
		return []
	}
	if (entry && blocking.test(statement)) {
		return [{ ...location, rule: "blockingRequest", subject: "hotPathIo" }]
	}
	if (!query.test(statement)) {
		return []
	}
	const before = [...lines.slice(Math.max(0, index - 5), index), statement.split(";")[0] ?? ""].join("\n")
	if (!database.test(before)) {
		return []
	}
	if (loop.test(before.split(";").at(-1) ?? "")) {
		return [{ ...location, rule: "loopQuery", subject: "databaseQueries" }]
	}
	const chain =
		lines
			.slice(index, index + 6)
			.join("\n")
			.split(";")[0] ?? ""
	if (collection.test(statement) && !bound.test(chain)) {
		return [{ ...location, rule: "unboundedRead", subject: "databaseQueries" }]
	}
	return []
}

/** Stable, bounded leads for one subject. The prompt must confirm each against the snapshot. */
export function inspectionLeads(
	files: Map<string, string>,
	map: InspectionRepositoryMap,
): Map<InspectionSubject, Lead[]> {
	const roots = requestRoots(map)
	const bySubject = new Map<InspectionSubject, Lead[]>()
	for (const { path } of map.files) {
		const lines = files.get(path)?.split("\n") ?? []
		for (let index = 0; index < lines.length; index++) {
			for (const lead of candidates(lines, index, path, roots.get(path))) {
				const group = bySubject.get(lead.subject) ?? []
				if (group.length < 100) {
					group.push(lead)
				}
				bySubject.set(lead.subject, group)
			}
		}
	}
	return bySubject
}
