// Use the same paths, blob sizes and Git attributes for measurement and snapshot selection.

import type { InspectionKind } from "@carlnotes/contracts/enums"
import {
	INSPECTABLE_FILE_SIZE_LIMIT_BYTES,
	INSPECTION_SIZE_LIMIT_BYTES,
	ROOT_MODULE_PATH,
} from "@carlnotes/contracts/inspections"
import {
	hasInspectableExtension,
	isExcludedByFolder,
	isExcludedByName,
	isPythonTest,
	isRustTest,
	type SplitPath,
	sharedExclusion,
	toSplitPath,
} from "./inspectionFileRules"
import { isRulebookPath, rulebookScope } from "./inspectionRulebook"
import { packageLockfileNames } from "./packageLockfiles"
import {
	findRootManifestPaths,
	isCargoManifest,
	isPythonConstraints,
	isPythonDeclarationFile,
	isPythonManifest,
	isPythonPackageFile,
	toPackageManifestName,
} from "./packageManifestPaths"
import type { RepositoryTreeEntry } from "./repositoryReader"

// Change only the affected snapshot keys when an inspection kind changes its file selection.
export const INSPECTABLE_FILE_RULES_VERSION = { performance: 7, security: 7, quality: 7, upgrades: 10 } as const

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
	skipCounts?: Record<string, number>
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
	const rootManifestPaths = inheritedDeclarations(options, isInPickedModule)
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
		const reason = skipReason(treeEntry, options.inspectionKind, modulePaths)
		if (reason) {
			skipCounts[reason] = (skipCounts[reason] ?? 0) + 1
			return false
		}
		return isInspectableFile({ treeEntry, modulePaths }, options.inspectionKind)
	})

	// sum the kept files and every blob in the tree
	const summary = Object.keys(skipCounts).length ? { skipCounts } : {}
	const inspectableBytes = sumSizes(files)
	const treeBytes = sumSizes(treeEntries)
	if (options.measureOnly || inspectableBytes <= INSPECTION_SIZE_LIMIT_BYTES) {
		return {
			files,
			inspectableBytes,
			treeBytes,
			...summary,
			...(missingAttributePaths.length ? { omittedPaths: missingAttributePaths } : {}),
		}
	}
	const selection = selectInspectionFiles(files, INSPECTION_SIZE_LIMIT_BYTES)
	return {
		...selection,
		treeBytes,
		...summary,
		omittedPaths: [...missingAttributePaths, ...(selection.omittedPaths ?? [])],
	}
}

