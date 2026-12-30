// Use the same paths, blob sizes and Git attributes for measurement and snapshot selection.

import type { InspectionKind } from "@carlnotes/contracts/enums"
import {
	INSPECTABLE_FILE_SIZE_LIMIT_BYTES,
	INSPECTION_SIZE_LIMIT_BYTES,
	ROOT_MODULE_PATH,
} from "@carlnotes/contracts/inspections"
import { isLinkedDesignerFile } from "./dotnetTreeRules"
import { selectInspectionFiles } from "./inspectionFilePriority"
import { toFileSizeLimitBytes } from "./inspectionFileRules"
import { findSkipReason, isInspectableFile } from "./inspectionKindFiles"
import { isRulebookPath, rulebookScope } from "./inspectionRulebook"
import {
	findRootManifestPaths,
	isInheritedManifest,
	isPythonConstraints,
	isPythonManifest,
} from "./packageManifestPaths"
import type { RepositoryTreeEntry } from "./repositoryReader"
import { type RepositoryTreeRules, toRepositoryTreeRules } from "./repositoryTreeRules"

// Change only the affected snapshot keys when an inspection kind changes its file selection.
export const INSPECTABLE_FILE_RULES_VERSION = { performance: 13, security: 13, quality: 13, upgrades: 16 } as const

export { INSPECTABLE_FILE_SIZE_LIMIT_BYTES }

// the designer files of one selection take at most this part of its size limit
const DESIGNER_FILES_LIMIT_BYTES = 20_000_000

// a tree listing, with null for the whole repository or with the picked modules and all workspace member paths.
// a listing of one module comes with the path rules of the whole tree
type ToInspectableFilesOptions = {
	inspectionKind?: InspectionKind
	measureOnly?: boolean
	treeRules?: RepositoryTreeRules
} & (
	| { treeEntries: RepositoryTreeEntry[]; modulePaths: null }
	| { treeEntries: RepositoryTreeEntry[]; modulePaths: string[]; memberPaths: string[] }
)

// the inspectable files, the sum of their sizes, and the sum of every blob size in the tree
type InspectableFiles = {
	skipCounts?: Record<string, number>
	omittedPaths?: string[]
	files: RepositoryTreeEntry[]
	// the designer files that link the code of the inspectable files. no model reads them, and no price counts them
	designerFiles: RepositoryTreeEntry[]
	inspectableBytes: number
	treeBytes: number
}

/**
 * Returns the inspectable files of a tree listing, their total size, and the total size of every blob in the tree.
 */
export function toInspectableFiles(options: ToInspectableFilesOptions): InspectableFiles {
	// keep the files of the picked modules, or every file, that every other rule passes
	const { treeEntries, modulePaths } = options
	const isInPickedModule = toPickedModuleCheck(options)
	const isQualityInspection = options.inspectionKind === "quality"
	const treeRules = options.treeRules ?? toRepositoryTreeRules(treeEntries)
	const rootManifestPaths = inheritedDeclarations(options, isInPickedModule, treeRules)
	// Record skips only for this selection.
	const skipCounts: Record<string, number> = {}
	const missingAttributePaths: string[] = []
	const files = treeEntries.filter((treeEntry) => {
		// read inherited rules without admitting source from an unselected sibling
		const scope = isQualityInspection && isRulebookPath(treeEntry.path) ? rulebookScope(treeEntry.path) : null
		const isInheritedGuide =
			scope !== null && modulePaths?.some((path) => !scope || path === scope || path.startsWith(`${scope}/`))
		// Count deliberate exclusions separately from omissions caused by size.
		if (!(isInheritedGuide || rootManifestPaths.has(treeEntry.path) || isInPickedModule(treeEntry.path))) {
			return false
		}
		// Keep missing directory rules separate from verified exclusions.
		if (options.inspectionKind && treeEntry.isAttributeScopeMissing) {
			missingAttributePaths.push(treeEntry.path)
			return false
		}
		// Count only paths in the owner's selected modules.
		const reason = findSkipReason({ treeEntry, modulePaths, treeRules }, options.inspectionKind)
		if (reason) {
			skipCounts[reason] = (skipCounts[reason] ?? 0) + 1
			return false
		}
		return isInspectableFile({ treeEntry, modulePaths, treeRules }, options.inspectionKind)
	})

	// sum the kept files and every blob in the tree. the designer files take their part of the size limit first
	const summary = Object.keys(skipCounts).length ? { skipCounts } : {}
	const inspectableBytes = sumSizes(files)
	const treeBytes = sumSizes(treeEntries)
	const designerFiles = selectDesignerFiles(options, isInPickedModule, treeRules)
	const sourceLimitBytes = INSPECTION_SIZE_LIMIT_BYTES - sumSizes(designerFiles)
	if (options.measureOnly || inspectableBytes <= sourceLimitBytes) {
		return {
			files,
			designerFiles,
			inspectableBytes,
			treeBytes,
			...summary,
			...(missingAttributePaths.length ? { omittedPaths: missingAttributePaths } : {}),
		}
	}
	const selection = selectInspectionFiles(files, sourceLimitBytes)
	return {
		...selection,
		designerFiles,
		treeBytes,
		...summary,
		omittedPaths: [...missingAttributePaths, ...selection.omittedPaths],
	}
}

