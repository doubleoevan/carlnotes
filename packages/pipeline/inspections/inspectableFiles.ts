// the rules that pick an Inspection's files from a tree listing. every rule reads a path or a blob size and never a
// file's content, so a measure from the listing and a snapshot from the archive hold the same files

import type { InspectionKind } from "@carlnotes/contracts/enums"
import { isPackageEvalFixturePath } from "@carlnotes/contracts/inspectionPackageChanges"
import {
	INSPECTABLE_FILE_SIZE_LIMIT_BYTES,
	INSPECTION_SIZE_LIMIT_BYTES,
	ROOT_MODULE_PATH,
} from "@carlnotes/contracts/inspections"
import {
	hasInspectableExtension,
	isExcludedByFolder,
	isExcludedByName,
	type SplitPath,
	toSplitPath,
} from "./inspectionFileRules"
import { isRulebookPath, rulebookScope } from "./inspectionRulebook"
import { findRootManifestPaths, isPackageManifestPath, toPackageManifestName } from "./packageManifestPaths"
import type { RepositoryTreeEntry } from "./repositoryReader"

// Change only the affected snapshot keys when an inspection kind changes its file selection.
export const INSPECTABLE_FILE_RULES_VERSION = { performance: 4, security: 4, quality: 4, upgrades: 7 } as const

export { INSPECTABLE_FILE_SIZE_LIMIT_BYTES }

// a README file name, with or without an extension, in any case
const README_FILE_NAME = /^readme(\.[^.]+)?$/i

// what the rules are given: a tree listing, and null for the whole repository, or the picked module paths with the
// workspace member paths that decide which module each file belongs to
type ToInspectableFilesOptions = { inspectionKind?: InspectionKind; measureOnly?: boolean } & (
	| { treeEntries: RepositoryTreeEntry[]; modulePaths: null }
	| { treeEntries: RepositoryTreeEntry[]; modulePaths: string[]; memberPaths: string[] }
)

// the inspectable files, the sum of their sizes, and the sum of every blob size in the tree
type InspectableFiles = {
	omittedPaths?: string[]
	files: RepositoryTreeEntry[]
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
	const inheritsRootManifest =
		options.inspectionKind === "upgrades" && modulePaths !== null && options.memberPaths.length === 0
	const pickedPaths = inheritsRootManifest ? treeEntries.map(({ path }) => path).filter(isInPickedModule) : []
	const rootManifestPaths = new Set<string>(findRootManifestPaths(pickedPaths, treeEntries))
	const files = treeEntries.filter((treeEntry) => {
		// read inherited rules without admitting source from an unselected sibling
		const scope = isQualityInspection && isRulebookPath(treeEntry.path) ? rulebookScope(treeEntry.path) : null
		const isInheritedGuide =
			scope !== null && modulePaths?.some((path) => !scope || path === scope || path.startsWith(`${scope}/`))
		// Charge an inherited manifest exactly once and apply the same file limits.
		return (
			(isInheritedGuide || rootManifestPaths.has(treeEntry.path) || isInPickedModule(treeEntry.path)) &&
			isInspectableFile({ treeEntry, modulePaths }, options.inspectionKind)
		)
	})

	// sum the kept files and every blob in the tree
	const inspectableBytes = sumSizes(files)
	const treeBytes = sumSizes(treeEntries)
	if (options.measureOnly || inspectableBytes <= INSPECTION_SIZE_LIMIT_BYTES) {
		return { files, inspectableBytes, treeBytes }
	}
	return { ...selectInspectionFiles(files, INSPECTION_SIZE_LIMIT_BYTES), treeBytes }
}

// one file and the picked module paths
type IsInspectableFileOptions = { treeEntry: RepositoryTreeEntry; modulePaths: string[] | null }

