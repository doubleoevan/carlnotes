// what the Quality checks keep of a snapshot after one pass over its files. each file is read once as the file arrives.
// the checks hold no source text. their memory does not grow with the selection's size

import { posix } from "node:path"
import { createMemoryCollection } from "@carlnotes/server/memoryCollection"
import { readComponentScripts } from "./componentFiles"
import { isGeneratedCsharp } from "./generatedCsharp"
import { isGoPath, isGoProgramFile } from "./goModules"
import { createCloneFinder, type InspectionClones } from "./inspectionClonePairs"
import { isCsharpPath, isPhpPath } from "./inspectionFileRules"
import type { InspectionRepositoryMapFile } from "./inspectionRepositoryMap"
import type { InspectionSourceRead } from "./inspectionSourceRead"
import { SCRIPT_PATH_PATTERN } from "./inspectionStaticChecks"
import { packageLockfileNames } from "./packageLockfiles"
import { isJvmPath, isPythonPackageFile, isRustPath } from "./packageManifestPaths"
import { isRubyPath } from "./rubyFilePaths"
import { isTraceableRustPackage, type RustPackageMaps, readRustPackageFacts } from "./rustPackageFacts"
import type { SnapshotFileSource } from "./snapshotStream"

export type QualityFileFacts = {
	// every path in the snapshot's order. a package file has its text and every other path has an empty string
	packageFiles: Map<string, string>
	// the Go files that start a program and whether a script loads a module by a name that no import shows
	goProgramPaths: Set<string>
	pythonEntryPaths?: Set<string>
	hasUnknownPythonLoader?: boolean
	hasUnknownLoader: boolean
	scriptLineCountsByPath?: Map<string, number>
	implicitComponentRoots?: Set<string>
	// each file's exported names that no importer's text holds and the files that an importer takes as a whole
	unusedExportNames: Map<string, Set<string>>
	wholeImportPaths: Set<string>
	// the C# files that a tool wrote. no check reports a lead for one
	generatedPaths: Set<string>
	inspectionClones: InspectionClones
} & RustPackageMaps

// the manifests, the lockfiles, the version pins and Knip's settings whose text the dependency checks read
const PACKAGE_FILE_NAMES = new Set([
	"package.json",
	"knip.json",
	"knip.jsonc",
	"go.sum",
	"go.work.sum",
	".bun-version",
	".nvmrc",
	"Package.resolved",
	"Podfile.lock",
	...packageLockfileNames,
])

// an import or an export of everything. the statement hides the names that the importing file uses
const WHOLE_IMPORT_PATTERN = /\b(?:export|import)\s*\*/

