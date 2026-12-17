// Parse only the text returned by the isolated snapshot reader. Never load a module or execute a project tool.
import { createHash } from "node:crypto"
import { posix } from "node:path"
import { performanceControlSubjects } from "@carlnotes/contracts/inspections"
import { isPerformanceControlPath } from "./inspectionStaticChecks"

type SymbolRange = { name: string; line: number; endLine: number; exported: boolean; kind: string }
export type InspectionRepositoryMapFile = {
	// record file identity and size
	path: string
	hash: string
	bytes: number
	lines: number
	// index symbols and dependency edges
	symbols: SymbolRange[]
	references: string[]
	unresolved: string[]
	resolvedPackages?: string[]
	performanceControls?: (typeof performanceControlSubjects)[number][]
	callers: string[]
	// locate routes, jobs and queries
	routes: number[]
	jobs: number[]
	watchedQueues?: string[]
	queries: number[]
}
export type InspectionRepositoryMap = { version: 1; digest: string; files: InspectionRepositoryMapFile[] }

// An unchanged symbol alone is insufficient. Follow both versions of every edge, including deleted callers.
// Invalidate the entire package on ambiguous local imports or file changes within its directory tree.
export function unchangedInspectionFiles(
	previous: InspectionRepositoryMap,
	current: InspectionRepositoryMap,
): Set<string> {
	// index both versions by path
	const prior = new Map(previous.files.map((file) => [file.path, file]))
	const next = new Map(current.files.map((file) => [file.path, file]))
	const neighbors = new Map<string, Set<string>>()
	const dirty = new Set<string>()
	// combine their dependency edges
	for (const file of [...previous.files, ...current.files]) {
		const edges = neighbors.get(file.path) ?? new Set<string>()
		for (const other of [...file.references, ...file.callers]) {
			edges.add(other)
		}
		neighbors.set(file.path, edges)
		// flag changed files and unresolved relative imports
		if (
			prior.get(file.path)?.hash !== next.get(file.path)?.hash ||
			file.unresolved.some((specifier) => specifier.startsWith("."))
		) {
			dirty.add(file.path)
		}
	}
	// Changes outside a module (including a shared manifest) require fresh judgments throughout the selection.
	if ([...dirty].some((path) => !path.includes("/"))) {
		return new Set()
	}
	// include every file in an affected top-level folder
	const modules = new Set([...dirty].map((path) => path.split("/")[0]))
	for (const path of neighbors.keys()) {
		if (modules.has(path.split("/")[0])) {
			dirty.add(path)
		}
	}
	// follow neighboring dependencies
	for (const path of dirty) {
		for (const other of neighbors.get(path) ?? []) {
			dirty.add(other)
		}
	}
	// return reusable paths
	return new Set([...next.keys()].filter((path) => !dirty.has(path)))
}

// Unrecognized syntax remains searchable and is explicitly unresolved.
const declaration =
	/^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?(class|type|interface|enum|const|let|var|function|def|func|struct|fn|trait)\s+([A-Za-z_$][\w$]*)/
