// the files that an incremental read widens a change to. they are the imports, importers and callers through re-exports
// of each changed or removed file in the previous and the current map. the ordinary finder also reads the callers of
// those callers for an exported file
import {
	isCallThroughReexports,
	type StoredInspectionCall,
	type StoredInspectionMap,
	type StoredInspectionMapFile,
	toInspectionCallKey,
	toMapSymbolNames,
} from "./inspectionRepositoryMap"

// the most files that one call's walk through re-exports visits. a call past it reaches only the file it names
const MAXIMUM_REEXPORT_WALK_FILES = 1000

// the most imports that the walks of one map read together. a call past it reaches only the file it names
const MAXIMUM_MAP_REEXPORT_WALK_IMPORTS = 2_000_000

// the most files that one call reaches. a name that more files export at one level reaches only the file it names
const MAXIMUM_CALLEE_FILES = 8

type InspectionReadNeighborsOptions = {
	previousMap: StoredInspectionMap
	currentMap: StoredInspectionMap
	// the changed and the removed files
	seedPaths: readonly string[]
	// whether to leave out the callers of the direct callers
	isFirstEdgeOnly?: boolean
}

/**
 * Returns the paths that the changed and removed files reach in either map. Each seed adds its imports and its direct
 * callers, which are its importers and the files whose calls reach it through re-exports. Unless only the first edge is
 * asked for, a seed that exports a symbol or has queries also adds the direct callers of its direct callers, read from
 * the current map.
 */
export function toInspectionReadNeighbors({
	previousMap,
	currentMap,
	seedPaths,
	isFirstEdgeOnly = false,
}: InspectionReadNeighborsOptions): Set<string> {
	// index both maps and their callers through re-exports
	const currentCallerIndex = toCallerIndex(currentMap)
	const previousCallerIndex = toCallerIndex(previousMap)
	// walk each seed in each map that has it
	const neighborPaths = new Set<string>()
	const contractCallerPaths = new Set<string>()
	for (const seedPath of seedPaths) {
		for (const { filesByPath, toDirectCallerPaths } of [currentCallerIndex, previousCallerIndex]) {
			const seedFile = filesByPath.get(seedPath)
			if (!seedFile) {
				continue
			}
			// add the first edge, the seed's imports and direct callers in this map
			const seedCallerPaths = toDirectCallerPaths(seedPath)
			addPaths(neighborPaths, seedFile.references)
			addPaths(neighborPaths, seedCallerPaths)
			// keep the direct callers of an exported contract for the second edge
			const isContract = seedFile.queries.length > 0 || seedFile.symbols.some((sourceSymbol) => sourceSymbol.exported)
			if (isContract && !isFirstEdgeOnly) {
				addPaths(contractCallerPaths, seedCallerPaths)
			}
		}
	}
	// Preserve old implementations after a deletion or a change of protocol.
	addSwiftImplementations(neighborPaths, previousCallerIndex, seedPaths)
	addSwiftImplementations(neighborPaths, currentCallerIndex, seedPaths)
	// add the second edge, the current callers of each contract's callers. each caller is read once
	for (const callerPath of contractCallerPaths) {
		addPaths(neighborPaths, currentCallerIndex.toDirectCallerPaths(callerPath))
	}
	return neighborPaths
}

// a map's files by path and a lookup of each file's direct callers
type CallerIndex = {
	swiftCallers: Map<string, Set<string>>
	filesByPath: Map<string, StoredInspectionMapFile>
	toDirectCallerPaths: (filePath: string) => string[]
}

function swiftDispatchNames(file: StoredInspectionMapFile): string[] {
	const prefix = "Swift dispatch: "
	return file.unresolved.filter((name) => name.startsWith(prefix)).map((name) => name.slice(prefix.length))
}

// Follow possible methods in the reverse direction without recording a speculative call.
function addSwiftImplementations(paths: Set<string>, index: CallerIndex, seedPaths: readonly string[]): void {
	// Group the changed references and methods before searching the entire map.
	const { filesByPath } = index
	const references = new Set<string>()
	const methods = new Set<string>()
	for (const seedPath of seedPaths) {
		const seed = filesByPath.get(seedPath)
		if (seed?.language !== "swift") {
			continue
		}
		// A conformance and a call through a protocol both reference its declaration.
		addPaths(references, seed.references)
		addPaths(methods, swiftDispatchNames(seed))
	}
	// Read the protocol's callers and conforming types once, even for several changed methods.
	for (const path of references) {
		const declaration = filesByPath.get(path)
		if (declaration?.language === "swift" && declaration.symbols.some((symbol) => symbol.kind === "interface")) {
			addPaths(paths, declaration.callers)
		}
	}
	// Skip the map scan when every changed call was resolved.
	if (methods.size) {
		addSwiftMethodPaths(paths, index, methods)
	}
}

function addSwiftMethodPaths(
	paths: Set<string>,
	{ filesByPath, swiftCallers }: CallerIndex,
	methods: Set<string>,
): void {
	// Match all changed dispatch names in one pass over the compact map.
	const matchedNames = new Set<string>()
	for (const file of filesByPath.values()) {
		if (file.language !== "swift") {
			continue
		}
		// A shared field name alone does not identify a method or computed property.
		for (const symbol of file.symbols) {
			if (methods.has(symbol.name)) {
				paths.add(file.path)
				matchedNames.add(symbol.name)
			}
		}
	}
	// Visit a name's callers once even if many types implement that method.
	for (const name of matchedNames) {
		addPaths(paths, swiftCallers.get(name) ?? [])
	}
}

