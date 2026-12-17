// the measure of a repository at a commit, read from its tree listing and its workspace manifests with no file
// download: its repository modules with their sizes, the measured size of the picked module paths or of the whole
// repository, the sum of every blob in the tree, and the picked paths that name no detected repository module

import type { InspectionKind } from "@carlnotes/contracts/enums"
import type { RepositoryModule } from "@carlnotes/contracts/inspections"
import { INSPECTABLE_FILE_SIZE_LIMIT_BYTES, toFileModulePath, toInspectableFiles } from "./inspectableFiles"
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
	const { supportsPackageChanges, unsupportedWorkspaces } = stackSelection(
		files,
		memberFolders,
		hasRootManifest(treeEntries),
		oversizedPackageManifests(treeEntries),
	)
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

// A selected source folder can inherit its root manifest even when the folder excludes root files.
export function hasRootManifest(entries: { path: string; size: number }[]): boolean {
	return entries.some(({ path, size }) => path === "package.json" && size <= INSPECTABLE_FILE_SIZE_LIMIT_BYTES)
}

// A manifest in a different workspace cannot establish an importer's package or runtime.
function stackSelection(
	files: { path: string }[],
	memberFolders: Set<string>,
	hasRoot: boolean,
	oversized: Set<string>,
): { supportsPackageChanges: boolean; unsupportedWorkspaces: string[] } {
	// collect root and workspace manifests
	const manifests = new Set(files.filter(({ path }) => /(^|\/)package\.json$/.test(path)).map(({ path }) => path))
	if (hasRoot && !memberFolders.size) {
		manifests.add("package.json")
	}
	// track supported and other modules
	const supported = new Set<string>()
	const other = new Set<string>()
	for (const { path } of files) {
		const workspace = toFileModulePath({ path, memberFolders })
		// classify each workspace by source language
		if (/\.[cm]?[jt]sx?$/.test(path) && hasManifest(path, manifests, oversized)) {
			supported.add(workspace)
		} else if (/\.(?:go|rs|py|rb|java|kt|php|swift|cs|cpp|c|[cm]?[jt]sx?)$/.test(path)) {
			other.add(workspace)
		}
	}
	// Keep root metadata available when the supported code lives in top-level source folders.
	const unsupportedWorkspaces = [...other]
		.filter((path) => !supported.has(path) && !(path === "." && manifests.has("package.json") && !memberFolders.size))
		.sort()
	return { supportsPackageChanges: supported.size > 0, unsupportedWorkspaces }
}

// An unread workspace manifest still prevents its source from inheriting another package's dependencies.
export function oversizedPackageManifests(entries: { path: string; size: number }[]): Set<string> {
	return new Set(
		entries
			.filter(({ path, size }) => size > INSPECTABLE_FILE_SIZE_LIMIT_BYTES && /(^|\/)package\.json$/.test(path))
			.map(({ path }) => path),
	)
}

function hasManifest(path: string, manifests: Set<string>, oversized: Set<string>): boolean {
	// walk parent folders for a package manifest
	for (let end = path.lastIndexOf("/"); end > 0; end = path.lastIndexOf("/", end - 1)) {
		const manifest = path.slice(0, end + 1).concat("package.json")
		// reject an oversized manifest
		if (oversized.has(manifest)) {
			return false
		}
		// accept the nearest known manifest
		if (manifests.has(manifest)) {
			return true
		}
	}
	return manifests.has("package.json")
}