const importPath = /(?:\bfrom\s*|\bimport\s*(?:\(\s*)?|\brequire\s*\(\s*)["']([^"']+)["']/g
const extensions = [
	"",
	".ts",
	".tsx",
	".js",
	".jsx",
	".py",
	".go",
	".rs",
	"/index.ts",
	"/index.tsx",
	"/index.js",
	"/__init__.py",
]
function digest(data: string): string {
	return createHash("sha256").update(data).digest("hex")
}

// Resolve relative paths and CarlNotes workspace imports against the snapshot alone.
function resolveReference(path: string, specifier: string, paths: Set<string>): string | undefined {
	const base = specifier.startsWith(".")
		? posix.join(posix.dirname(path), specifier)
		: specifier.replace(/^@carlnotes\//, "packages/")
	// reject paths outside the repository
	if (base.startsWith("../") || base.startsWith("/")) {
		return
	}
	// try each supported suffix
	for (const suffix of extensions) {
		const possibleImportPath = base + suffix
		if (paths.has(possibleImportPath)) {
			return possibleImportPath
		}
	}
	return
}

function declarations(lines: string[]): SymbolRange[] {
	const found: SymbolRange[] = []
	for (const [index, line] of lines.entries()) {
		const match = declaration.exec(line)
		if (!match?.[1] || !match[2]) {
			continue
		}
		found.push({
			name: match[2],
			kind: match[1],
			line: index + 1,
			endLine: lines.length,
			exported: /^\s*(?:export |pub |def |class )/.test(line),
		})
	}
	return found.map((symbol, i) => ({ ...symbol, endLine: (found[i + 1]?.line ?? lines.length + 1) - 1 }))
}

function toFileImports(
	filePath: string,
	fileText: string,
	paths: Set<string>,
): Pick<InspectionRepositoryMapFile, "references" | "unresolved" | "resolvedPackages"> {
	// collect resolved and missing references
	const references = new Set<string>()
	const unresolved = new Set<string>()
	const resolvedPackages = new Set<string>()
	for (const [, specifier] of fileText.matchAll(importPath)) {
		// skip missing specifiers
		if (!specifier) {
			continue
		}
		// resolve imports against known paths
		const target = resolveReference(filePath, specifier, paths)
		if (target) {
			references.add(target)
			if (!specifier.startsWith(".")) {
				resolvedPackages.add(specifier)
			}
		} else {
			// remember unresolved names
			unresolved.add(specifier)
		}
	}
	return {
		references: [...references].sort(),
		unresolved: [...unresolved].sort(),
		resolvedPackages: resolvedPackages.size ? [...resolvedPackages].sort() : undefined,
	}
}

// Keep fingerprints of literal queue subscriptions alongside their pinned revision.
export function queueIdentity(queueName: string): string {
	return digest(queueName)
}
// Index only code that inspects queue depth.
function watchedQueues(fileText: string): string[] | undefined {
	if (!/\b(?:getWaitingCount|getJobCounts|getQueueLength|queueDepth|queue\.waiting)\b/.test(fileText)) {
		return
	}
	const queueNames = new Set<string>()
	for (const [, queueList] of fileText.matchAll(
		/(?:\bof\s*|(?:watch|monitoredQueues|queuesToWatch)\s*[:=]\s*)\[([^\]]{1,8192})\]/gi,
	)) {
		// Ignore code and dynamic expressions. Only compare literal names.
		for (const [, queueValue] of (queueList ?? "").matchAll(/["']([\w.-]{1,128})["']/g)) {
			if (queueValue) {
				queueNames.add(queueIdentity(queueValue))
			}
		}
	}
	return [...queueNames].sort()
}

function parseFile(filePath: string, fileText: string, hash: string, paths: Set<string>): InspectionRepositoryMapFile {
	const lines = fileText.split("\n")
	// locate matching source lines
	const locations = (pattern: RegExp): number[] =>
		lines.flatMap((line, index) => (pattern.test(line) ? [index + 1] : []))
	return {
		path: filePath,
		hash,
		bytes: Buffer.byteLength(fileText),
		lines: lines.length,
		symbols: declarations(lines),
		...toFileImports(filePath, fileText, paths),
		// Preserve content-only controls for removals in a later revision.
		performanceControls: /\.(?:jsonc?|ya?ml|toml)$/i.test(filePath)
			? performanceControlSubjects.filter((controlSubject) =>
					isPerformanceControlPath(filePath, controlSubject, fileText),
				)
			: undefined,
		callers: [],
		routes: locations(/\.(?:get|post|put|patch|delete|route)\s*\(\s*["'`]/i),
		watchedQueues: watchedQueues(fileText),
		jobs: locations(/\b(?:cron|schedule|setInterval|workflow|startChild)\b/i),
		queries: locations(/\.(?:select|findMany|query|execute|fetchall)\s*\(/),
	}
}

/** Reparse changed files and references that a changed path can invalidate. Rebuild reverse edges after deletions. */
export function buildInspectionMap(
	snapshotFiles: Map<string, string>,
	previous?: InspectionRepositoryMap,
): InspectionRepositoryMap {
	// compare the old and new path sets
	const names = [...snapshotFiles.keys()].sort()
	const paths = new Set(names)
	const existing = new Map(previous?.files.map((file) => [file.path, file]))
	const samePaths = existing.size === names.length && names.every((path) => existing.has(path))
	const files = names.map((path) => {
		// hash each source before reusing its metadata
		const source = snapshotFiles.get(path) ?? ""
		const hash = digest(source)
		const saved = existing.get(path)
		return samePaths && saved?.hash === hash
			? { ...saved, callers: [] as string[] }
			: parseFile(path, source, hash, paths)
	})

	return toRepositoryMap(files)
}

/** Resolve imports across the successful batches without parsing every file together again. */
export function joinInspectionMaps(
	snapshotFiles: Map<string, string>,
	batches: InspectionRepositoryMap[],
): InspectionRepositoryMap {
	// Reuse each isolated parser's symbols and line numbers in canonical path order.
	const paths = new Set(snapshotFiles.keys())
	const entries = new Map(batches.flatMap((batch) => batch.files.map((file) => [file.path, file] as const)))
	const files = [...paths].sort().map((path) => {
		// restore each file's imports against all surviving paths
		const entry = entries.get(path)
		if (!entry) {
			throw new Error("Inspection source unavailable")
		}
		return { ...entry, ...toFileImports(path, snapshotFiles.get(path) ?? "", paths), callers: [] }
	})
	return toRepositoryMap(files)
}

function toRepositoryMap(mapFiles: InspectionRepositoryMapFile[]): InspectionRepositoryMap {
	// Both the manifest and the adjacency lists are deterministic across archive order.
	const byPath = new Map(mapFiles.map((file) => [file.path, file]))
	for (const file of mapFiles) {
		for (const target of file.references) {
			byPath.get(target)?.callers.push(file.path)
		}
	}
	return { version: 1, digest: digest(JSON.stringify(mapFiles.map((file) => [file.path, file.hash]))), files: mapFiles }
}

/** Provide a stable, compact first page. Page IDs are valid only within this pinned snapshot. */
// Point to modules in the stable prefix. Detailed pages require a path within a module.
export function inspectionDirectory(map: InspectionRepositoryMap): string {
	if (map.files.length < 50) {
		return inspectionMapPage(map, 0, 8192)
	}
	// group large maps by directory
	const groups = new Map<string, { first: number; count: number; routes: number; queries: number; jobs: number }>()
	for (const [index, file] of map.files.entries()) {
		const parts = file.path.split("/")
		const path = parts.length > 2 ? `${parts.slice(0, 2).join("/")}/` : parts.length > 1 ? `${parts[0]}/` : "./"
		const entry = groups.get(path) ?? { first: index, count: 0, routes: 0, queries: 0, jobs: 0 }
		// accumulate file and activity counts
		entry.count++
		entry.routes += file.routes.length
		entry.queries += file.queries.length
		entry.jobs += file.jobs.length
		groups.set(path, entry)
	}
	// serialize the directory within the byte budget
	const rows: string[] = []
	let bytes = 0
	for (const [path, entry] of groups) {
		const row = JSON.stringify({ path, ...entry })
		bytes += Buffer.byteLength(row) + 1
		// mark the cutoff before stopping
		if (bytes > 12000) {
			rows.push(JSON.stringify({ truncated: true }))
			break
		}
		rows.push(row)
	}
	return rows.join("\n")
}

export function readModuleIndex(map: InspectionRepositoryMap, prefix: string, start: number): string {
	const root = prefix === "./"
	const files = map.files.filter((file) => (root ? !file.path.includes("/") : file.path.startsWith(prefix)))
	if (!files.length || start >= files.length) {
		return "No entries. Check the exact path with listFolder."
	}
	return inspectionMapPage({ ...map, files }, start, 6000)
}

export function inspectionMapPage(map: InspectionRepositoryMap, start = 0, maxBytes = 32000): string {
	// track rows and encoded size
	const rows: string[] = []
	let bytes = 0
	for (let index = start; index < map.files.length; index++) {
		// stop at a missing map entry
		const file = map.files[index]
		if (!file) {
			break
		}
		const line = JSON.stringify({
			id: index,
			path: file.path,
			lines: file.lines,
			decl: file.symbols
				.filter((s) => s.exported)
				.slice(0, 12)
				.map((s) => [s.name, s.line]),
			routes: file.routes.slice(0, 6),
			jobs: file.jobs.slice(0, 6),
			queries: file.queries.slice(0, 6),
			callers: file.callers.slice(0, 3),
			uses: file.references.slice(0, 3),
		})
		// check whether the next row fits
		if (bytes + Buffer.byteLength(line) + 64 > maxBytes) {
			if (!rows.length) {
				rows.push(JSON.stringify({ id: index, path: file.path.slice(0, 1000), truncated: true }))
			}
			// include the continuation marker
			rows.push(JSON.stringify({ next: rows.length === 1 && bytes === 0 ? index + 1 : index }))
			break
		}
		// append each row and count its bytes
		rows.push(line)
		bytes += Buffer.byteLength(line) + 1
	}
	return rows.join("\n")
}
