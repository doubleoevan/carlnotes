import { posix } from "node:path"
import type { InspectionSubject } from "@carlnotes/contracts/inspections"
import { createMemoryCollection } from "@carlnotes/server/memoryCollection"
import { isGoPath } from "./goModules"
import { unguidedModules } from "./inspectionAgentReadiness"
import { toCloneSearchOrder } from "./inspectionClonePairs"
import { isCsharpPath, isPhpPath } from "./inspectionFileRules"
import { type InspectionRepositoryMapFile, limitInspectionMap } from "./inspectionRepositoryMap"
import { type InspectionRulebook, readInspectionRulebook } from "./inspectionRulebook"
import type { InspectionSourceRead } from "./inspectionSourceRead"
import { type InspectionFindingCandidate, qualityCandidateLimit, SCRIPT_PATH_PATTERN } from "./inspectionStaticChecks"
import { isJvmPath, isJvmSourcePath, isRustPath } from "./packageManifestPaths"
import { createQualityComparisons, functionRanges } from "./qualityComparisons"
import { isLoadedByClassName, readQualityFileFacts } from "./qualityFileFacts"
import { collectQualityInspectionFindingCandidates } from "./qualityInspectionFindingCandidates"
import { isGemManifest, isRubyPath } from "./rubyFilePaths"
import type { SnapshotFile, SnapshotFileSource } from "./snapshotStream"

export type ReportInspectionFindingCandidate = (
	subject: InspectionSubject,
	path: string,
	line: number,
	checkName: InspectionFindingCandidate<"quality">["checkName"],
	checkObservation: string,
	matchingLocation?: { path: string; line: number },
) => void

// the Quality checks take every path, what the source reader found and the repository's guides beside the files
export type QualityStaticChecksRequest = {
	allLeads?: boolean
	paths: string[]
	sourceRead: InspectionSourceRead
	rulebook: InspectionRulebook
	symbolCopies?: [number, number][]
	functionRangesByPath?: ReturnType<typeof functionRanges>
	missingGuides?: {
		firstEntrySite: { path: string; line: number }
		secondEntrySite: { path: string; line: number }
		moduleCountsJson: string
	}[]
}