function swiftDispatchPaths(map: StoredInspectionMap): Map<string, Set<string>> {
	const callers = new Map<string, Set<string>>()
	for (const file of map.files) {
		if (file.language !== "swift") {
			continue
		}
		// Follow unresolved names without claiming a resolved call.
		for (const name of swiftDispatchNames(file)) {
			callers.getOrInsertComputed(name, () => new Set()).add(file.path)
		}
	}
	return callers
}

function possibleSwiftCallers(file: StoredInspectionMapFile | undefined, uses: Map<string, Set<string>>): string[] {
	if (file?.language !== "swift" || !uses.size) {
		return []
	}
	return file.symbols.flatMap((symbol) => [...(uses.get(symbol.name) ?? [])])
}

function toCallerIndex(map: StoredInspectionMap): CallerIndex {
	// index the map's files and their callers through re-exports
	const filesByPath = new Map(map.files.map((mapFile) => [mapFile.path, mapFile]))
	const reexportCallersByPath = toReexportCallersByPath(map, filesByPath)
	// Index possible dispatch separately so no ambiguous call becomes verification evidence.
	const swiftCallers = swiftDispatchPaths(map)
	return {
		swiftCallers,
		filesByPath,
		toDirectCallerPaths: (filePath) => [
			...(filesByPath.get(filePath)?.callers ?? []),
			...(reexportCallersByPath.get(filePath) ?? []),
			...possibleSwiftCallers(filesByPath.get(filePath), swiftCallers),
		],
	}
}

/**
 * Returns, by path, the files whose calls reach each file through re-exports. A call that names the file declaring its
 * symbol adds nothing, because the calling file already imports that file.
 */
export function toReexportCallersByPath(
	map: StoredInspectionMap,
	filesByPath: ReadonlyMap<string, StoredInspectionMapFile> = new Map(
		map.files.map((mapFile) => [mapFile.path, mapFile]),
	),
): Map<string, Set<string>> {
	// index the names, and limit the imports that the map's walks read
	const symbolNames = toMapSymbolNames(map)
	const walkBudget: WalkBudget = { remainingImportCount: MAXIMUM_MAP_REEXPORT_WALK_IMPORTS }
	const calleePathsByCall = new Map<string, string[]>()
	const reexportCallersByPath = new Map<string, Set<string>>()
	// read only the calls through re-exports
	for (const mapFile of map.files) {
		for (const sourceCall of mapFile.calls ?? []) {
			if (!isCallThroughReexports(sourceCall, symbolNames)) {
				continue
			}
			// resolve each name and named file once
			const callKey = toInspectionCallKey(sourceCall)
			const calleePaths =
				calleePathsByCall.get(callKey) ??
				findCalleePaths(sourceCall, filesByPath, symbolNames.exportedNamesByPath, walkBudget)
			calleePathsByCall.set(callKey, calleePaths)
			// record the calling file as a caller of each callee
			for (const calleePath of calleePaths) {
				reexportCallersByPath.set(calleePath, (reexportCallersByPath.get(calleePath) ?? new Set()).add(mapFile.path))
			}
		}
	}
	return reexportCallersByPath
}

// the imports that the walks of one map may still read
type WalkBudget = { remainingImportCount: number }

// the files that export the called name at the first level of imports that has one. the named file if no level within
// the walk's limits has one, or if more files at that level export the name than one call reaches
function findCalleePaths(
	sourceCall: StoredInspectionCall,
	filesByPath: ReadonlyMap<string, StoredInspectionMapFile>,
	exportedNamesByPath: ReadonlyMap<string, ReadonlySet<string>>,
	walkBudget: WalkBudget,
): string[] {
	// walk the imports level by level. a visited file is not walked again, so a cycle of re-exports ends
	const visitedPaths = new Set([sourceCall.path])
	let levelPaths = [sourceCall.path]
	while (levelPaths.length && visitedPaths.size <= MAXIMUM_REEXPORT_WALK_FILES && walkBudget.remainingImportCount > 0) {
		// mark the next level visited
		levelPaths = toUnvisitedImports(levelPaths, filesByPath, visitedPaths, walkBudget)
		addPaths(visitedPaths, levelPaths)
		// return the exporting files of the first level that has one, or the named file past the callee limit
		const exportingPaths = levelPaths.filter((levelPath) => exportedNamesByPath.get(levelPath)?.has(sourceCall.name))
		if (exportingPaths.length) {
			return exportingPaths.length > MAXIMUM_CALLEE_FILES ? [sourceCall.path] : exportingPaths
		}
	}
	return [sourceCall.path]
}

// the imports of a level's files that no level has visited, each once and in the level's order. every import that the
// level's files list counts against the map's walk budget
function toUnvisitedImports(
	levelPaths: readonly string[],
	filesByPath: ReadonlyMap<string, StoredInspectionMapFile>,
	visitedPaths: ReadonlySet<string>,
	walkBudget: WalkBudget,
): string[] {
	// count the level's imports against the walk budget
	const importedPaths = levelPaths.flatMap((levelPath) => filesByPath.get(levelPath)?.references ?? [])
	walkBudget.remainingImportCount -= importedPaths.length
	return [...new Set(importedPaths.filter((importedPath) => !visitedPaths.has(importedPath)))]
}

function addPaths(paths: Set<string>, addedPaths: Iterable<string>): void {
	for (const addedPath of addedPaths) {
		paths.add(addedPath)
	}
}