// a Rust use declaration up to its semicolon, and the glob that ends a path or a list item of one, as in `use store::*`
// and `use store::{rows::*}`. a glob hides the names that the file uses of the files that it imports
const RUST_USE_PATTERN = /\buse\s[^;]*/g
const RUST_GLOB_PATTERN = /(?:::|\{\s*|,\s*)\*/

// an include of another Rust file's text, which hides the names that the file uses in the same way
const RUST_INCLUDE_PATTERN = /\binclude!\s*[([{]/

// the Rust symbol kinds that Cleanup reports as an unused export. a public signature in the same file can need a
// type or a trait that no importer names
const RUST_REPORTED_EXPORT_KINDS = new Set(["function", "variable"])

// the attributes that leave the use of a Rust item unchanged. any other attribute can register the item with a
// linker or with a macro's generated code
const NON_REGISTERING_RUST_ATTRIBUTE_NAMES = new Set([
	"doc",
	"cfg",
	"allow",
	"warn",
	"deny",
	"forbid",
	"expect",
	"deprecated",
	"must_use",
	"inline",
	"cold",
	"track_caller",
	"target_feature",
])

// the path of each attribute in a text, as in `#[no_mangle]` and `#[tokio::main]`
const RUST_ATTRIBUTE_PATTERN = /#!?\[\s*([\w:]+)/g

// each word of a text, such as a name in a path
const WORD_PATTERN = /\w+/g

// a module loaded by a value instead of a quoted name
const UNKNOWN_LOADER_PATTERN = /\b(?:import|require)\s*\(\s*[^'"\s]/

/**
 * Finds the package boundary of a component or dynamic loader.
 */
export function findComponentPackageFolder(files: ReadonlyMap<string, string>, filePath: string): string {
	let folder = posix.dirname(filePath)
	while (folder !== "." && folder !== "/" && !files.has(posix.join(folder, "package.json"))) {
		folder = posix.dirname(folder)
	}
	return folder
}

function recordComponentLoader(
	facts: Pick<QualityFileFacts, "packageFiles" | "implicitComponentRoots">,
	path: string,
	text: string,
): void {
	if (!facts.implicitComponentRoots) {
		return
	}
	const folder = posix.dirname(path)
	// Protect the known folder of a literal glob, even across a package boundary.
	const pattern = /\b(?:import\.meta\.glob(?:Eager)?|require\.context)\s*\(\s*['"\x60](\.\.?\/[^'"\x60*$?{]*)/g
	for (const [loader, prefix] of text.matchAll(pattern)) {
		if (!prefix) {
			continue
		}
		// Resolve the directory part of the static prefix.
		const base = prefix.endsWith("/") || loader.startsWith("require.context") ? prefix : posix.dirname(prefix)
		facts.implicitComponentRoots.add(posix.join(folder, base).replace(/\/$/, ""))
	}
	// A registration or an unknown pattern can cover any component in the package.
	if (
		/\b(?:app|Vue)\.component\s*\(|unplugin-vue-components|<component\s+[^>]*:is\b|\b(?:import\.meta\.glob|require\.context)\s*\((?!\s*['"\x60]\.\.?\/)/.test(
			text,
		) ||
		(posix.basename(path) === "package.json" && /"nuxt"\s*:/.test(text)) ||
		UNKNOWN_LOADER_PATTERN.test(text)
	) {
		facts.implicitComponentRoots.add(findComponentPackageFolder(facts.packageFiles, path))
	}
}

/**
 * Checks whether a path names a Java, Kotlin, PHP, C# or Ruby file. These languages load a class by its name, so a
 * framework can use a class that no selected file imports.
 */
export function isLoadedByClassName(filePath: string): boolean {
	return (
		filePath.endsWith(".swift") ||
		[isJvmPath, isPhpPath, isCsharpPath, isRubyPath].some((isLanguagePath) => isLanguagePath(filePath))
	)
}

/**
 * Reads every file once in the clone search's order and returns the facts that the Quality checks need.
 */
export async function readQualityFileFacts({
	inspectFile,
	files,
	paths,
	sourceRead,
}: {
	files: SnapshotFileSource
	inspectFile?: (path: string, text: string) => void
	// every path in the snapshot's order. the candidate limits keep the first candidates in that order
	paths: string[]
	sourceRead: Pick<InspectionSourceRead, "map" | "packageManifests">
}): Promise<QualityFileFacts> {
	const cloneFinder = createCloneFinder()
	const repositoryMap = sourceRead.map
	const collectMemory = createMemoryCollection()
	const mapFilesByPath = new Map<string, InspectionRepositoryMapFile>()
	const unusedExportNames = new Map<string, Set<string>>()
	const rustFacts = readRustPackageFacts(sourceRead, paths)
	// Avoid a separate path tuple and an empty set for every script in a large selection.
	for (const file of repositoryMap.files) {
		mapFilesByPath.set(file.path, file)
		if (SCRIPT_PATH_PATTERN.test(file.path) && (!file.callers.length || !file.symbols.length)) {
			continue
		}
		unusedExportNames.set(file.path, toReportedExportNames(file, rustFacts))
	}
	// Keep the snapshot order without materializing a second list of entries.
	const packageFiles = new Map<string, string>()
	for (const path of paths) {
		packageFiles.set(path, "")
	}
	const fileFacts: Omit<QualityFileFacts, "inspectionClones"> = {
		packageFiles,
		goProgramPaths: new Set(),
		pythonEntryPaths: new Set(),
		hasUnknownLoader: false,
		scriptLineCountsByPath: new Map(),
		implicitComponentRoots: new Set(),
		...rustFacts,
		unusedExportNames,
		wholeImportPaths: new Set(),
		generatedPaths: new Set(),
	}
	const rustPathsByExportName = toRustPathsByExportName(fileFacts.unusedExportNames)

	// take each check's facts from a file before the next file arrives
	for await (const [filePath, fileText] of files) {
		// leave the code that a tool wrote out of every check
		if (isGeneratedCsharp(filePath, fileText)) {
			fileFacts.generatedPaths.add(filePath)
			continue
		}
		inspectFile?.(filePath, fileText)
		cloneFinder.addFile(filePath, addComponentFacts(fileFacts, filePath, fileText))
		if (
			// Include constraints when checking direct Python declarations.
			isPythonPackageFile(filePath) ||
			PACKAGE_FILE_NAMES.has(posix.basename(filePath))
		) {
			fileFacts.packageFiles.set(filePath, fileText)
		}

		// add the facts of a source file. a file outside the map is not a source file. a Java, Kotlin, PHP, C# or Ruby file
		// adds none, because the map cannot see what loads a class. their `require` loads no JavaScript or TypeScript file
		const mapFile = mapFilesByPath.get(filePath)
		if (mapFile && !isLoadedByClassName(filePath)) {
			addSourceFacts({ fileFacts, mapFile, fileText, rustPathsByExportName })
		}
	}
	// Release the file index before collecting clone pairs and checking reachability.
	mapFilesByPath.clear()
	collectMemory()
	return { ...fileFacts, inspectionClones: cloneFinder.finish() }
}

// add a component's script lines and its loaders to the facts. returns the code that the clone search compares
function addComponentFacts(
	fileFacts: Omit<QualityFileFacts, "inspectionClones">,
	filePath: string,
	fileText: string,
): string {
	const { sourceCode, scriptLineCount } = readComponentScripts(filePath, fileText)
	if (scriptLineCount !== undefined) {
		fileFacts.scriptLineCountsByPath?.set(filePath, scriptLineCount)
	}
	recordComponentLoader(fileFacts, filePath, fileText)
	return sourceCode
}

// the exported names of a file that Cleanup can report. a Rust file reports its functions, constants and statics
function toReportedExportNames(
	mapFile: InspectionRepositoryMapFile,
	{ rustPackagesByFolder, packageFoldersByRustPath }: RustPackageMaps,
): Set<string> {
	const isRustFile = isRustPath(mapFile.path)
	const rustPackage = rustPackagesByFolder.get(packageFoldersByRustPath.get(mapFile.path) ?? "")
	// code outside the selection can use the public items of a Rust library that a registry can receive, and a package
	// that the map shows in part can use its own
	if (isRustFile && (!isTraceableRustPackage(rustPackage) || rustPackage.isImportableOutsideSelection)) {
		return new Set()
	}

	// keep the names of the kinds that Cleanup reports
	const reportedSymbols = mapFile.symbols.filter(({ kind }) => !isRustFile || RUST_REPORTED_EXPORT_KINDS.has(kind))
	return new Set(reportedSymbols.map((reportedSymbol) => reportedSymbol.name))
}

// the Rust files that each reported name belongs to
function toRustPathsByExportName(unusedExportNames: Map<string, Set<string>>): Map<string, string[]> {
	const rustPathsByExportName = new Map<string, string[]>()

	// add each Rust file to the paths of its every reported name
	for (const [filePath, exportNames] of unusedExportNames) {
		for (const exportName of isRustPath(filePath) ? exportNames : []) {
			rustPathsByExportName.getOrInsertComputed(exportName, () => []).push(filePath)
		}
	}
	return rustPathsByExportName
}

// whether a file imports everything of the files that it names
function hasWholeFileImport({ path }: InspectionRepositoryMapFile, fileText: string): boolean {
	if (!isRustPath(path)) {
		return path.endsWith("__init__.py") || WHOLE_IMPORT_PATTERN.test(fileText)
	}
	// split the declarations first, so a text of many use words and no semicolon is read once
	const useDeclarations = fileText.match(RUST_USE_PATTERN) ?? []
	return (
		useDeclarations.some((useDeclaration) => RUST_GLOB_PATTERN.test(useDeclaration)) ||
		RUST_INCLUDE_PATTERN.test(fileText)
	)
}

// keep the Rust items whose every attribute leaves their use unchanged. a linker or a macro can use any other item
function addRustFacts(
	fileFacts: Omit<QualityFileFacts, "inspectionClones">,
	mapFile: InspectionRepositoryMapFile,
	fileText: string,
): void {
	const unusedNames = fileFacts.unusedExportNames.get(mapFile.path)
	if (!unusedNames?.size) {
		return
	}

	// read the attributes between the first line that belongs to an item and the item's own line
	const fileLines = fileText.split("\n")
	for (const { name, startLine, line } of mapFile.symbols) {
		const leadingText = fileLines.slice((startLine ?? line) - 1, line).join("\n")
		const attributeNames = [...leadingText.matchAll(RUST_ATTRIBUTE_PATTERN)].map(
			([, attributePath = ""]) => attributePath,
		)

		// take the item out of the report if one of its attributes can register the item
		if (attributeNames.some((attributeName) => !NON_REGISTERING_RUST_ATTRIBUTE_NAMES.has(attributeName))) {
			unusedNames.delete(name)
		}
	}
}

// cross off each word of a Rust file that has a path which nothing explains, such as `orders::run` in a macro's body.
// the path can lead to any file, so an exported name of another file counts as used if this text holds it
function crossOffUnexplainedUses(
	{ unusedExportNames }: Pick<QualityFileFacts, "unusedExportNames">,
	{ path, hasUnknownPackageUse }: InspectionRepositoryMapFile,
	fileText: string,
	rustPathsByExportName: Map<string, string[]>,
): void {
	for (const word of hasUnknownPackageUse ? new Set(fileText.match(WORD_PATTERN)) : []) {
		// the name's own declaration proves no use
		const { own: ownPaths = [], other: otherPaths = [] } = Object.groupBy(
			rustPathsByExportName.get(word) ?? [],
			(declaringPath) => (declaringPath === path ? "own" : "other"),
		)
		for (const otherPath of otherPaths) {
			unusedExportNames.get(otherPath)?.delete(word)
		}

		// cross off each declaration once, because a thousand files can declare one name and hold it
		if (otherPaths.length) {
			rustPathsByExportName.set(word, ownPaths)
		}
	}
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
	rustPathsByExportName,
}: {
	fileFacts: Omit<QualityFileFacts, "inspectionClones">
	mapFile: InspectionRepositoryMapFile
	fileText: string
	rustPathsByExportName: Map<string, string[]>
}): void {
	// read the facts of the file's own language
	if (mapFile.path.endsWith(".py")) {
		addPythonFacts(fileFacts, mapFile, fileText)
	} else if (isRustPath(mapFile.path)) {
		addRustFacts(fileFacts, mapFile, fileText)
		crossOffUnexplainedUses(fileFacts, mapFile, fileText, rustPathsByExportName)
	} else if (!isGoPath(mapFile.path)) {
		// a script can load any file through an import or a require whose argument is no literal
		fileFacts.hasUnknownLoader ||= UNKNOWN_LOADER_PATTERN.test(fileText)
	} else if (isGoProgramFile(fileText)) {
		fileFacts.goProgramPaths.add(mapFile.path)
	}

	// cross off the names that this file uses of each file that it imports. a file that is taken as a whole reports none
	const { wholeImportPaths } = fileFacts
	const isWholeFileImporter = hasWholeFileImport(mapFile, fileText)
	for (const importedPath of mapFile.references) {
		if (isWholeFileImporter || wholeImportPaths.has(importedPath)) {
			wholeImportPaths.add(importedPath)
			continue
		}

		// remove each name that appears anywhere in the file. the name counts as used
		const unusedNames = fileFacts.unusedExportNames.get(importedPath)
		for (const exportedName of unusedNames ?? []) {
			if (fileText.includes(exportedName)) {
				unusedNames?.delete(exportedName)
			}
		}
	}

	// cross off each called name that the text can leave out, as in serde's `with`, which names only the module
	for (const { path, name } of mapFile.calls) {
		fileFacts.unusedExportNames.get(path)?.delete(name)
	}
}