// Inherit declarations only for source that would pass the kind’s selection rules.
function inheritedDeclarations(options: ToInspectableFilesOptions, isPicked: (path: string) => boolean): Set<string> {
	if (options.inspectionKind !== "upgrades" || !options.modulePaths) {
		return new Set()
	}
	// Select eligible source before checking inherited declarations.
	const paths = options.treeEntries
		.filter(
			(entry) =>
				isPicked(entry.path) &&
				!skipReason(entry, "upgrades", options.modulePaths) &&
				isInspectableFile({ treeEntry: entry, modulePaths: options.modulePaths }, "upgrades"),
		)
		.map((entry) => entry.path)
	// Preserve existing npm and Go member boundaries. A Cargo member reads its workspace root for inherited dependencies.
	const manifests = findRootManifestPaths(paths, options.treeEntries).filter(
		(path) => !options.memberPaths.length || isPythonManifest(path) || isCargoManifest(path),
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

// Exclude non-evidence before the byte limit, file map and each area.
function shouldSkipTestCode(kind: InspectionKind, path: string): boolean {
	return (kind === "performance" || (kind === "upgrades" && !isManifestEvidence(path))) && isInspectionSupportPath(path)
}
function skipReason(
	entry: RepositoryTreeEntry,
	kind: InspectionKind | undefined,
	modulePaths: string[] | null,
): string | undefined {
	if (!kind) {
		return
	}
	// Match repository-wide groups before kind-specific exceptions.
	const reason = sharedExclusion(entry)
	if (reason) {
		return reason
	}
	// Keep only governing Quality rules from agent directories.
	const path = entry.path
	if (/(^|\/)\.agents\//.test(path) && !(kind === "quality" && isRulebookPath(path))) {
		return "editor"
	}
	// Read test-only dependencies from their manifest and tool configuration.
	if (shouldSkipTestCode(kind, path)) {
		return "tests"
	}
	// Admit dependency declarations before treating requirements as documentation.
	if ((kind === "upgrades" || kind === "quality") && isPythonDeclarationFile(path)) {
		return
	}
	// Keep governing Quality documents and selected root guides.
	if (
		isGuideCandidate(path) &&
		!(kind === "quality" && isRulebookPath(path)) &&
		!isRootReadme({ splitPath: toSplitPath(path), modulePaths })
	) {
		return "docs"
	}
	// Exclude even the root guide for Security.
	if (kind === "security" && isGuideCandidate(path)) {
		return "docs"
	}
	return
}

function isManifestEvidence(path: string): boolean {
	const name = toSplitPath(path).fileName
	if (isPythonPackageFile(path)) {
		return true
	}
	// Keep existing package and test configuration evidence.
	return (
		isProjectManifest(name) ||
		packageLockfileNames.includes(name) ||
		/^(go\.sum|go\.work\.sum|\.nvmrc|\.bun-version|(?:vitest|jest|playwright|cypress)\.config\.[cm]?[jt]s)$/.test(name)
	)
}
// Accept only tooling, manifests and production call sites.
function isStackFile(split: SplitPath, path: string): boolean {
	const metadata = isManifestEvidence(path)
	if (isExcludedByFolder(split, metadata)) {
		return false
	}
	// Retain dependency metadata even for test-only packages.
	if (metadata) {
		return true
	}
	// Keep executable call sites and project configuration only.
	if (isExcludedByName(split, false)) {
		return false
	}
	return (
		!!toPackageManifestName(path) ||
		/^(?:tsconfig(?:\..+)?\.json|biome\.jsonc?|\.?(?:eslint|prettier|babel)rc(?:\.json)?|bunfig\.toml)$/.test(
			split.fileName,
		)
	)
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
		return isEnvironmentTemplate(splitPath.fileName) || isPerformanceFile(splitPath, modulePaths)
	}
	// Admit inert Knip settings only for Quality.
	if (isQualityInspection && /^knip\.jsonc?$/.test(splitPath.fileName)) {
		return true
	}

	// Include README files at repository and selected module roots.
	return (
		(isQualityInspection &&
			(isPythonDeclarationFile(treeEntry.path) ||
				// Retain rulebooks and recognized configuration files.
				isRulebookPath(treeEntry.path) ||
				/^(?:Dockerfile|Makefile|Procfile|Jenkinsfile)(?:\.|$)/.test(splitPath.fileName))) ||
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
	// leave out a file over the size limit
	if (treeEntry.size > INSPECTABLE_FILE_SIZE_LIMIT_BYTES) {
		return false
	}

	// leave out a file by its folders, then by its name
	const splitPath = toSplitPath(treeEntry.path)
	const isQualityInspection = inspectionKind === "quality"
	// decide whether to include test files
	if (inspectionKind === "upgrades") {
		return isStackFile(splitPath, treeEntry.path)
	}
	const shouldIncludeTests = isQualityInspection || inspectionKind === "security"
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

// Count possible linked text conservatively before the archive supplies its contents.
export function isGuideCandidate(path: string): boolean {
	return /\.(?:md|mdx|txt|rst)$/i.test(path)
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

// Keep the same manifest names for scope selection and priority.
function isProjectManifest(path: string): boolean {
	return /(^|\/)(package\.json|pnpm-workspace\.yaml|go\.work|go\.mod|pom\.xml|Cargo\.toml|pyproject\.toml|Gemfile|composer\.json|build\.gradle(\.kts)?|[^/]+\.csproj)$/.test(
		path,
	)
}
// Keep governing files and production code ahead of supporting material.
function selectionPriority(path: string): number {
	if (isRulebookPath(path) || isProjectManifest(path)) {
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
	const isTestByName = /(^|\/)(__)?(tests?|specs?)(__)?\/|[._-](test|spec|e2e)\./i.test(filePath)
	if (isTestByName || isPythonTest(filePath) || isRustTest(filePath)) {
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
