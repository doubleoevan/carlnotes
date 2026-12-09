import type { InspectionKind } from "@carlnotes/contracts/enums"
// the measure of a repository at a commit, read from its tree listing and its workspace manifests with no file
// download: its repository modules with their sizes, the measured size of the picked module paths or of the whole
// repository, the sum of every blob in the tree, and the picked paths that name no detected repository module

import type { RepositoryModule } from "@carlnotes/contracts/inspections"
import { toInspectableFiles } from "./inspectableFiles"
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
	modules: RepositoryModule[]
	inspectableBytes: number
	treeBytes: number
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
	const { inspectableBytes, treeBytes } =
		modulePaths === null
			? toInspectableFiles({ treeEntries, inspectionKind, modulePaths: null })
			: toInspectableFiles({
					inspectionKind,
					treeEntries,
					modulePaths,
					memberPaths: findWorkspaceMemberPaths({ treeEntries, manifestTexts }),
				})
	return { modules, inspectableBytes, treeBytes, unknownModulePaths }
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
