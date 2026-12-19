// the repository map lists what each file of a snapshot declares, imports and calls and which files import that file.
// the map is built from the source reader's result alone. no project code is loaded or run
import { createHash } from "node:crypto"
import type { SourceReaderFile } from "@carlnotes/contracts/sourceReader"
import { createMemoryCollection } from "@carlnotes/server/memoryCollection"

// the version of a stored map. an Inspection compares its read with an earlier read only on the same version
export const INSPECTION_MAP_VERSION = 2

export type InspectionRepositoryMapFile = SourceReaderFile & { callers: string[] }
export type InspectionRepositoryMap = {
	version: typeof INSPECTION_MAP_VERSION
	digest: string
	files: InspectionRepositoryMapFile[]
}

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

// the hash of a queue's name. a map keeps the hash in place of the name
export function queueIdentity(queueName: string): string {
	return digest(queueName)
}

function digest(data: string): string {
	return createHash("sha256").update(data).digest("hex")
}

/**
 * Returns the map of the read files, in path order, with the files that import each file.
 */
export function toInspectionMap(sourceFiles: readonly SourceReaderFile[]): InspectionRepositoryMap {
	const pathSet = new Set(sourceFiles.map((sourceFile) => sourceFile.path))
	const files = sourceFiles
		.map((sourceFile): InspectionRepositoryMapFile => {
			// an edge to a file outside the map is dropped whether that file is unread or not visible
			const isMapped = (path: string): boolean => pathSet.has(path)
			return {
				...sourceFile,
				references: keepMatching(sourceFile.references, isMapped),
				calls: keepMatching(sourceFile.calls, (sourceCall) => isMapped(sourceCall.path)),
				callers: [],
			}
		})
		.sort((first, second) => (first.path < second.path ? -1 : 1))

	// list each file's importers in path order
	const filesByPath = new Map(files.map((mapFile) => [mapFile.path, mapFile]))
	for (const mapFile of files) {
		for (const referencedPath of mapFile.references) {
			filesByPath.get(referencedPath)?.callers.push(mapFile.path)
		}
	}

	// the digest covers every path and its content
	const mapDigest = digest(JSON.stringify(files.map((mapFile) => [mapFile.path, mapFile.hash])))
	return { version: INSPECTION_MAP_VERSION, digest: mapDigest, files }
}

// a list that keeps every item is shared. a map of a large repository is copied for each step that limits the map
function keepMatching<Item>(items: Item[], isKept: (item: Item) => boolean): Item[] {
	return items.every(isKept) ? items : items.filter(isKept)
}

/**
 * Returns the map limited to the visible files, or the map itself if the visible files show every file whole.
 */
export function limitInspectionMap(
	map: InspectionRepositoryMap,
	visibleFiles: ReadonlyMap<string, string>,
): InspectionRepositoryMap {
	// limit one file at a time and collect garbage after each cut file. resident memory stays near the map's own use
	const collectMemory = createMemoryCollection()
	const visibleMapFiles: InspectionRepositoryMapFile[] = []
	for (const mapFile of map.files) {
		const visibleText = visibleFiles.get(mapFile.path)
		if (visibleText === undefined) {
			continue
		}

		// keep what the visible text declares
		const visibleMapFile = limitMapFile(mapFile, visibleText)
		visibleMapFiles.push(visibleMapFile)

		// a file seen whole made nothing to collect
		if (visibleMapFile !== mapFile) {
			collectMemory()
		}
	}

	// the map stands as it is if no file was dropped or cut
	const isWholeMap =
		visibleMapFiles.length === map.files.length &&
		visibleMapFiles.every((visibleMapFile, fileIndex) => visibleMapFile === map.files[fileIndex])
	return isWholeMap ? map : toInspectionMap(visibleMapFiles)
}

function limitMapFile(mapFile: InspectionRepositoryMapFile, visibleText: string): InspectionRepositoryMapFile {
	// a file seen whole keeps every entry
	if (isWholeFile(mapFile, visibleText)) {
		return mapFile
	}

	// keep the entries of the visible lines. a quote counts the bytes of the visible text
	const isLineVisible = toLineVisibility(mapFile, visibleText)
	return {
		...mapFile,
		bytes: Buffer.byteLength(visibleText),
		symbols: mapFile.symbols.filter((sourceSymbol) => isLineVisible(sourceSymbol.line)),
		calls: mapFile.calls.filter((sourceCall) => isLineVisible(sourceCall.line)),
		// the lines of the file's signals
		routes: mapFile.routes.filter(isLineVisible),
		jobs: mapFile.jobs.filter(isLineVisible),
		queries: mapFile.queries.filter(isLineVisible),
	}
}

/**
 * Returns a check of whether a line has visible text. An excerpt keeps the file's line numbers and empties the rest.
 */
export function toLineVisibility(
	mapFile: InspectionRepositoryMapFile,
	visibleText: string,
): (lineNumber: number) => boolean {
	if (isWholeFile(mapFile, visibleText)) {
		return () => true
	}
	const visibleLines = visibleText.split("\n")
	return (lineNumber) => Boolean(visibleLines[lineNumber - 1]?.trim())
}

// text of the file's own size is the whole file
function isWholeFile(mapFile: InspectionRepositoryMapFile, visibleText: string): boolean {
	return Buffer.byteLength(visibleText) === mapFile.bytes
}

/**
 * Returns a stable, compact first page. Page IDs are valid only within this pinned snapshot.
 */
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

/**
 * Returns each file's hash by the file's path. A pass keeps these hashes in place of the last read's map.
 */
export function toMapFileHashes(map: InspectionRepositoryMap): Map<string, string> {
	return new Map(map.files.map((mapFile) => [mapFile.path, mapFile.hash]))
}

/**
 * Returns the map without its calls for a read's evidence to store. No later read compares the calls.
 */
export function toStoredInspectionMap(map: InspectionRepositoryMap): InspectionRepositoryMap {
	return { ...map, files: map.files.map((mapFile) => ({ ...mapFile, calls: [] })) }
}
