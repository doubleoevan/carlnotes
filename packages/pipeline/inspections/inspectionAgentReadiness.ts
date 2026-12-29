import { ROOT_MODULE_PATH } from "@carlnotes/contracts/inspections"
import { isDotnetManifest } from "./dotnetManifestPaths"
import { toFileModulePath } from "./inspectableFiles"
import { isInspectableSource, isReadmePath } from "./inspectionFileRules"
import type { InspectionRepositoryMap, InspectionRepositoryMapFile } from "./inspectionRepositoryMap"
import { isRulebookPath } from "./inspectionRulebook"
import { isLoadedByClassName } from "./qualityFileFacts"
import { findWorkspaceMemberPaths } from "./repositoryModules"
import { isRubyManifest } from "./rubyFilePaths"

const guidePathPattern =
	/(?:^|\/)(?:package\.json|pyproject\.toml|cargo\.toml|go\.mod|go\.work|pom\.xml|(?:build|settings)\.gradle|composer\.json|makefile|justfile|\.cursorrules|\.clinerules|\.windsurfrules|agents?\.md|claude\.md|gemini\.md|skill\.md)|(?:^|\/)\.(?:agents|codex|claude|cursor|github\/instructions)\//i

type AgentReadinessFolder = { sourceFiles: number; sourceLines: number; entryPoints: string[]; guides: string[] }

/**
 * Selects guide files and entry points, widening for an unguided module that needs more evidence.
 */
export function agentReadinessPaths(
	snapshotFiles: Map<string, string>,
	filesByPath: Map<string, InspectionRepositoryMapFile>,
): Set<string> {
	// Restore full evidence when a missing local guide needs verification against the whole module.
	const folders = agentReadinessFolders(filesByPath.values(), snapshotFiles)
	if (folders.some(needsFullAgentReadinessRead)) {
		return new Set(snapshotFiles.keys())
	}
	// Keep ordinary reads narrow.
	const scopePaths = new Set(folders.flatMap((folderSummary) => folderSummary.entryPoints))
	for (const filePath of snapshotFiles.keys()) {
		if (isGuideOrManifest(filePath)) {
			scopePaths.add(filePath)
		}
	}
	return scopePaths
}

// a guide, a README or a manifest that the build commands of a guide name
function isGuideOrManifest(filePath: string): boolean {
	return (
		guidePathPattern.test(filePath) ||
		[isReadmePath, isRulebookPath, isDotnetManifest, isRubyManifest].some((isGuide) => isGuide(filePath))
	)
}

/**
 * Reports the same folder counts and entry points that determine the subject’s scope.
 */
export function toAgentReadinessLayout(
	repositoryMap: InspectionRepositoryMap,
	snapshotFiles: Map<string, string>,
	pinnedFiles = snapshotFiles,
): string {
	// Put qualifying folders first and keep all transmitted rows complete.
	const folders = agentReadinessFolders(repositoryMap.files, snapshotFiles).sort(
		(firstFolder, secondFolder) =>
			Number(needsFullAgentReadinessRead(secondFolder)) - Number(needsFullAgentReadinessRead(firstFolder)),
	)
	const layoutRows: string[] = []
	let layoutBytes = 0
	function appendLayoutRow(layoutRow: object): boolean {
		// Stop at the first row that would exceed the shared prompt allowance.
		const serializedRow = JSON.stringify(layoutRow)
		layoutBytes += Buffer.byteLength(serializedRow) + 1
		if (layoutBytes > 12000) {
			layoutRows.push(JSON.stringify({ truncated: true }))
			return false
		}
		// Keep only complete rows in the prompt.
		layoutRows.push(serializedRow)
		return true
	}
	// Confirm only targets named by the selected manifests, without exposing unchanged source.
	if (pinnedFiles !== snapshotFiles) {
		for (const filePath of manifestEntryPaths(snapshotFiles, pinnedFiles)) {
			if (!snapshotFiles.has(filePath) && !appendLayoutRow({ confirmedEntryOutsideRead: filePath })) {
				return layoutRows.join("\n")
			}
		}
	}
	// Bound the inventory independently of the number of directories.
	for (const moduleFolder of folders) {
		if (
			!appendLayoutRow({
				...moduleFolder,
				entryPointCount: moduleFolder.entryPoints.length,
				entryPoints: moduleFolder.entryPoints.slice(0, 8),
			})
		) {
			break
		}
	}
	return layoutRows.join("\n")
}