// find the designer files of the picked modules that have their data model or page beside them. a designer file follows
// the rules of the C# files in its folder and has a size limit of its own
function selectDesignerFiles(
	{ treeEntries, modulePaths, inspectionKind }: ToInspectableFilesOptions,
	isPicked: (path: string) => boolean,
	treeRules: RepositoryTreeRules,
): RepositoryTreeEntry[] {
	const designerFiles = treeEntries.filter(({ path, size, ...treeMarks }) => {
		const isSelectable = isLinkedDesignerFile(path, treeRules) && isPicked(path) && !treeMarks.isAttributeScopeMissing
		if (!isSelectable || size > toFileSizeLimitBytes(path)) {
			return false
		}
		// check the path of a written C# file in the same folder
		const treeEntry = { ...treeMarks, path: path.replace(/\.designer\.cs$/i, ".cs"), size: 0 }
		const fileOptions = { treeEntry, modulePaths, treeRules }
		return !findSkipReason(fileOptions, inspectionKind) && isInspectableFile(fileOptions, inspectionKind)
	})
	return selectInspectionFiles(designerFiles, DESIGNER_FILES_LIMIT_BYTES).files
}

// Inherit declarations only for source that would pass the kind’s selection rules.
function inheritedDeclarations(
	options: ToInspectableFilesOptions,
	isPicked: (path: string) => boolean,
	treeRules: RepositoryTreeRules,
): Set<string> {
	if (options.inspectionKind !== "upgrades" || !options.modulePaths) {
		return new Set()
	}
	// Select eligible source before checking inherited declarations.
	const { modulePaths } = options
	const paths = options.treeEntries
		.filter(
			(treeEntry) =>
				isPicked(treeEntry.path) &&
				!findSkipReason({ treeEntry, modulePaths, treeRules }, "upgrades") &&
				isInspectableFile({ treeEntry, modulePaths, treeRules }, "upgrades"),
		)
		.map((treeEntry) => treeEntry.path)
	// Preserve existing npm and Go member boundaries. A workspace member in another language also reads the manifests
	// above it, such as the root of a Cargo workspace.
	const manifests = findRootManifestPaths(paths, options.treeEntries).filter(
		(path) => !options.memberPaths.length || isInheritedManifest(path),
	)
	// Count a project's root constraints against the same selected byte allowance.
	if (manifests.some(isPythonManifest)) {
		for (const { path } of options.treeEntries) {
			if (!path.includes("/") && isPythonConstraints(path)) {
				manifests.push(path)
			}
		}
	}
	// Count declarations and constraints once.
	return new Set(manifests)
}

// a check of whether a path is in a picked module: every path is if none is picked
function toPickedModuleCheck(options: ToInspectableFilesOptions): (path: string) => boolean {
	// read the whole repository if no module is picked
	if (options.modulePaths === null) {
		return () => true
	}

	// keep a path whose one module is picked, trying the longest member first
	const pickedModulePaths = new Set(options.modulePaths)
	const memberFolders = new Set(options.memberPaths)
	return (path) => pickedModulePaths.has(toFileModulePath({ path, memberFolders }))
}

/**
 * Returns the one module a file belongs to: its longest workspace member, else "." for every file outside the members.
 * A repository with no members groups its files by top-level folder, with "." for the files at the root. A picked module
 * reads its own files alone, never a member nested inside its folder.
 */
export function toFileModulePath({
	path,
	memberFolders,
}: {
	path: string
	memberFolders: ReadonlySet<string>
}): string {
	// Walk up the file's ancestors. The nearest workspace owns it.
	for (let end = path.lastIndexOf("/"); end > 0; end = path.lastIndexOf("/", end - 1)) {
		const folder = path.slice(0, end)
		if (memberFolders.has(folder)) {
			return folder
		}
	}

	// a file outside every member belongs to ".", the rest of a repository with members
	if (memberFolders.size > 0) {
		return ROOT_MODULE_PATH
	}

	// a repository with no members groups its files by top-level folder, or "." at the root
	const topLevelFolderEnd = path.indexOf("/")
	return topLevelFolderEnd === -1 ? ROOT_MODULE_PATH : path.slice(0, topLevelFolderEnd)
}

// sum the blob sizes of a tree listing
function sumSizes(treeEntries: RepositoryTreeEntry[]): number {
	return treeEntries.reduce((totalBytes, treeEntry) => totalBytes + treeEntry.size, 0)
}