function isKindFile({ treeEntry, modulePaths }: IsInspectableFileOptions, inspectionKind?: InspectionKind): boolean {
	const splitPath = toSplitPath(treeEntry.path)
	const isQualityInspection = inspectionKind === "quality"
	// Keep the Performance additions behind the same module and size checks.
	if (inspectionKind === "performance") {
		return isPerformanceFile(splitPath, modulePaths)
	}

	// Admit safe settings as data, excluding private state and local environment overrides.
	if (inspectionKind === "security") {
		if (isPrivateConfiguration(splitPath, true)) {
			return false
		}
		// Allow only documented templates and public evidence.
		return (
			isEnvironmentTemplate(splitPath.fileName) ||
			isPerformanceFile(splitPath, modulePaths) ||
			isGuideCandidate(treeEntry.path) ||
			isRulebookPath(treeEntry.path)
		)
	}
	// Admit inert Knip settings only for Quality.
	if (isQualityInspection && /^knip\.jsonc?$/.test(splitPath.fileName)) {
		return true
	}

	// Include README files at repository and selected module roots.
	return (
		(isQualityInspection &&
			(isRulebookPath(treeEntry.path) ||
				isGuideCandidate(splitPath.fileName) ||
				// Check source and documentation eligibility.
				isPotentialSource(splitPath.fileName))) ||
		hasInspectableExtension(splitPath.fileName) ||
		isRootReadme({ splitPath, modulePaths })
	)
}

/**
 * Checks whether the earlier selection rules left out an admitted file.
 */
export function isAdditionalPolicyPath(
	filePath: string,
	inspectionKind: InspectionKind,
	modulePaths: string[] | null,
): boolean {
	const splitPath = toSplitPath(filePath)
	if (inspectionKind === "quality") {
		return /^knip\.jsonc$/.test(splitPath.fileName)
	}
	if (inspectionKind !== "security") {
		return false
	}
	// Compare with the old Security eligibility rule on this already admitted file.
	return (
		isExcludedByFolder(splitPath, false) ||
		isExcludedByName(splitPath, false) ||
		!(hasInspectableExtension(splitPath.fileName) || isRootReadme({ splitPath, modulePaths }))
	)
}