function agentReadinessFolders(
	mapFiles: Iterable<InspectionRepositoryMapFile>,
	snapshotFiles: Map<string, string>,
): (AgentReadinessFolder & { folder: string })[] {
	// Merge manifest targets and dependency roots before counting distinct entry points.
	const declaredPaths = manifestEntryPaths(snapshotFiles)
	const treeEntries = Array.from(snapshotFiles.keys(), (path) => ({ path, size: 0 }))
	const memberFolders = new Set(findWorkspaceMemberPaths({ treeEntries, manifestTexts: snapshotFiles }))
	const owningModule = (filePath: string): string => toFileModulePath({ path: filePath, memberFolders })
	const folders = new Map<string, AgentReadinessFolder>()
	for (const { path: filePath, lines: lineCount, references, callers } of mapFiles) {
		// Accumulate the folder and entry declarations without copying source or unrelated symbols.
		const modulePath = owningModule(filePath)
		const folderPath = modulePath === ROOT_MODULE_PATH ? "" : `${modulePath}/`
		const folderSummary = folders.get(folderPath) ?? { sourceFiles: 0, sourceLines: 0, entryPoints: [], guides: [] }
		folders.set(folderPath, folderSummary)
		if (/^(?:agents|claude|gemini)\.md$/i.test(filePath.slice(folderPath.length))) {
			folderSummary.guides.push(filePath)
		}
		// Include public entry declarations even when a file has many internal callers.
		if (isInspectableSource(filePath)) {
			folderSummary.sourceFiles++
			folderSummary.sourceLines += lineCount
			// Identify public entries from outside callers and independent roots.
			const isIndependentRoot =
				references.length > 0 &&
				(!callers.length || callers.some((callerPath) => owningModule(callerPath) !== modulePath))
			if (declaredPaths.has(filePath) || isIndependentRoot) {
				folderSummary.entryPoints.push(filePath)
			}
		}
	}
	// Keep the primary entry for a module guide stable across file and batch order.
	return [...folders].map(([folder, summary]) => ({ folder, ...summary, entryPoints: summary.entryPoints.sort() }))
}

/**
 * Returns modules with enough entry points and no local guide.
 */
export function unguidedModules(
	files: ReadonlyMap<string, InspectionRepositoryMapFile>,
	snapshotFiles: Map<string, string>,
): ReturnType<typeof agentReadinessFolders> {
	// keep broad coverage and verification intact. Class references include tests and framework wiring
	const declaredPaths = manifestEntryPaths(snapshotFiles)
	return agentReadinessFolders(files.values(), snapshotFiles)
		.filter(needsFullAgentReadinessRead)
		.filter(({ entryPoints }) => {
			// require two known entries before suggesting a missing guide for an autoloaded module
			return entryPoints.slice(0, 2).every((path) => !isLoadedByClassName(path) || declaredPaths.has(path))
		})
}

// Prefer the first entry of the same unguided module for reports that cite multiple entries.
export function moduleGuideEntry(
	filesByPath: ReadonlyMap<string, InspectionRepositoryMapFile>,
	snapshotFiles: Map<string, string>,
	reportedPath: string,
): string | undefined {
	const moduleFolder = agentReadinessFolders(filesByPath.values(), snapshotFiles).find((row) =>
		row.entryPoints.includes(reportedPath),
	)
	return moduleFolder && needsFullAgentReadinessRead(moduleFolder) ? moduleFolder.entryPoints[0] : undefined
}

function needsFullAgentReadinessRead(moduleFolder: ReturnType<typeof agentReadinessFolders>[number]): boolean {
	return (
		!moduleFolder.guides.length &&
		moduleFolder.entryPoints.length >= 2 &&
		(moduleFolder.sourceFiles >= 25 || moduleFolder.sourceLines >= 5000)
	)
}

/**
 * Lists declared package entry targets and script paths as inert data for both Quality readers.
 */
export function inspectionManifestTargets(manifest: Record<string, unknown>): string[] {
	// Traverse conditional exports and executable aliases without loading package code.
	const entryDeclarations: unknown[] = [
		manifest.main,
		manifest.module,
		manifest.bin,
		manifest.exports,
		manifest.browser,
		manifest.source,
	]
	// Count each declared target once across aliases, scripts and conditional branches.
	const entryTargets = new Set<string>()
	for (const entryDeclaration of entryDeclarations) {
		if (typeof entryDeclaration === "string") {
			entryTargets.add(entryDeclaration)
		} else if (entryDeclaration && typeof entryDeclaration === "object") {
			// Walk nested exports iteratively to keep deeply nested data off the call stack.
			for (const nestedEntry of Object.values(entryDeclaration)) {
				entryDeclarations.push(nestedEntry)
			}
		}
	}
	// Include script targets that have no import edge.
	addManifestScriptTargets(manifest.scripts, entryTargets)
	return [...entryTargets]
}

function addManifestScriptTargets(scripts: unknown, entryTargets: Set<string>): void {
	for (const command of Object.values(scripts ?? {})) {
		if (typeof command !== "string") {
			continue
		}
		// Read only literal path tokens from each script.
		for (const commandMatch of command.matchAll(/(?:^|[\s"'(])([\w./-]+\.[cm]?[jt]sx?)(?=$|[\s"');&|])/g)) {
			if (commandMatch[1]) {
				entryTargets.add(commandMatch[1])
			}
		}
	}
}

function manifestEntryPaths(snapshotFiles: Map<string, string>, pinnedFiles = snapshotFiles): Set<string> {
	// Resolve literal file references as data within the pinned selection.
	const entryPaths = new Set<string>()
	for (const [filePath, manifestText] of snapshotFiles) {
		if (filePath !== "package.json" && !filePath.endsWith("/package.json")) {
			continue
		}
		// An unreadable manifest remains evidence for Agent readiness.
		let declaredTargets: string[]
		try {
			declaredTargets = inspectionManifestTargets(Bun.JSONC.parse(manifestText) as Record<string, unknown>)
		} catch {
			continue
		}
		// Limit each declaration to actual files in the selection.
		const folderPath = filePath.slice(0, filePath.lastIndexOf("/") + 1)
		for (const declaredTarget of declaredTargets) {
			const entryPath = folderPath + declaredTarget.replace(/^\.\//, "")
			// Ignore targets outside the pinned selection.
			if (pinnedFiles.has(entryPath)) {
				entryPaths.add(entryPath)
			}
		}
	}
	return entryPaths
}
