// Use the same paths, blob sizes and Git attributes for measurement and snapshot selection.

import type { InspectionKind } from "@carlnotes/contracts/enums"
import {
	INSPECTABLE_FILE_SIZE_LIMIT_BYTES,
	INSPECTION_SIZE_LIMIT_BYTES,
	ROOT_MODULE_PATH,
} from "@carlnotes/contracts/inspections"
import { COMPONENT_SETTINGS_PATTERN } from "./componentFiles"
import { isDotnetBuildFile } from "./dotnetManifestPaths"
import { isBuildOutput, isLinkedDesignerFile } from "./dotnetTreeRules"
import { isInspectionSupportPath, selectInspectionFiles } from "./inspectionFilePriority"
import {
	hasInspectableExtension,
	isExcludedByFolder,
	isExcludedByName,
	isProjectManifest,
	isReadmePath,
	type SplitPath,
	sharedExclusion,
	toFileSizeLimitBytes,
	toSplitPath,
} from "./inspectionFileRules"
import { isRulebookPath, rulebookScope } from "./inspectionRulebook"
import { packageLockfileNames } from "./packageLockfiles"
import {
	findRootManifestPaths,
	isInheritedManifest,
	isJvmBuildFile,
	isPythonConstraints,
	isPythonDeclarationFile,
	isPythonManifest,
	isPythonPackageFile,
	toPackageManifestName,
} from "./packageManifestPaths"
import { isExcludedByPhpTree, isFrameworkOutput } from "./phpTreeRules"
import type { RepositoryTreeEntry } from "./repositoryReader"
import { type RepositoryTreeRules, toRepositoryTreeRules } from "./repositoryTreeRules"

// Change only the affected snapshot keys when an inspection kind changes its file selection.
export const INSPECTABLE_FILE_RULES_VERSION = { performance: 11, security: 11, quality: 11, upgrades: 14 } as const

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
		const reason = skipReason({ treeEntry, modulePaths, treeRules }, options.inspectionKind)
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
		return !skipReason(fileOptions, inspectionKind) && isInspectableFile(fileOptions, inspectionKind)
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
				!skipReason({ treeEntry, modulePaths, treeRules }, "upgrades") &&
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

// Exclude non-evidence before the byte limit, file map and each area.
function shouldSkipTestCode(kind: InspectionKind, { path, isTestProject }: RepositoryTreeEntry): boolean {
	const shouldSkipTests = kind === "performance" || (kind === "upgrades" && !isManifestEvidence(path))
	return shouldSkipTests && (isTestProject || isInspectionSupportPath(path))
}
function skipReason(
	{ treeEntry, modulePaths, treeRules }: IsInspectableFileOptions,
	kind: InspectionKind | undefined,
): string | undefined {
	if (!kind) {
		return
	}
	// Match repository-wide groups before kind-specific exceptions.
	const path = treeEntry.path
	const reason = repositoryExclusion(treeEntry, treeRules)
	if (reason) {
		return reason
	}
	// Keep only governing Quality rules from agent directories.
	if (/(^|\/)\.agents\//.test(path) && !(kind === "quality" && isRulebookPath(path))) {
		return "editor"
	}
	// Read test-only dependencies from their manifest and tool configuration.
	if (shouldSkipTestCode(kind, treeEntry)) {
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

// find the group of a file that no kind reads, by its own path or by the files beside its folders
function repositoryExclusion(treeEntry: RepositoryTreeEntry, treeRules: RepositoryTreeRules): string | undefined {
	const isGeneratedOutput = isFrameworkOutput(treeEntry.path, treeRules) || isBuildOutput(treeEntry.path, treeRules)
	return sharedExclusion(treeEntry) ?? (isGeneratedOutput ? "generated" : undefined)
}

function isManifestEvidence(path: string): boolean {
	const name = toSplitPath(path).fileName
	if (isPythonPackageFile(path) || isJvmBuildFile(path) || isDotnetBuildFile(path)) {
		return true
	}
	// Keep existing package and test configuration evidence.
	return (
		COMPONENT_SETTINGS_PATTERN.test(name) ||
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

// one file, the picked module paths and the path rules of the whole tree
type IsInspectableFileOptions = {
	treeEntry: RepositoryTreeEntry
	modulePaths: string[] | null
	treeRules: RepositoryTreeRules
}

function isKindFile(
	{ treeEntry, modulePaths }: Omit<IsInspectableFileOptions, "treeRules">,
	inspectionKind?: InspectionKind,
): boolean {
	const splitPath = toSplitPath(treeEntry.path)
	const isQualityInspection = inspectionKind === "quality"
	// Keep the Performance additions behind the same module and size checks.
	if (inspectionKind === "performance") {
		return isPerformanceFile(splitPath, modulePaths)
	}

	// Admit safe settings as data, with only the documented templates of environment files.
	if (inspectionKind === "security") {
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

// check one file against every rule but the module rule, by its path, its size and the path rules of its tree
function isInspectableFile(
	{ treeEntry, modulePaths, treeRules }: IsInspectableFileOptions,
	inspectionKind?: InspectionKind,
): boolean {
	// leave out a file over the size limit and a file that its neighbors exclude
	const { path, size } = treeEntry
	const isExcludedByTree = isBuildOutput(path, treeRules) || isExcludedByPhpTree(path, treeRules)
	if (size > INSPECTABLE_FILE_SIZE_LIMIT_BYTES || isExcludedByTree) {
		return false
	}

	// leave out private state and local environment files, such as the .env.local.php that Symfony writes
	const splitPath = toSplitPath(treeEntry.path)
	if (isPrivateConfiguration(splitPath, true)) {
		return false
	}

	// leave out a file by its folders, then by its name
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

// one split path and the picked module paths
type IsRootReadmeOptions = { splitPath: SplitPath; modulePaths: string[] | null }

// check for a README at the repository's root or at a picked module's root
function isRootReadme({ splitPath, modulePaths }: IsRootReadmeOptions): boolean {
	// check the name, then the folder
	if (!isReadmePath(splitPath.fileName)) {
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
