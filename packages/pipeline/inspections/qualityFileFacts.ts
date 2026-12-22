// what the Quality checks keep of a snapshot after one pass over its files. each file is read once as the file arrives.
// the checks hold no source text. their memory does not grow with the selection's size
import { posix } from "node:path"
import { isGoPath, isGoProgramFile } from "./goModules"
import { createCloneFinder, type InspectionClones } from "./inspectionClonePairs"
import type { InspectionRepositoryMap, InspectionRepositoryMapFile } from "./inspectionRepositoryMap"
import { packageLockfileNames } from "./packageLockfiles"
import { isPythonPackageFile } from "./packageManifestPaths"
import type { SnapshotFileSource } from "./snapshotStream"

export type QualityFileFacts = {
	// every path in the snapshot's order. a package file has its text and every other path has an empty string
	packageFiles: Map<string, string>
	// the Go files that start a program and whether a script loads a module by a name that no import shows
	goProgramPaths: Set<string>
	pythonEntryPaths?: Set<string>
	hasUnknownPythonLoader?: boolean
	hasUnknownLoader: boolean
	// each file's exported names that no importer's text holds and the files that an importer takes as a whole
	unusedExportNames: Map<string, Set<string>>
	wholeImportPaths: Set<string>
	inspectionClones: InspectionClones
}

// the manifests, the lockfiles, the version pins and Knip's settings whose text the dependency checks read
const PACKAGE_FILE_NAMES = new Set([
	"package.json",
	"knip.json",
	"knip.jsonc",
	"go.sum",
	"go.work.sum",
	".bun-version",
	".nvmrc",
	...packageLockfileNames,
])

// an import or an export of everything. the statement hides the names that the importing file uses
const WHOLE_IMPORT_PATTERN = /\b(?:export|import)\s*\*/

// a module loaded by a value instead of a quoted name
const UNKNOWN_LOADER_PATTERN = /\b(?:import|require)\s*\(\s*[^'"\s]/

/**
 * Reads every file once in the clone search's order and returns the facts that the Quality checks need.
 */
export async function readQualityFileFacts({
	files,
	paths,
	repositoryMap,
}: {
	files: SnapshotFileSource
	// every path in the snapshot's order. the candidate limits keep the first candidates in that order
	paths: string[]
	repositoryMap: InspectionRepositoryMap
}): Promise<QualityFileFacts> {
	const cloneFinder = createCloneFinder()
	const mapFilesByPath = new Map(repositoryMap.files.map((mapFile) => [mapFile.path, mapFile]))
	const fileFacts: Omit<QualityFileFacts, "inspectionClones"> = {
		packageFiles: new Map(paths.map((path) => [path, ""])),
		goProgramPaths: new Set(),
		pythonEntryPaths: new Set(),
		hasUnknownLoader: false,
		unusedExportNames: new Map(
			repositoryMap.files.map((mapFile) => [mapFile.path, new Set(mapFile.symbols.map((symbol) => symbol.name))]),
		),
		wholeImportPaths: new Set(),
	}

	// take each check's facts from a file before the next file arrives
	for await (const [filePath, fileText] of files) {
		cloneFinder.addFile(filePath, fileText)
		if (
			// Include constraints when checking direct Python declarations.
			isPythonPackageFile(filePath) ||
			PACKAGE_FILE_NAMES.has(posix.basename(filePath))
		) {
			fileFacts.packageFiles.set(filePath, fileText)
		}

		// add the facts of a source file. a file outside the map is not a source file
		const mapFile = mapFilesByPath.get(filePath)
		if (mapFile) {
			addSourceFacts({ fileFacts, mapFile, fileText })
		}
	}
	return { ...fileFacts, inspectionClones: cloneFinder.finish() }
}

// what one source file shows about itself and about the files that it imports
function addPythonFacts(
	fileFacts: Omit<QualityFileFacts, "inspectionClones">,
	mapFile: InspectionRepositoryMapFile,
	fileText: string,
): void {
	// Keep library exports, scripts, framework entry points and dynamically loaded modules reachable.
	const hasDynamicPythonLoader = /(?:\b(?:import_module|__import__)|(?<![\w.])(?:builtins\.)?exec)\s*\(/.test(fileText)
	fileFacts.hasUnknownPythonLoader ||= hasDynamicPythonLoader || mapFile.unresolved.length > 0
	// Retain conventional and decorated entry points.
	if (
		/(?:^|\/)(?:__main__|main|manage|asgi|wsgi|conftest|test_[^/]+|[^/]+_test)\.py$/.test(mapFile.path) ||
		/__name__\s*==\s*["']__main__/.test(fileText) ||
		/@\w+\.(?:get|post|route|task)\b/.test(fileText)
	) {
		fileFacts.pythonEntryPaths?.add(mapFile.path)
	}
}

function addSourceFacts({
	fileFacts,
	mapFile,
	fileText,
}: {
	fileFacts: Omit<QualityFileFacts, "inspectionClones">
	mapFile: InspectionRepositoryMapFile
	fileText: string
}): void {
	if (mapFile.path.endsWith(".py")) {
		addPythonFacts(fileFacts, mapFile, fileText)
	} else if (!isGoPath(mapFile.path)) {
		fileFacts.hasUnknownLoader ||= UNKNOWN_LOADER_PATTERN.test(fileText)
	} else if (isGoProgramFile(fileText)) {
		fileFacts.goProgramPaths.add(mapFile.path)
	}

	// cross off the names that this file uses of each file that it imports
	const importsWholeFiles = mapFile.path.endsWith("__init__.py") || WHOLE_IMPORT_PATTERN.test(fileText)
	for (const importedPath of mapFile.references) {
		if (importsWholeFiles) {
			fileFacts.wholeImportPaths.add(importedPath)
		}

		// remove each name that appears anywhere in the file. the name counts as used
		const unusedNames = fileFacts.unusedExportNames.get(importedPath) ?? new Set()
		for (const exportedName of unusedNames) {
			if (fileText.includes(exportedName)) {
				unusedNames.delete(exportedName)
			}
		}
	}
}