// check one file against every rule but the module rule, by its path and its size alone
function isInspectableFile(
	{ treeEntry, modulePaths }: IsInspectableFileOptions,
	inspectionKind?: InspectionKind,
): boolean {
	// synthetic repositories supply evaluation inputs, not installed dependencies
	if (inspectionKind === "upgrades" && isPackageEvalFixturePath(treeEntry.path)) {
		return false
	}

	// leave out a file over the size limit
	if (treeEntry.size > INSPECTABLE_FILE_SIZE_LIMIT_BYTES) {
		return false
	}

	// leave out a file by its folders, then by its name
	const splitPath = toSplitPath(treeEntry.path)
	const isQualityInspection = inspectionKind === "quality"
	// decide whether to include test files
	if (inspectionKind === "performance" && isInspectionSupportPath(treeEntry.path)) {
		return false
	}
	const shouldIncludeTests =
		isQualityInspection ||
		inspectionKind === "security" ||
		(inspectionKind === "upgrades" &&
			(isPackageManifestPath(treeEntry.path) || toPackageManifestName(treeEntry.path) !== undefined))
	// apply folder exclusions
	if (isExcludedByFolder(splitPath, shouldIncludeTests)) {
		return false
	}
	if (isExcludedByName(splitPath, shouldIncludeTests)) {
		return false
	}

	return isKindFile({ treeEntry, modulePaths }, inspectionKind)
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

/**
 * Returns whether a path names a README, with or without an extension, in any case.
 */
export function isReadmePath(path: string): boolean {
	return README_FILE_NAME.test(path.split("/").at(-1) ?? "")
}

// one split path and the picked module paths
type IsRootReadmeOptions = { splitPath: SplitPath; modulePaths: string[] | null }

// check for a README at the repository's root or at a picked module's root
function isRootReadme({ splitPath, modulePaths }: IsRootReadmeOptions): boolean {
	// check the name, then the folder
	if (!README_FILE_NAME.test(splitPath.fileName)) {
		return false
	}
	return splitPath.folderPath === "." || (modulePaths?.includes(splitPath.folderPath) ?? false)
}

// sum the blob sizes of a tree listing
function sumSizes(treeEntries: RepositoryTreeEntry[]): number {
	return treeEntries.reduce((totalBytes, treeEntry) => totalBytes + treeEntry.size, 0)
}

// Count unfamiliar source candidates against the byte limits. The archive reader validates the text.
// Count possible linked text conservatively before the archive supplies its contents.
export function isGuideCandidate(path: string): boolean {
	return /\.(?:md|mdx|txt|rst)$/i.test(path)
}
function isPotentialSource(fileName: string): boolean {
	return (
		!fileName.startsWith(".") &&
		!/\.(?:md|mdx|txt|rst|pdf|zip|tar|gz|br|xz|7z|png|ico|gif|jpe?g|webp|avif|svg|mov|mp[34]|ogg|wav|webm|ttf|otf|woff2?|wasm|bin|exe|dll|o|so|a|class|jar|pyc|sqlite|db|map|pem|key|env)$/i.test(
			fileName,
		)
	)
}

function isEnvironmentTemplate(fileName: string): boolean {
	return /^\.env\.(example|sample|template|dist)$/i.test(fileName)
}
// Reject provider state before checking guide extensions.
function isPrivateConfiguration({ folderNames, fileName }: SplitPath, allowTemplate = false): boolean {
	return (
		folderNames.some((folderName) => folderName.toLowerCase() === ".terraform") ||
		/(?:^|\.)tf(?:state|vars|plan)(?:\.|$)/i.test(fileName) ||
		(/^\.env(?:\.|$)/i.test(fileName) && !(allowTemplate && isEnvironmentTemplate(fileName)))
	)
}

function isPerformanceFile(splitPath: SplitPath, modulePaths: string[] | null): boolean {
	const { fileName } = splitPath
	if (isPrivateConfiguration(splitPath)) {
		return false
	}
	// match supported filenames and extensions
	return (
		/^(?:(?:Dockerfile|Procfile|Jenkinsfile)(?:\.[\w.-]+)?|[\w.-]+\.Dockerfile|.+\.tf)$/i.test(fileName) ||
		hasInspectableExtension(fileName) ||
		isRootReadme({ splitPath, modulePaths })
	)
}

// keep governing files and production code ahead of supporting material
function selectionPriority(path: string): number {
	if (
		isRulebookPath(path) ||
		/(^|\/)(package\.json|pnpm-workspace\.yaml|go\.work|go\.mod|pom\.xml|Cargo\.toml|pyproject\.toml|Gemfile|composer\.json|build\.gradle(\.kts)?|[^/]+\.csproj)$/.test(
			path,
		)
	) {
		return 0
	}
	// Rank generated and documentation files last.
	if (/(^|\/)(generated|gen|dist)\/|\.(generated|gen|pb)\./i.test(path)) {
		return 6
	}
	if (isReadmePath(path) || /(^|\/)docs?\/|\.(mdx?|rst|txt)$/i.test(path)) {
		return 5
	}
	return supportGroup(path)
}

// Keep applicability independent of a manifest's or rulebook's sorting priority.
function supportGroup(filePath: string): number {
	if (/(^|\/)(examples?|samples?|demos?)\//i.test(filePath)) {
		return 4
	}
	if (/(^|\/)(__)?(fixtures?|mocks?|evals?)(__)?\/|[._-](fixture|mock|eval)\./i.test(filePath)) {
		return 3
	}
	// Keep unit and integration tests behind production code.
	if (/(^|\/)(__)?(tests?|specs?)(__)?\/|[._-](test|spec)\.|(^|\/)test_[^/]+\.py$/i.test(filePath)) {
		return 2
	}
	return 1
}

export function isInspectionSupportPath(filePath: string): boolean {
	return supportGroup(filePath) !== 1
}

/**
 * Fits whole files under the same limit for quotes, reservations and snapshots.
 */
export function selectInspectionFiles(
	candidates: RepositoryTreeEntry[],
	limit: number,
): Omit<InspectableFiles, "treeBytes"> {
	// sort bytewise independently of the host locale and tree traversal
	const ordered = candidates.map((file) => ({
		file,
		priority: selectionPriority(file.path),
		path: Buffer.from(file.path),
	}))
	ordered.sort((left, right) => left.priority - right.priority || Buffer.compare(left.path, right.path))
	const files: RepositoryTreeEntry[] = []
	const omittedPaths: string[] = []
	let inspectableBytes = 0

	// keep looking after an entry that misses the remaining space
	for (const { file } of ordered) {
		if (inspectableBytes + file.size > limit) {
			omittedPaths.push(file.path)
			continue
		}
		// Charge the byte allowance only for selected whole files.
		files.push(file)
		inspectableBytes += file.size
	}
	return { files, inspectableBytes, omittedPaths }
}
