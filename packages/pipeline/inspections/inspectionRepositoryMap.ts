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

// a call that a read's evidence keeps: the called name and the file that the call's import names, without its line
export type StoredInspectionCall = Pick<SourceReaderFile["calls"][number], "name" | "path">
// a map file as a read's evidence keeps it. a map stored before the calls were kept may have none
export type StoredInspectionMapFile = Omit<InspectionRepositoryMapFile, "calls" | "jobHandlers" | "submittedJobs"> & {
	calls?: StoredInspectionCall[]
}
// a map as a read's evidence keeps it. a live map is one too
export type StoredInspectionMap = Omit<InspectionRepositoryMap, "files"> & { files: StoredInspectionMapFile[] }

/**
 * Lists the unchanged files whose imports find other files than before, as after a new file or a changed path alias.
 */
export function listPathsWithChangedImports(previous: StoredInspectionMap, current: StoredInspectionMap): string[] {
	const previousFilesByPath = new Map(previous.files.map((mapFile) => [mapFile.path, mapFile]))
	const toImportsKey = ({ references, unresolved }: StoredInspectionMapFile): string =>
		JSON.stringify([references, unresolved])

	// compare the imports of each file that has the same content
	const filesWithChangedImports = current.files.filter((mapFile) => {
		const previousFile = previousFilesByPath.get(mapFile.path)
		return previousFile?.hash === mapFile.hash && toImportsKey(previousFile) !== toImportsKey(mapFile)
	})
	return filesWithChangedImports.map((mapFile) => mapFile.path)
}

// what changed between the last read and this one
export type InspectionFileChanges = {
	// the new, edited and deleted files
	changedPaths: ReadonlySet<string>
	// the files whose issues need no new check, because nothing changed in the file, its imports or its direct neighbors
	unaffectedPaths: ReadonlySet<string>
}

/**
 * Compares the maps of two reads. A file's direct neighbors are the files that it imports or that import it in either
 * map, a deleted one included.
 */
export function compareInspectionMaps(
	previous: StoredInspectionMap,
	current: StoredInspectionMap,
): InspectionFileChanges {
	// find the files with other content, and those that only one map has
	const previousHashes = toMapFileHashes(previous)
	const currentHashes = toMapFileHashes(current)
	const mapPaths = new Set([...previousHashes.keys(), ...currentHashes.keys()])
	const changedPaths = new Set([...mapPaths].filter((path) => previousHashes.get(path) !== currentHashes.get(path)))

	// leave out the files that changed, that import other files than before, or that have a changed neighbor
	const affectedPaths = new Set([...changedPaths, ...listPathsWithChangedImports(previous, current)])
	for (const mapFile of [...previous.files, ...current.files]) {
		if ([...mapFile.references, ...mapFile.callers].some((neighborPath) => changedPaths.has(neighborPath))) {
			affectedPaths.add(mapFile.path)
		}
	}
	return { changedPaths, unaffectedPaths: mapPaths.difference(affectedPaths) }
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

// Discard whole-file dispatch evidence before storing a baseline or showing an excerpt.
function withoutDispatch({
	jobHandlers: _handlers,
	submittedJobs: _jobs,
	...file
}: InspectionRepositoryMapFile): InspectionRepositoryMapFile {
	return file
}

function limitMapFile(mapFile: InspectionRepositoryMapFile, visibleText: string): InspectionRepositoryMapFile {
	// a file seen whole keeps every entry
	if (isWholeFile(mapFile, visibleText)) {
		return mapFile
	}

	// keep the entries of the visible lines. a quote counts the bytes of the visible text
	const isLineVisible = toLineVisibility(mapFile, visibleText)
	return {
		...withoutDispatch(mapFile),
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
export function toMapFileHashes(map: StoredInspectionMap): Map<string, string> {
	return new Map(map.files.map((mapFile) => [mapFile.path, mapFile.hash]))
}

// the names that a map's files declare and export, by the file's path
export type MapSymbolNames = {
	// every symbol's name, a member's included
	declaredNamesByPath: Map<string, Set<string>>
	// the names that a call through re-exports can reach: the exported symbols and the methods of an exported symbol
	exportedNamesByPath: Map<string, Set<string>>
	// every name that some file exports
	exportedNames: Set<string>
}

/**
 * Returns the names that a map's files declare and export. A private declaration that shares a called name is never
 * a callee, because no import reaches it.
 */
export function toMapSymbolNames(map: StoredInspectionMap): MapSymbolNames {
	// index each file's declared and exported names by its path
	const declaredNamesByPath = new Map<string, Set<string>>()
	const exportedNamesByPath = new Map<string, Set<string>>()
	for (const mapFile of map.files) {
		// count a method as exported if its container is an exported symbol of the same file
		const exportedSymbolNames = new Set(
			mapFile.symbols.filter((sourceSymbol) => sourceSymbol.exported).map((sourceSymbol) => sourceSymbol.name),
		)
		const exportedMethodSymbols = mapFile.symbols.filter(
			(sourceSymbol) =>
				sourceSymbol.kind === "method" && !!sourceSymbol.container && exportedSymbolNames.has(sourceSymbol.container),
		)
		declaredNamesByPath.set(mapFile.path, new Set(mapFile.symbols.map((sourceSymbol) => sourceSymbol.name)))
		exportedNamesByPath.set(
			mapFile.path,
			exportedSymbolNames.union(new Set(exportedMethodSymbols.map((sourceSymbol) => sourceSymbol.name))),
		)
	}
	// collect every name that some file exports
	const exportedNames = new Set(
		[...exportedNamesByPath.values()].flatMap((fileExportedNames) => [...fileExportedNames]),
	)
	return { declaredNamesByPath, exportedNamesByPath, exportedNames }
}

/**
 * Checks whether a call reaches its symbol through re-exports: the file that the call names declares no such name, and
 * some file exports it.
 */
export function isCallThroughReexports(sourceCall: StoredInspectionCall, symbolNames: MapSymbolNames): boolean {
	return (
		symbolNames.exportedNames.has(sourceCall.name) &&
		!symbolNames.declaredNamesByPath.get(sourceCall.path)?.has(sourceCall.name)
	)
}

// the key of a call's name and the file that the call's import names
export function toInspectionCallKey(sourceCall: StoredInspectionCall): string {
	return `${sourceCall.path}\0${sourceCall.name}`
}

/**
 * Returns the map for a read's evidence to store. Each file keeps its calls through re-exports once, without their
 * lines, because the next read compares only those calls.
 */
export function toStoredInspectionMap(map: InspectionRepositoryMap): StoredInspectionMap {
	// keep each file's entries with only its calls through re-exports
	const symbolNames = toMapSymbolNames(map)
	return {
		...map,
		files: map.files.map((mapFile) => {
			// keep the first call through re-exports of each name and path, in the source reader's order
			const storedCallsByKey = new Map(
				mapFile.calls
					.filter((sourceCall) => isCallThroughReexports(sourceCall, symbolNames))
					.map(({ name, path }) => [toInspectionCallKey({ name, path }), { name, path }]),
			)
			return { ...withoutDispatch(mapFile), calls: [...storedCallsByKey.values()] }
		}),
	}
}
