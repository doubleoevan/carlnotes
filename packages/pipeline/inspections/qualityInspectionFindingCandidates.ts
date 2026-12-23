// Parse manifest and Knip data in memory. No package resolution, config loader or repository tool participates.
import { posix } from "node:path"
import { isGoPath, isGoTestPath } from "./goModules"
import { inspectionManifestTargets } from "./inspectionAgentReadiness"
import type { InspectionRepositoryMap, InspectionRepositoryMapFile } from "./inspectionRepositoryMap"
import { applicableRulebookEntries, type InspectionRulebook } from "./inspectionRulebook"
import type { InspectionSourceRead } from "./inspectionSourceRead"
import { type InspectionFindingCandidate, MAX_SUBJECT_CANDIDATES, SCRIPT_PATH_PATTERN } from "./inspectionStaticChecks"
import { isJvmPath, isRustPath } from "./packageManifestPaths"
import { addDependencyCandidates } from "./qualityDependencyCandidates"
import type { QualityFileFacts } from "./qualityFileFacts"
import { isTraceableRustPackage } from "./rustPackageFacts"

type QualityInspectionFindingCandidate = InspectionFindingCandidate<"quality">
type EntryPatterns = { entries: Bun.Glob[]; ignores: Bun.Glob[] }
const entryPath =
	/(?:^|\/)(?:main|app|server|index|cli|startup|entry|page|layout|route|middleware|worker|instrumentation|[^/]+\.(?:test|spec|stories|config))\.[mc]?[jt]sx?$|(?:^|\/)(?:routes|pages|tests?|__tests__|bin|scripts)\//i

