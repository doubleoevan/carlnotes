import type { InspectionKind } from "@carlnotes/contracts/enums"
import type { RepositoryModule } from "@carlnotes/contracts/inspections"
import { isDotnetProject } from "./dotnetManifestPaths"
import { toFileModulePath, toInspectableFiles } from "./inspectableFiles"
import { toFileSizeLimitBytes } from "./inspectionFileRules"
import {
	findPackageManifestPath,
	findPythonManifestPaths,
	findRootManifestPaths,
	isInheritedManifest,
	isJvmManifest,
	isPackageManifestPath,
	pythonManifestPathsByProject,
} from "./packageManifestPaths"
import { readInspectionTree } from "./readInspectionTree"
import {
	detectRepositoryModules,
	findWorkspaceMemberPaths,
	REPOSITORY_MODULE_MANIFEST_PATHS,
} from "./repositoryModules"
import type { RepositoryName, RepositoryReader, RepositoryTreeEntry } from "./repositoryReader"
import { isGemManifest } from "./rubyFilePaths"

// a repository at a commit, the reader that reads it, and the picked module paths, or null for the whole repository
type MeasureRepositoryOptions = {
	onSelection?: (tree: RepositoryTreeEntry[], paths: string[]) => void
	reader: RepositoryReader
	inspectionKind?: InspectionKind
	repository: RepositoryName
	commitSha: string
	modulePaths: string[] | null
}

// a repository's measure at a commit
export type RepositoryMeasure = {
	skipCounts?: Record<string, number>
	supportsPackageChanges: boolean
	unsupportedWorkspaces?: string[]
	modules: RepositoryModule[]
	inspectableBytes: number
	inspectableFileCount?: number
	treeBytes: number
	omittedPaths?: string[]
	unknownModulePaths: string[]
}

/**
 * Measures the selected modules at a commit from the tree, Git attributes and workspace manifests.
 */
export async function measureRepository({
	reader,
	repository,
	commitSha,
	modulePaths,
	inspectionKind,
	onSelection,
}: MeasureRepositoryOptions): Promise<RepositoryMeasure> {
	// the tree and the manifests, then the repository modules they name
	const [treeEntries, manifestTexts] = await Promise.all([
		readInspectionTree(reader, repository, commitSha),
		reader.readFiles(repository, commitSha, REPOSITORY_MODULE_MANIFEST_PATHS),
	])
	const modules = detectRepositoryModules({ treeEntries, manifestTexts, inspectionKind })

	// the picked paths that name no detected module, and the measured size of what is picked
	const detectedModulePaths = new Set(modules.map((repositoryModule) => repositoryModule.path))
	const unknownModulePaths = (modulePaths ?? []).filter((modulePath) => !detectedModulePaths.has(modulePath))
	const memberPaths =
		modulePaths || inspectionKind === "upgrades" ? findWorkspaceMemberPaths({ treeEntries, manifestTexts }) : []
	const { files, inspectableBytes, treeBytes, omittedPaths, skipCounts } = toInspectableFiles({
		treeEntries,
		inspectionKind,
		modulePaths,
		memberPaths,
	})
	onSelection?.(
		treeEntries,
		files.map((file) => file.path),
	)
	if (inspectionKind !== "upgrades") {
		return {
			modules,
			inspectableBytes,
			inspectableFileCount: files.length,
			treeBytes,
			...(skipCounts ? { skipCounts } : {}),
			...(omittedPaths ? { omittedPaths } : {}),
			unknownModulePaths,
			supportsPackageChanges: false,
		}
	}
	// Require source and its own manifest in the selected tree.
	const memberFolders = new Set(memberPaths)
	const { supportsPackageChanges, unsupportedWorkspaces } = stackSelection(files, memberFolders, treeEntries)
	return {
		modules,
		inspectableBytes,
		inspectableFileCount: files.length,
		treeBytes,
		...(skipCounts ? { skipCounts } : {}),
		...(omittedPaths ? { omittedPaths } : {}),
		unknownModulePaths,
		supportsPackageChanges,
		unsupportedWorkspaces,
	}
}

/**
 * Returns picked module paths as they are stored: sorted and without repeats, or null if none is picked.
 */
export function toStoredModulePaths(modulePaths: string[] | null | undefined): string[] | null {
	if (!modulePaths || modulePaths.length === 0) {
		return null
	}
	return [...new Set(modulePaths)].sort()
}

// A manifest in a different workspace cannot establish an importer's package or runtime.
function stackSelection(
	files: { path: string }[],
	memberFolders: Set<string>,
	treeEntries: RepositoryTreeEntry[],
): { supportsPackageChanges: boolean; unsupportedWorkspaces: string[] } {
	// Include governing declarations outside the selected folder.
	const oversizedManifests = oversizedPackageManifests(treeEntries)
	const selectedPaths = files.map(({ path }) => path)
	const manifests = new Set<string>(selectedPaths.filter(isPackageManifestPath))

	// add the root manifests. in a repository with workspace members only a manifest that governs the folders below it
	// counts
	for (const rootManifestPath of findRootManifestPaths(selectedPaths, treeEntries)) {
		if (!memberFolders.size || isInheritedManifest(rootManifestPath)) {
			manifests.add(rootManifestPath)
		}
	}

	// classify each workspace by source language. an oversized manifest hides the packages of the files that it governs
	const knownManifests = new Set([...manifests, ...oversizedManifests])
	const projects = pythonManifestPathsByProject(treeEntries.map((entry) => entry.path))
	const supported = new Set<string>()
	const other = new Set<string>()

	// a file under a readable manifest supports its workspace. any other source file leaves the workspace unsupported
	for (const path of selectedPaths) {
		const workspace = toFileModulePath({ path, memberFolders })
		const manifestPath = /\.py$/i.test(path)
			? findPythonManifestPaths(path, projects).find((name) => manifests.has(name))
			: findPackageManifestPath(path, knownManifests, projects)

		// count the file for or against its workspace
		if (manifestPath && !oversizedManifests.has(manifestPath)) {
			supported.add(workspace)
		} else if (/\.(?:go|rs|py|rb|java|kt|php|vue|svelte|swift|cs|cpp|c|[cm]?[jt]sx?)$/.test(path)) {
			other.add(workspace)
		}
	}

	// Keep root metadata available when the supported code lives in top-level source folders.
	const hasRootManifest =
		["package.json", "go.mod", "Cargo.toml", "composer.json"].some((manifestName) => manifests.has(manifestName)) ||
		projects.get(".")?.some((manifestName) => manifests.has(manifestName)) ||
		[...manifests].some(
			(manifestPath) =>
				!manifestPath.includes("/") &&
				[isJvmManifest, isDotnetProject, isGemManifest].some((isManifest) => isManifest(manifestPath)),
		)
	// list the workspaces whose source no readable manifest governs
	const unsupportedWorkspaces = [...other]
		.filter((path) => !supported.has(path) && !(path === "." && hasRootManifest && !memberFolders.size))
		.sort()
	return { supportsPackageChanges: supported.size > 0, unsupportedWorkspaces }
}

// An unread workspace manifest still prevents its source from inheriting another package's dependencies.
export function oversizedPackageManifests(entries: { path: string; size: number }[]): Set<string> {
	return new Set(
		entries
			.filter(({ path, size }) => size > toFileSizeLimitBytes(path) && isPackageManifestPath(path))
			.map(({ path }) => path),
	)
}
