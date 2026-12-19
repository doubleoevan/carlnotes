// the measure of a repository at a commit, read from its tree listing and its workspace manifests with no file
// download: its repository modules with their sizes, the measured size of the picked module paths or of the whole
// repository, the sum of every blob in the tree, and the picked paths that name no detected repository module

import type { InspectionKind } from "@carlnotes/contracts/enums"
import type { RepositoryModule } from "@carlnotes/contracts/inspections"
import { INSPECTABLE_FILE_SIZE_LIMIT_BYTES, toFileModulePath, toInspectableFiles } from "./inspectableFiles"
import { findPackageManifestPath, findRootManifestPaths, isPackageManifestPath } from "./packageManifestPaths"
import {
	detectRepositoryModules,
	findWorkspaceMemberPaths,
	REPOSITORY_MODULE_MANIFEST_PATHS,
} from "./repositoryModules"
import type { RepositoryName, RepositoryReader } from "./repositoryReader"

// a repository at a commit, the reader that reads it, and the picked module paths, or null for the whole repository
type MeasureRepositoryOptions = {
	reader: RepositoryReader
	inspectionKind?: InspectionKind
	repository: RepositoryName
	commitSha: string
	modulePaths: string[] | null
}

// a repository's measure at a commit
export type RepositoryMeasure = {
	supportsPackageChanges: boolean
	unsupportedWorkspaces?: string[]
	modules: RepositoryModule[]
	inspectableBytes: number
	treeBytes: number
	omittedPaths?: string[]
	unknownModulePaths: string[]
}

/**
 * Measures a repository at a commit. The tree listing and the workspace manifests are its only reads.
 */
export async function measureRepository({
	reader,
	repository,
	commitSha,
	modulePaths,
	inspectionKind,
}: MeasureRepositoryOptions): Promise<RepositoryMeasure> {
	// the tree and the manifests, then the repository modules they name
	const [treeEntries, manifestTexts] = await Promise.all([
		reader.listTree(repository, commitSha),
		reader.readFiles(repository, commitSha, REPOSITORY_MODULE_MANIFEST_PATHS),
	])
	const modules = detectRepositoryModules({ treeEntries, manifestTexts, inspectionKind })

	// the picked paths that name no detected module, and the measured size of what is picked
	const detectedModulePaths = new Set(modules.map((repositoryModule) => repositoryModule.path))
	const unknownModulePaths = (modulePaths ?? []).filter((modulePath) => !detectedModulePaths.has(modulePath))
	const memberPaths =
		modulePaths || inspectionKind === "upgrades" ? findWorkspaceMemberPaths({ treeEntries, manifestTexts }) : []
	const { files, inspectableBytes, treeBytes, omittedPaths } = toInspectableFiles({
		treeEntries,
		inspectionKind,
		modulePaths,
		memberPaths,
	})
	if (inspectionKind !== "upgrades") {
		return {
			modules,
			inspectableBytes,
			treeBytes,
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
		treeBytes,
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
	treeEntries: { path: string; size: number }[],
): { supportsPackageChanges: boolean; unsupportedWorkspaces: string[] } {
	// collect the manifests of both ecosystems. a picked folder can inherit a root manifest that the selection excludes
	const oversizedManifests = oversizedPackageManifests(treeEntries)
	const selectedPaths = files.map(({ path }) => path)
	const manifests = new Set<string>(selectedPaths.filter(isPackageManifestPath))
	if (!memberFolders.size) {
		for (const rootManifestPath of findRootManifestPaths(selectedPaths, treeEntries)) {
			manifests.add(rootManifestPath)
		}
	}

	// classify each workspace by source language. an oversized manifest hides the packages of the files that it governs
	const knownManifests = new Set([...manifests, ...oversizedManifests])
	const supported = new Set<string>()
	const other = new Set<string>()

	// a file under a readable manifest supports its workspace. any other source file leaves the workspace unsupported
	for (const path of selectedPaths) {
		const workspace = toFileModulePath({ path, memberFolders })
		const manifestPath = findPackageManifestPath(path, knownManifests)

		// count the file for or against its workspace
		if (manifestPath && !oversizedManifests.has(manifestPath)) {
			supported.add(workspace)
		} else if (/\.(?:go|rs|py|rb|java|kt|php|swift|cs|cpp|c|[cm]?[jt]sx?)$/.test(path)) {
			other.add(workspace)
		}
	}

	// Keep root metadata available when the supported code lives in top-level source folders.
	const hasRootManifest = manifests.has("package.json") || manifests.has("go.mod")
	const unsupportedWorkspaces = [...other]
		.filter((path) => !supported.has(path) && !(path === "." && hasRootManifest && !memberFolders.size))
		.sort()
	return { supportsPackageChanges: supported.size > 0, unsupportedWorkspaces }
}

// An unread workspace manifest still prevents its source from inheriting another package's dependencies.
export function oversizedPackageManifests(entries: { path: string; size: number }[]): Set<string> {
	return new Set(
		entries
			.filter(({ path, size }) => size > INSPECTABLE_FILE_SIZE_LIMIT_BYTES && isPackageManifestPath(path))
			.map(({ path }) => path),
	)
}
