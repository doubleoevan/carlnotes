// Parse manifest and Knip data in memory. No package resolution, config loader or repository tool participates.
import { posix } from "node:path"
import { inspectionManifestTargets } from "./inspectionAgentReadiness"
import type { InspectionRepositoryMap, InspectionRepositoryMapFile } from "./inspectionRepositoryMap"
import { readInspectionRulebook } from "./inspectionRulebook"
import { type InspectionFindingCandidate, MAX_SUBJECT_CANDIDATES, SCRIPT_PATH_PATTERN } from "./inspectionStaticChecks"
import { workspaceForFile } from "./packageCallSites"
import { readDependencies } from "./packageDependencies"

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

function readPatterns(snapshotFiles: Map<string, string>): EntryPatterns | undefined {
	const entries: Bun.Glob[] = []
	const ignores: Bun.Glob[] = []
	for (const [filePath, fileText] of snapshotFiles) {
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
	snapshotFiles: Map<string, string>,
	mapFile: InspectionRepositoryMapFile,
): void {
	// Look for exported names absent from every mapped consumer. Re-exports can hide callers.
	const callerSources = mapFile.callers.map((filePath) => snapshotFiles.get(filePath) ?? "")
	if (!callerSources.length || callerSources.some((fileText) => /\b(?:export|import)\s*\*/.test(fileText))) {
		return
	}
	// Verify every exported name against its callers.
	for (const exportedSymbol of mapFile.symbols) {
		if (!exportedSymbol.exported || callerSources.some((fileText) => fileText.includes(exportedSymbol.name))) {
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
	snapshotFiles: Map<string, string>,
	repositoryMap: InspectionRepositoryMap,
): QualityInspectionFindingCandidate[] {
	const entryPatterns = readPatterns(snapshotFiles)
	if (!entryPatterns) {
		return []
	}
	// Search the graph only when every declared root and ignore list was read.
	const { entries, ignores } = entryPatterns
	const includedFiles = repositoryMap.files.filter(
		(mapFile) => !ignores.some((pathPattern) => pathPattern.match(mapFile.path)),
	)
	// follow ignored roots and transit modules while excluding them from candidate emission
	const filesByPath = new Map(repositoryMap.files.map((mapFile) => [mapFile.path, mapFile]))
	const entryPaths = new Set(
		repositoryMap.files
			.filter(
				(mapFile) => entryPath.test(mapFile.path) || entries.some((pathPattern) => pathPattern.match(mapFile.path)),
			)
			.map((mapFile) => mapFile.path),
	)
	// Unknown dynamic loaders cannot establish dead code. Continue reviewing the ordinary whole selection.
	if (
		repositoryMap.files.some((mapFile) =>
			/\b(?:import|require)\s*\(\s*[^'"\s]/.test(snapshotFiles.get(mapFile.path) ?? ""),
		)
	) {
		return []
	}
	// Follow each mapped edge at most once.
	const reachablePaths = new Set(entryPaths)
	for (const filePath of reachablePaths) {
		for (const dependency of filesByPath.get(filePath)?.references ?? []) {
			reachablePaths.add(dependency)
		}
	}
	// Bound Cleanup candidates across the entire selection.
	const qualityInspectionFindingCandidates: QualityInspectionFindingCandidate[] = []
	for (const mapFile of includedFiles) {
		// Limit reachability candidates to source files with a static import graph.
		if (
			!SCRIPT_PATH_PATTERN.test(mapFile.path) ||
			entryPaths.has(mapFile.path) ||
			qualityInspectionFindingCandidates.length >= MAX_SUBJECT_CANDIDATES
		) {
			continue
		}
		// Require a known root before reporting unreachable code.
		if (entryPaths.size && !reachablePaths.has(mapFile.path)) {
			qualityInspectionFindingCandidates.push({
				subject: "cleanup",
				path: mapFile.path,
				line: 1,
				checkName: "noStaticCallers",
				checkObservation: "No static path from a known entry. Verify dynamic consumers.",
			})
			continue
		}
		addUnusedExports(qualityInspectionFindingCandidates, snapshotFiles, mapFile)
	}
	return qualityInspectionFindingCandidates
}

function manifestLeads(
	qualityInspectionFindingCandidates: QualityInspectionFindingCandidate[],
	filePath: string,
	fileText: string,
	importedPackageNames: Set<string>,
): void {
	try {
		const manifest = JSON.parse(fileText)
		const declarationLines = manifestDeclarationLines(fileText)
		// Apply the remaining allowance inside each declaration group.
		for (const dependencyGroup of [manifest.dependencies, manifest.devDependencies, manifest.optionalDependencies]) {
			for (const packageName of Object.keys(dependencyGroup ?? {}).slice(0, 250)) {
				if (qualityInspectionFindingCandidates.length >= MAX_SUBJECT_CANDIDATES) {
					return
				}
				if (importedPackageNames.has(packageName) || packageName.length > 214) {
					continue
				}
				// Point the reviewer at the declared dependency.
				const lineNumber = declarationLines.get(packageName) ?? 1
				qualityInspectionFindingCandidates.push({
					subject: "cleanup",
					path: filePath,
					line: lineNumber,
					checkName: "declaredDependency",
					checkObservation: packageName,
				})
			}
		}
	} catch {}
}
// Spend only the remaining Cleanup slots.
function addDependencyLeads(
	qualityInspectionFindingCandidates: QualityInspectionFindingCandidate[],
	snapshotFiles: Map<string, string>,
	repositoryMap: InspectionRepositoryMap,
): void {
	if (qualityInspectionFindingCandidates.length >= MAX_SUBJECT_CANDIDATES) {
		return
	}
	// Use Tech Stack's workspace and call-site information where a pinned version is available.
	const { dependencies } = readDependencies(snapshotFiles)
	const importsByWorkspace = importedPackages(snapshotFiles, repositoryMap, dependencies)
	// Compare declarations against observed imports.
	for (const [filePath, fileText] of snapshotFiles) {
		if (qualityInspectionFindingCandidates.length >= MAX_SUBJECT_CANDIDATES) {
			return
		}
		if (!/(^|\/)package\.json$/.test(filePath)) {
			continue
		}
		// Emit only declarations missing from the usage index.
		manifestLeads(
			qualityInspectionFindingCandidates,
			filePath,
			fileText,
			importsByWorkspace.get(posix.dirname(filePath)) ?? new Set(),
		)
	}
}

function pathWithin(filePath: string, folderPath: string): boolean {
	return folderPath === "." || filePath === folderPath || filePath.startsWith(`${folderPath}/`)
}

function addModuleBoundaryCandidates(
	qualityInspectionFindingCandidates: QualityInspectionFindingCandidate[],
	mapFile: InspectionRepositoryMapFile,
	boundaryRule: { path: string; text: string },
): void {
	for (const [lineIndex, ruleLine] of boundaryRule.text.split("\n").entries()) {
		// Require two named modules and an explicit direction. Leave other prose to the reviewer.
		const boundaryMatch =
			/^\s*[-*]?\s*`?([\w./-]+)`?\s+(must not|cannot|may not|may only)\s+import(?: from)?\s+`?([\w./-]+?)`?\.?\s*$/i.exec(
				ruleLine,
			)
		if (!boundaryMatch || !pathWithin(mapFile.path, boundaryMatch[1] ?? "")) {
			continue
		}
		// Check the direction of the explicit constraint.
		const isAllowList = boundaryMatch[2]?.toLowerCase() === "may only"
		const importerFolder = String(boundaryMatch[1])
		const targetFolder = String(boundaryMatch[3])
		for (const filePath of mapFile.references) {
			if (qualityInspectionFindingCandidates.length >= MAX_SUBJECT_CANDIDATES) {
				return
			}
			// Honor an explicit deny even when its target is nested under the importer.
			if (
				pathWithin(filePath, targetFolder) === isAllowList ||
				(isAllowList && importerFolder !== "." && pathWithin(filePath, importerFolder))
			) {
				continue
			}
			qualityInspectionFindingCandidates.push({
				subject: "structure",
				path: mapFile.path,
				line: 1,
				checkName: "moduleBoundary",
				checkObservation: `${boundaryRule.path}:${String(lineIndex + 1)}`,
				matchingFilePath: filePath,
				matchingStartLine: 1,
			})
		}
	}
}

export function collectQualityInspectionFindingCandidates(
	snapshotFiles: Map<string, string>,
	repositoryMap: InspectionRepositoryMap,
): QualityInspectionFindingCandidate[] {
	const cleanupCandidates = findUnreferencedCode(snapshotFiles, repositoryMap)
	addDependencyLeads(cleanupCandidates, snapshotFiles, repositoryMap)
	const structureCandidates: QualityInspectionFindingCandidate[] = []
	for (const mapFile of repositoryMap.files) {
		if (!mapFile.references.length) {
			continue
		}
		// Reserve separate capacity for Structure leads.
		for (const boundaryRule of readInspectionRulebook(snapshotFiles, mapFile.path)) {
			if (structureCandidates.length >= MAX_SUBJECT_CANDIDATES) {
				return [...cleanupCandidates, ...structureCandidates]
			}
			// Check only rules inherited by the importer.
			addModuleBoundaryCandidates(structureCandidates, mapFile, boundaryRule)
		}
	}
	return [...cleanupCandidates, ...structureCandidates]
}

function manifestDeclarationLines(fileText: string): Map<string, number> {
	const declarationLines = new Map<string, number>()
	for (const [lineIndex, manifestLine] of fileText.split("\n").entries()) {
		// Keep the first declaration for each package.
		for (const [, packageName] of manifestLine.matchAll(/"([^"\\]{1,214})"\s*:/g)) {
			if (packageName && !declarationLines.has(packageName)) {
				declarationLines.set(packageName, lineIndex + 1)
			}
		}
	}

	return declarationLines
}
function importedPackages(
	snapshotFiles: Map<string, string>,
	repositoryMap: InspectionRepositoryMap,
	dependencies: ReturnType<typeof readDependencies>["dependencies"],
): Map<string, Set<string>> {
	const importsByWorkspace = new Map<string, Set<string>>()
	function workspaceImports(workspacePath: string): Set<string> {
		const packageNames = importsByWorkspace.get(workspacePath) ?? new Set<string>()
		importsByWorkspace.set(workspacePath, packageNames)
		return packageNames
	}
	// Credit a static import only to the package containing its source file.
	for (const mapFile of repositoryMap.files) {
		const importedPackageNames = workspaceImports(workspaceForFile(snapshotFiles, mapFile.path))
		for (const importSpecifier of [...mapFile.unresolved, ...(mapFile.resolvedPackages ?? [])]) {
			if (importSpecifier === "node" || importSpecifier.startsWith("node:")) {
				importedPackageNames.add("@types/node")
			}
			// Treat a subpath import as a use of its package.
			const specifierParts = importSpecifier.split("/")
			importedPackageNames.add(specifierParts.slice(0, importSpecifier.startsWith("@") ? 2 : 1).join("/"))
		}
	}
	// Add confirmed package call sites.
	for (const dependency of dependencies) {
		if (dependency.packageCallSites.length) {
			workspaceImports(dependency.workspace).add(dependency.declaredPackageName ?? dependency.packageName)
		}
	}

	return importsByWorkspace
}