function addPatterns(targetPatterns: Bun.Glob[], folderPath: string, patternValue: unknown, patternDepth = 0): void {
	if (!patternValue) {
		return
	}
	// Discard reachability leads if any entry or ignore list cannot be represented in full.
	if (patternDepth > 5 || targetPatterns.length >= 256) {
		throw new Error("Incomplete Inspection entry patterns")
	}
	// Walk bounded lists and nested entry declarations.
	if (typeof patternValue === "object") {
		for (const nestedPattern of Object.values(patternValue)) {
			addPatterns(targetPatterns, folderPath, nestedPattern, patternDepth + 1)
		}
		return
	}
	// Parse relative patterns against in-memory paths only.
	if (
		typeof patternValue !== "string" ||
		patternValue.length > 256 ||
		/(?:^|\/)\.\.(?:\/|$)|^\/|[`$!;\\]/.test(patternValue)
	) {
		throw new Error("Unsupported Inspection entry pattern")
	}
	// Resolve each glob relative to its declaring folder.
	const filePath = posix.join(folderPath, patternValue)
	targetPatterns.push(new Bun.Glob(filePath))
}

function workspaceEntries(
	{ entries, ignores }: EntryPatterns,
	directoryPath: string,
	knipConfig: Record<string, unknown>,
): void {
	// Scope workspace patterns to the owning manifest's directory.
	addPatterns(entries, directoryPath, knipConfig.entry)
	addPatterns(ignores, directoryPath, [knipConfig.ignore, knipConfig.ignoreFiles])
	const workspaces = Object.entries(knipConfig.workspaces ?? {})
	if (workspaces.length > 128) {
		throw new Error("Incomplete Inspection workspace patterns")
	}
	for (const [workspace, workspaceConfig] of workspaces) {
		// Skip workspaces outside the pinned tree.
		if (
			!workspaceConfig ||
			typeof workspaceConfig !== "object" ||
			workspace.includes("..") ||
			workspace.startsWith("/")
		) {
			continue
		}
		// Keep workspace paths relative to the manifest.
		const workspaceFolder = posix.join(directoryPath, workspace)
		if ("entry" in workspaceConfig) {
			addPatterns(entries, workspaceFolder, workspaceConfig.entry)
		}
		// Apply workspace ignores to the same folder.
		if ("ignore" in workspaceConfig) {
			addPatterns(ignores, workspaceFolder, workspaceConfig.ignore)
		}
		if ("ignoreFiles" in workspaceConfig) {
			addPatterns(ignores, workspaceFolder, workspaceConfig.ignoreFiles)
		}
	}
}

function readPatterns(packageFiles: Map<string, string>): EntryPatterns | undefined {
	const entries: Bun.Glob[] = []
	const ignores: Bun.Glob[] = []
	for (const [filePath, fileText] of packageFiles) {
		if (!/(?:^|\/)(?:package\.json|knip\.jsonc?)$/.test(filePath)) {
			continue
		}
		// Suppress reachability claims when a configuration exceeds the safe parsing limit.
		if (fileText.length > 200_000) {
			return
		}
		try {
			// Read only explicit data keys. Ignore plugins, extends and executable configurations.
			const configuration = Bun.JSONC.parse(fileText) as Record<string, unknown>
			const directoryPath = posix.dirname(filePath)
			if (filePath.endsWith("package.json")) {
				addPatterns(entries, directoryPath, inspectionManifestTargets(configuration))
				continue
			}
			// Handle Knip data separately from manifests.
			workspaceEntries({ entries, ignores }, directoryPath, configuration)
		} catch {
			return
		}
	}
	return { entries, ignores }
}

function addUnusedExports(
	qualityInspectionFindingCandidates: QualityInspectionFindingCandidate[],
	fileFacts: QualityFileFacts,
	mapFile: InspectionRepositoryMapFile,
): void {
	// a script that nothing imports is an entry or unreachable. a Go file belongs to its package without any import.
	// an importer that takes the whole file can hide callers
	const { unusedExportNames, wholeImportPaths } = fileFacts
	if ((!mapFile.callers.length && !isGoPath(mapFile.path)) || wholeImportPaths.has(mapFile.path)) {
		return
	}
	// report every exported name that no importer holds
	const unusedNames = unusedExportNames.get(mapFile.path)
	for (const exportedSymbol of mapFile.symbols) {
		if (!unusedNames?.has(exportedSymbol.name)) {
			continue
		}
		qualityInspectionFindingCandidates.push({
			subject: "cleanup",
			path: mapFile.path,
			line: exportedSymbol.line,
			checkName: "unusedExport",
			checkObservation: exportedSymbol.name.slice(0, 128),
		})
		if (qualityInspectionFindingCandidates.length >= MAX_SUBJECT_CANDIDATES) {
			break
		}
	}
}
// Trace reachability from known application roots.
function findUnreferencedCode(
	fileFacts: QualityFileFacts,
	repositoryMap: InspectionRepositoryMap,
): QualityInspectionFindingCandidate[] {
	const entryPatterns = readPatterns(fileFacts.packageFiles)
	if (!entryPatterns) {
		return []
	}
	// Search the graph only when every declared root and ignore list was read.
	const { entries, ignores } = entryPatterns
	const includedFiles = repositoryMap.files.filter(
		(mapFile) => !ignores.some((pathPattern) => pathPattern.match(mapFile.path)),
	)
	// follow ignored roots and transit modules while excluding them from candidate emission
	const entryPaths = listEntryPaths(fileFacts, repositoryMap, entries)
	const reachablePaths = listReachablePaths(repositoryMap, entryPaths)
	const isTraceable = createTraceCheck(fileFacts)
	const hasScriptEntry = [...entryPaths].some((entryFilePath) => !isGoPath(entryFilePath) && !isRustPath(entryFilePath))
	// Bound Cleanup candidates across the entire selection.
	const qualityInspectionFindingCandidates: QualityInspectionFindingCandidate[] = []
	for (const mapFile of includedFiles) {
		// Limit reachability candidates to source files with a static import graph.
		if (
			!isTraceable(mapFile.path) ||
			entryPaths.has(mapFile.path) ||
			qualityInspectionFindingCandidates.length >= MAX_SUBJECT_CANDIDATES
		) {
			continue
		}
		// Require a known root before reporting unreachable code.
		const isRustFile = isRustPath(mapFile.path)
		if ((hasScriptEntry || isGoPath(mapFile.path) || isRustFile) && !reachablePaths.has(mapFile.path)) {
			// a tool can read a Rust file outside the package's src folder by its path
			if (!isRustFile || isInSourceFolder(fileFacts.packageFoldersByRustPath, mapFile.path)) {
				qualityInspectionFindingCandidates.push({
					subject: "cleanup",
					path: mapFile.path,
					line: 1,
					checkName: "noStaticCallers",
					checkObservation: "No static path from a known entry. Verify dynamic consumers.",
				})
			}
			continue
		}
		addUnusedExports(qualityInspectionFindingCandidates, fileFacts, mapFile)
	}
	return qualityInspectionFindingCandidates
}

// check that a Rust file is under the src folder of its package
function isInSourceFolder(
	packageFoldersByRustPath: QualityFileFacts["packageFoldersByRustPath"],
	filePath: string,
): boolean {
	const packageFolder = packageFoldersByRustPath.get(filePath)
	return packageFolder !== undefined && filePath.startsWith(posix.join(packageFolder, "src/"))
}

// list the files that a runtime, a tool or a manifest starts from
function listEntryPaths(
	{ goProgramPaths, pythonEntryPaths, rustPackagesByFolder }: QualityFileFacts,
	repositoryMap: InspectionRepositoryMap,
	entries: Bun.Glob[],
): Set<string> {
	// a Cargo package starts from the root files of its targets
	const rustRootPaths = new Set([...rustPackagesByFolder.values()].flatMap((rustPackage) => rustPackage.rootPaths))
	const isScriptEntry = (filePath: string): boolean =>
		entryPath.test(filePath) || entries.some((pathPattern) => pathPattern.match(filePath))

	// keep the files that start a program of their own language
	const entryFiles = repositoryMap.files.filter(({ path }) => {
		if (path.endsWith(".py")) {
			return pythonEntryPaths?.has(path) || /(?:^|\/)__init__\.py$/.test(path)
		}
		if (isRustPath(path)) {
			return rustRootPaths.has(path)
		}
		// a Java or Kotlin file is never an entry. the map cannot see what loads a class, so a test or a script of these
		// languages starts no trace
		if (isJvmPath(path)) {
			return false
		}
		// a Go program or test starts itself no matter what its file is called
		return isGoPath(path) ? isGoTestPath(path) || goProgramPaths.has(path) : isScriptEntry(path)
	})
	return new Set(entryFiles.map((mapFile) => mapFile.path))
}

// follow each mapped edge from the entries at most once
function listReachablePaths(repositoryMap: InspectionRepositoryMap, entryPaths: Set<string>): Set<string> {
	const filesByPath = new Map(repositoryMap.files.map((mapFile) => [mapFile.path, mapFile]))
	const goPathsByFolder = Map.groupBy([...filesByPath.keys()].filter(isGoPath), (filePath) => posix.dirname(filePath))
	const reachablePaths = new Set(entryPaths)
	for (const filePath of reachablePaths) {
		for (const dependency of filesByPath.get(filePath)?.references ?? []) {
			reachablePaths.add(dependency)
		}
		// Go builds a package as a whole. one reached file reaches its folder
		for (const packagePath of isGoPath(filePath) ? (goPathsByFolder.get(posix.dirname(filePath)) ?? []) : []) {
			reachablePaths.add(packagePath)
		}
	}
	return reachablePaths
}

// whether the map can show that a file is unused
function createTraceCheck({
	goProgramPaths,
	hasUnknownLoader,
	pythonEntryPaths,
	hasUnknownPythonLoader,
	rustPackagesByFolder,
	packageFoldersByRustPath,
}: QualityFileFacts): (filePath: string) => boolean {
	// a Go module with no program is a library. other repositories import the packages of a library.
	// an unknown dynamic loader can use any script. no script is reported with an unknown loader.
	// a Java or Kotlin file is no script. a framework loads its classes by annotation scan, manifest or reflection
	const hasGoProgram = [...goProgramPaths].some((filePath) => !isGoTestPath(filePath))
	const hasPythonProgram = !!pythonEntryPaths?.size && !hasUnknownPythonLoader
	return (filePath) => {
		// Use entry points specific to each language.
		if (filePath.endsWith(".py")) {
			return hasPythonProgram
		}
		// a Rust file is traced from the roots of a package whose every file is mapped with every import resolved
		if (isRustPath(filePath)) {
			return isTraceableRustPackage(rustPackagesByFolder.get(packageFoldersByRustPath.get(filePath) ?? ""))
		}
		return isGoPath(filePath) ? hasGoProgram : SCRIPT_PATH_PATTERN.test(filePath) && !hasUnknownLoader
	}
}

function pathWithin(filePath: string, folderPath: string): boolean {
	return folderPath === "." || filePath === folderPath || filePath.startsWith(`${folderPath}/`)
}

// a rule line that names an importing module and an imported module and says whether the import is allowed
type ModuleBoundaryRule = {
	rulePath: string
	ruleLine: number
	scope: string
	importerFolder: string
	importedFolder: string
	isAllowList: boolean
}

// read the boundary rules once. a large repository checks each of its files against the rules
function readModuleBoundaryRules(rulebook: InspectionRulebook): ModuleBoundaryRule[] {
	return rulebook.flatMap(({ path: rulePath, scope, text }) =>
		text.split("\n").flatMap((lineText, lineIndex) => {
			// require two named modules and an explicit direction. leave other prose to the reviewer
			const boundaryMatch =
				/^\s*[-*]?\s*`?([\w./-]+)`?\s+(must not|cannot|may not|may only)\s+import(?: from)?\s+`?([\w./-]+?)`?\.?\s*$/i.exec(
					lineText,
				)
			if (!boundaryMatch) {
				return []
			}

			// check the direction of the explicit constraint
			const [, importerFolder = "", constraintDirection = "", importedFolder = ""] = boundaryMatch
			const isAllowList = constraintDirection.toLowerCase() === "may only"
			return [{ rulePath, ruleLine: lineIndex + 1, scope, importerFolder, importedFolder, isAllowList }]
		}),
	)
}

function addModuleBoundaryCandidates(
	qualityInspectionFindingCandidates: QualityInspectionFindingCandidate[],
	mapFile: InspectionRepositoryMapFile,
	{ rulePath, ruleLine, importerFolder, importedFolder, isAllowList }: ModuleBoundaryRule,
): void {
	if (!pathWithin(mapFile.path, importerFolder)) {
		return
	}
	for (const filePath of mapFile.references) {
		if (qualityInspectionFindingCandidates.length >= MAX_SUBJECT_CANDIDATES) {
			return
		}
		// honor an explicit deny even if the denied folder sits inside the importer's folder
		if (
			pathWithin(filePath, importedFolder) === isAllowList ||
			(isAllowList && importerFolder !== "." && pathWithin(filePath, importerFolder))
		) {
			continue
		}
		qualityInspectionFindingCandidates.push({
			subject: "structure",
			path: mapFile.path,
			line: 1,
			checkName: "moduleBoundary",
			checkObservation: `${rulePath}:${String(ruleLine)}`,
			matchingFilePath: filePath,
			matchingStartLine: 1,
		})
	}
}

export function collectQualityInspectionFindingCandidates({
	fileFacts,
	sourceRead,
	rulebook,
}: {
	fileFacts: QualityFileFacts
	sourceRead: InspectionSourceRead
	rulebook: InspectionRulebook
}): QualityInspectionFindingCandidate[] {
	const repositoryMap = sourceRead.map
	const cleanupCandidates = findUnreferencedCode(fileFacts, repositoryMap)
	addDependencyCandidates(cleanupCandidates, fileFacts, sourceRead)
	// check each importing file against the boundary rules. skip the files that import nothing
	const boundaryRules = readModuleBoundaryRules(rulebook)
	const structureCandidates: QualityInspectionFindingCandidate[] = []
	for (const mapFile of repositoryMap.files) {
		if (!mapFile.references.length) {
			continue
		}
		// Reserve separate capacity for Structure leads.
		for (const boundaryRule of applicableRulebookEntries(boundaryRules, mapFile.path)) {
			if (structureCandidates.length >= MAX_SUBJECT_CANDIDATES) {
				return [...cleanupCandidates, ...structureCandidates]
			}
			// Check only rules inherited by the importer.
			addModuleBoundaryCandidates(structureCandidates, mapFile, boundaryRule)
		}
	}
	return [...cleanupCandidates, ...structureCandidates]
}