// use the same module size, guide test and entry order as verification
function missingModuleGuides(
	files: Map<string, string>,
	sourceRead: InspectionSourceRead,
): NonNullable<QualityStaticChecksRequest["missingGuides"]> {
	const mappedFilesByPath = new Map(
		sourceRead.map.files.filter((file) => files.has(file.path)).map((file) => [file.path, file]),
	)
	// find the first noncomment line in each entry file
	const entrySite = (path: string): { path: string; line: number } => {
		const line =
			files
				.get(path)
				?.split("\n")
				.findIndex((row) => row.trim() && !/^\s*(?:\/\/|\/\*|\*|#|--)/.test(row)) ?? -1
		return { path, line: Math.max(1, line + 1) }
	}
	// keep a second entry to support the guide threshold
	return unguidedModules(mappedFilesByPath, files).flatMap(({ entryPoints, sourceFiles, sourceLines }) => {
		const [firstEntryPath, secondEntryPath] = entryPoints
		if (!firstEntryPath || !secondEntryPath) {
			return []
		}
		// share only the qualifying counts and the entry locations
		const moduleCountsJson = JSON.stringify({ sourceFiles, sourceLines, localGuides: 0, entries: entryPoints.length })
		return [
			{ firstEntrySite: entrySite(firstEntryPath), secondEntrySite: entrySite(secondEntryPath), moduleCountsJson },
		]
	})
}

// the functions that serde calls of the module that its `with` attribute names. the attribute's text holds neither name
const SERDE_MODULE_FUNCTION_NAMES = new Set(["serialize", "deserialize"])

// a file with more lines is a Structure lead
const LONG_FILE_LINES = 400

// the one empty list of the request. most lists of a map entry are empty, and a message holds one list once no matter
// how many entries name it
const EMPTY_LIST = Object.freeze([]) as never[]

// a Go file exports as many names as its package needs. a Rust module holds a type, its errors and its traits, and
// a Kotlin or C# file holds a family of small types by design. a Java file has one public top-level type
function hasNoExportLimit(filePath: string): boolean {
	return isGoPath(filePath) || isRustPath(filePath) || isJvmPath(filePath) || isCsharpPath(filePath)
}

// the file's own public declarations. a member of a class is left out, and so is a function of a PHP file
function listPublicDeclarations(mapFile: InspectionRepositoryMapFile): typeof mapFile.symbols {
	if (isRubyPath(mapFile.path)) {
		return listRubyTypes(mapFile)
	}

	// a component, a hook or a class has a name of its own shape in the other languages
	const isPhpFile = isPhpPath(mapFile.path)
	return mapFile.symbols.filter(
		(fileSymbol) =>
			fileSymbol.exported &&
			!fileSymbol.container &&
			(isPhpFile ? fileSymbol.kind !== "function" : /^(?:[A-Z]|use[A-Z])/.test(fileSymbol.name)),
	)
}

// the classes and modules of a Ruby file at its top level or in its modules. a module with no method of its own is a
// namespace, and a class with no body, such as an error, is no reason to split a file
function listRubyTypes({ symbols }: InspectionRepositoryMapFile): typeof symbols {
	const moduleNames = new Set(symbols.filter((fileSymbol) => fileSymbol.kind === "module").map(({ name }) => name))
	const methodOwners = new Set(symbols.filter(({ kind }) => kind === "method").map(({ container }) => container))
	return symbols.filter(({ name, kind, container, line, endLine }) => {
		const isCountedSymbol = kind === "module" ? methodOwners.has(name) : kind === "class" && endLine - line > 1
		return isCountedSymbol && (!container || moduleNames.has(container))
	})
}

// how many public declarations a file of the request has. the request lists no other symbol of a file that is loaded by
// class name
function countPublicDeclarations(mapFile: InspectionRepositoryMapFile): number {
	return (isLoadedByClassName(mapFile.path) ? mapFile.symbols : listPublicDeclarations(mapFile)).length
}

// the symbols of a file that a check reads
function importableSymbols(file: InspectionRepositoryMapFile): typeof file.symbols {
	// list only what the checks count, the public declarations of a file that has a limit for them or too many lines
	if (isLoadedByClassName(file.path)) {
		return !hasNoExportLimit(file.path) || file.lines > LONG_FILE_LINES ? listPublicDeclarations(file) : []
	}
	const exported = file.symbols.filter((symbol) => symbol.exported && symbol.kind !== "method")
	if (!file.path.endsWith(".py")) {
		return exported
	}
	// Keep the last binding of a module name, as Python does at import time.
	return Array.from(new Map(exported.map((symbol) => [symbol.name, symbol])).values())
}

// a list with an item, or the one empty list
function shareEmptyList<Item>(items: Item[]): Item[] {
	return items.length ? items : EMPTY_LIST
}

/**
 * Returns the Quality checks' request with only what the checks use. Returns the files in the checks' reading order.
 */
export function toQualityStaticChecksInput(
	files: Map<string, string>,
	sourceRead: InspectionSourceRead,
): { request: QualityStaticChecksRequest; files: SnapshotFile[] } {
	// keep the map entries of the script, Python, Go, Rust, Java, Kotlin, PHP, C# and Ruby files alone. the checks read
	// the imports between these files. a Gradle build script, a Gemfile and a gemspec are manifests, so their entries are
	// left out
	const mappedSourceFiles = new Map(
		[...files].filter(
			([filePath]) =>
				SCRIPT_PATH_PATTERN.test(filePath) ||
				filePath.endsWith(".swift") ||
				filePath.endsWith(".py") ||
				[isGoPath, isRustPath, isJvmSourcePath, isPhpPath, isCsharpPath].some((isSourcePath) =>
					isSourcePath(filePath),
				) ||
				(isRubyPath(filePath) && !isGemManifest(filePath)),
		),
	)
	const { files: mapFiles, ...mapFields } = limitInspectionMap(sourceRead.map, mappedSourceFiles)

	// keep the names that another file can import and one importing file. drop the file's signals and hash.
	// a method is called through its value. the name of a method alone proves nothing.
	// the checks find a called name in the caller's text, so keep only the calls whose names the text can leave out
	const checkedFiles = mapFiles.map((mapFile) => ({
		...mapFile,
		hash: "",
		symbols: shareEmptyList(importableSymbols(mapFile)),
		references: shareEmptyList(mapFile.references),
		callers: shareEmptyList(mapFile.callers.slice(0, 1)),
		calls: shareEmptyList(mapFile.calls.filter(({ name }) => SERDE_MODULE_FUNCTION_NAMES.has(name))),
		routes: EMPTY_LIST,
		jobs: EMPTY_LIST,
		queries: EMPTY_LIST,
		// drop the imports that a Java, Kotlin, PHP, C# or Ruby file resolves to no selected file. the dependency checks
		// compare imports with npm, Go and Python declarations, and an import of these languages names none of those packages
		unresolved: isLoadedByClassName(mapFile.path) ? EMPTY_LIST : shareEmptyList(mapFile.unresolved),
		resolvedPackages: isLoadedByClassName(mapFile.path) ? EMPTY_LIST : shareEmptyList(mapFile.resolvedPackages ?? []),
	}))

	// keep one call site for each package and folder. one call site proves that the folder's workspace uses the package
	const importedPackageKeys = new Set<string>()
	const packageCallSites = sourceRead.packageCallSites.filter(({ ecosystem, packageName, filePath }) => {
		const importedPackageKey = JSON.stringify([ecosystem, packageName, posix.dirname(filePath)])
		const isFirstCall = !importedPackageKeys.has(importedPackageKey)
		importedPackageKeys.add(importedPackageKey)
		return isFirstCall
	})

	// the paths and the facts of the read beside the files in the clone search's order
	return {
		request: {
			paths: [...files.keys()],
			functionRangesByPath: functionRanges(mapFiles),
			missingGuides: missingModuleGuides(files, sourceRead),
			sourceRead: { ...sourceRead, map: { ...mapFields, files: checkedFiles }, packageCallSites },
			rulebook: readInspectionRulebook(files),
		},
		files: toCloneSearchOrder(files),
	}
}

// Exclude languages whose compilers disallow package cycles or resolve references without imports.
function indexImportEdges(files: readonly InspectionRepositoryMapFile[]): Map<string, readonly string[]> {
	const importEdges = new Map<string, readonly string[]>()
	// Skip empty entries without allocating a path and array pair for each file.
	for (const { path, references } of files) {
		if (references.length && !isGoPath(path) && !isRustPath(path) && !isLoadedByClassName(path)) {
			importEdges.set(path, references)
		}
	}
	return importEdges
}

// Use physical lines for ordinary modules and the script ranges for components.
function countCodeLines(
	scriptLineCountsByPath: ReadonlyMap<string, number> | undefined,
	path: string,
	fileLineCount: number,
): number {
	return scriptLineCountsByPath?.get(path) ?? fileLineCount
}

/**
 * Checks the files and their source read with no file resolver, config discovery or repository plugins.
 */
export async function runQualityStaticChecks(
	{
		paths,
		sourceRead,
		rulebook,
		functionRangesByPath = [],
		symbolCopies = [],
		missingGuides = [],
		allLeads = false,
	}: QualityStaticChecksRequest,
	files: SnapshotFileSource,
): Promise<{
	inspectionFindingCandidates: InspectionFindingCandidate<"quality">[]
	hasCompleteDuplicatePairs: boolean
}> {
	const repositoryMap = sourceRead.map
	restoreSymbols(repositoryMap.files, symbolCopies)
	const comparisons = createQualityComparisons(functionRangesByPath, rulebook, qualityCandidateLimit(allLeads))
	const fileFacts = await readQualityFileFacts({ files, paths, sourceRead, inspectFile: comparisons.inspectFile })

	// Bound the possible findings for each Quality subject.
	const inspectionFindingCandidates: InspectionFindingCandidate<"quality">[] = []
	const candidateLimit = qualityCandidateLimit(allLeads)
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
		// a person cannot act on a lead for code that a tool wrote
		if (fileFacts.generatedPaths.has(path)) {
			return
		}

		// a subject past the candidate limit keeps no more, and leaves the duplicate pairs incomplete
		const count = counts.get(subject) ?? 0
		if (count >= candidateLimit) {
			if (subject === "duplication") {
				hasCompleteDuplicatePairs = false
			}
			return
		}

		// the candidate, with a duplicate's matching site
		counts.set(subject, count + 1)
		inspectionFindingCandidates.push({
			subject,
			path,
			line,
			checkName,
			checkObservation,
			...(checkName === "declaredDependency" && fileFacts.hasUnknownLoader ? { hasDynamicLoader: true } : {}),
			...(matchingLocation
				? { matchingFilePath: matchingLocation.path, matchingStartLine: matchingLocation.line }
				: {}),
		})
	}
	// Rank likely unused symbols, paths, dependencies and misplaced imports ahead of the rest.
	const collectMemory = createMemoryCollection()
	for (const inspectionFindingCandidate of collectQualityInspectionFindingCandidates({
		candidateLimit,
		fileFacts,
		sourceRead,
		rulebook,
	})) {
		reportInspectionFindingCandidate(
			inspectionFindingCandidate.subject,
			inspectionFindingCandidate.path,
			inspectionFindingCandidate.line,
			inspectionFindingCandidate.checkName,
			inspectionFindingCandidate.checkObservation,
			inspectionFindingCandidate.matchingFilePath
				? { path: inspectionFindingCandidate.matchingFilePath, line: inspectionFindingCandidate.matchingStartLine ?? 1 }
				: undefined,
		)
	}

	// report matching functions, output rules and missing module guides
	comparisons.report(reportInspectionFindingCandidate, fileFacts.inspectionClones)
	missingGuides.forEach(({ firstEntrySite, secondEntrySite, moduleCountsJson }) => {
		reportInspectionFindingCandidate(
			"agentReadiness",
			firstEntrySite.path,
			firstEntrySite.line,
			"missingModuleGuide",
			moduleCountsJson,
			secondEntrySite,
		)
	})
	// collect the garbage of those checks. the checks below visit every file again
	collectMemory()

	// Supply both sites for verification across languages.
	const { inspectionClones } = fileFacts
	for (const { left: leftSpan, right: rightSpan } of inspectionClones.pairs) {
		reportInspectionFindingCandidate(
			"duplication",
			rightSpan.path,
			rightSpan.line,
			"matchingTokenSequence",
			"At least 50 matching tokens",
			leftSpan,
		)
	}
	// Include declarations and functions as additional leads.
	const sourceCandidatesByPath = Map.groupBy(sourceRead.candidates, (sourceCandidate) => sourceCandidate.path)
	for (const mapFile of repositoryMap.files) {
		// count the file's own public declarations
		const path = mapFile.path
		const declarationCount = countPublicDeclarations(mapFile)
		const sourceLineCount = countCodeLines(fileFacts.scriptLineCountsByPath, path, mapFile.lines)
		if (sourceLineCount > LONG_FILE_LINES || (declarationCount >= 3 && !hasNoExportLimit(path))) {
			reportInspectionFindingCandidate(
				"structure",
				path,
				1,
				"fileStructure",
				`${sourceLineCount} lines, ${declarationCount} public declarations`,
			)
		}

		// include the long and deeply nested functions that the source reader found
		for (const { line, checkObservation = "" } of sourceCandidatesByPath.get(path) ?? []) {
			reportInspectionFindingCandidate("structure", path, line, "functionStructure", checkObservation)
		}
	}
	// Visit each edge once. A leaf cannot complete an import cycle.
	const importEdges = indexImportEdges(repositoryMap.files)
	const seen = new Set<string>()
	const active = new Set<string>()
	function visit(path: string): void {
		if (seen.has(path) || active.size >= 512) {
			return
		}

		// an edge back into the active path is a possible cycle
		seen.add(path)
		active.add(path)
		for (const next of importEdges.get(path) ?? []) {
			if (active.has(next)) {
				reportInspectionFindingCandidate(
					"structure",
					path,
					1,
					"possibleImportCycle",
					[...Array.from(active).slice(Array.from(active).indexOf(next)), next].join(" → ").slice(0, 1024),
					{ path: next, line: 1 },
				)
			} else {
				visit(next)
			}
		}
		active.delete(path)
	}

	// every file starts a visit
	for (const path of importEdges.keys()) {
		visit(path)
	}
	// A bounded index can miss later copies even when it produced very few matches.
	return {
		inspectionFindingCandidates,
		hasCompleteDuplicatePairs: hasCompleteDuplicatePairs && inspectionClones.complete,
	}
}

function restoreSymbols(files: InspectionRepositoryMapFile[], symbolCopies: [number, number][]) {
	// Expand only the references to repeated immutable declarations.
	for (const [index, original] of symbolCopies) {
		files[index]!.symbols = files[original]!.symbols
	}
}
