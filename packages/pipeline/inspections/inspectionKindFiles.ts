// which files each inspection kind reads: the rules for one file, by its path, its size and the path rules of its tree
import type { InspectionKind } from "@carlnotes/contracts/enums"
import { INSPECTABLE_FILE_SIZE_LIMIT_BYTES } from "@carlnotes/contracts/inspections"
import { COMPONENT_SETTINGS_PATTERN } from "./componentFiles"
import { isDotnetBuildFile } from "./dotnetManifestPaths"
import { isBuildOutput } from "./dotnetTreeRules"
import { isInspectionSupportPath } from "./inspectionFilePriority"
import {
	hasInspectableName,
	isExcludedByFolder,
	isExcludedByName,
	isProjectManifest,
	isReadmePath,
	type SplitPath,
	sharedExclusion,
	toSplitPath,
} from "./inspectionFileRules"
import { isRulebookPath } from "./inspectionRulebook"
import { packageLockfileNames } from "./packageLockfiles"
import {
	isJvmBuildFile,
	isPythonDeclarationFile,
	isPythonPackageFile,
	toPackageManifestName,
} from "./packageManifestPaths"
import { isExcludedByPhpTree, isFrameworkOutput } from "./phpTreeRules"
import type { RepositoryTreeEntry } from "./repositoryReader"
import type { RepositoryTreeRules } from "./repositoryTreeRules"
import { isRailsSchema, isRubyPath, isRubyTemplate } from "./rubyFilePaths"
import { isRailsOutput } from "./rubyTreeRules"
import { swiftMetadataPattern, swiftProjectLimit } from "./swiftPaths"

// one file, the picked module paths and the path rules of the whole tree
type IsInspectableFileOptions = {
	treeEntry: RepositoryTreeEntry
	modulePaths: string[] | null
	treeRules: RepositoryTreeRules
}

/**
 * Checks one file against every rule but the module rule.
 */
export function isInspectableFile(
	{ treeEntry, modulePaths, treeRules }: IsInspectableFileOptions,
	inspectionKind?: InspectionKind,
): boolean {
	// leave out a file over the size limit and a file that its neighbors exclude
	const { path: filePath, size: fileSize } = treeEntry
	const isExcludedByTree =
		isBuildOutput(filePath, treeRules) || isExcludedByPhpTree(filePath, treeRules) || isRailsOutput(filePath, treeRules)
	if (fileSize > (swiftProjectLimit(filePath) ?? INSPECTABLE_FILE_SIZE_LIMIT_BYTES) || isExcludedByTree) {
		return false
	}

	// leave out private state and local environment files, such as the .env.local.php that Symfony writes
	const splitPath = toSplitPath(treeEntry.path)
	if (isPrivateConfiguration(splitPath, true)) {
		return false
	}

	// Use target membership only for Swift sources.
	const sharedSwift = filePath.endsWith(".swift") && treeEntry.isTestProject === false
	if (inspectionKind === "upgrades") {
		return isTechStackFile(splitPath, treeEntry.path, sharedSwift)
	}

	// include test files for Quality and Security
	const shouldIncludeTests = sharedSwift || inspectionKind === "quality" || inspectionKind === "security"

	// leave out a file by its folders, then by its name
	if (isExcludedByFolder(splitPath, shouldIncludeTests)) {
		return false
	}
	if (isExcludedByName(splitPath, shouldIncludeTests)) {
		return false
	}

	return isKindFile({ treeEntry, modulePaths }, inspectionKind)
}

/**
 * Returns the group of a file that an inspection kind leaves out, such as tests or docs. Returns undefined for any
 * other file.
 */
export function findSkipReason(
	{ treeEntry, modulePaths, treeRules }: IsInspectableFileOptions,
	inspectionKind: InspectionKind | undefined,
): string | undefined {
	if (!inspectionKind) {
		return
	}
	// Match repository-wide groups before kind-specific exceptions.
	const filePath = treeEntry.path
	const exclusionReason = findRepositoryExclusion(treeEntry, treeRules, inspectionKind)
	if (exclusionReason) {
		return exclusionReason
	}
	// Keep only governing Quality rules from agent directories.
	if (/(^|\/)\.agents\//.test(filePath) && !(inspectionKind === "quality" && isRulebookPath(filePath))) {
		return "editor"
	}
	// Read test-only dependencies from their manifest and tool configuration.
	if (shouldSkipTestCode(inspectionKind, treeEntry)) {
		return "tests"
	}
	// Admit dependency declarations before treating requirements as documentation.
	if ((inspectionKind === "upgrades" || inspectionKind === "quality") && isPythonDeclarationFile(filePath)) {
		return
	}
	// Keep governing Quality documents and selected root guides.
	if (
		isGuideCandidate(filePath) &&
		!(inspectionKind === "quality" && isRulebookPath(filePath)) &&
		!isRootReadme({ splitPath: toSplitPath(filePath), modulePaths })
	) {
		return "docs"
	}
	// Exclude even the root guide for Security.
	if (inspectionKind === "security" && isGuideCandidate(filePath)) {
		return "docs"
	}
	return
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
		!(hasInspectableName(splitPath) || isRootReadme({ splitPath, modulePaths }))
	)
}

/** Checks by its ending whether a file can be a guide. */
export function isGuideCandidate(filePath: string): boolean {
	return /\.(?:md|mdx|txt|rst)$/i.test(filePath)
}

// Exclude non-evidence before the byte limit, file map and each area.
function shouldSkipTestCode(
	inspectionKind: InspectionKind,
	{ path: filePath, isTestProject }: RepositoryTreeEntry,
): boolean {
	const shouldSkipTests =
		inspectionKind === "performance" || (inspectionKind === "upgrades" && !isManifestEvidence(filePath))
	if (filePath.endsWith(".swift") && isTestProject !== undefined) {
		return shouldSkipTests && isTestProject
	}
	return shouldSkipTests && (isTestProject || isInspectionSupportPath(filePath))
}

// find the group of a file that no kind reads, by its own path or by the files beside its folders. Performance alone
// reads the schema that Rails writes, because it says which columns have an index
function findRepositoryExclusion(
	treeEntry: RepositoryTreeEntry,
	treeRules: RepositoryTreeRules,
	inspectionKind: InspectionKind,
): string | undefined {
	const { path: filePath } = treeEntry

	// join the rules of each framework
	const isGeneratedOutput =
		isFrameworkOutput(filePath, treeRules) ||
		isBuildOutput(filePath, treeRules) ||
		isRailsOutput(filePath, treeRules) ||
		(inspectionKind !== "performance" && isRailsSchema(filePath))
	return sharedExclusion(treeEntry) ?? (isGeneratedOutput ? "generated" : undefined)
}

function isManifestEvidence(filePath: string): boolean {
	const fileName = toSplitPath(filePath).fileName
	if (isPythonPackageFile(filePath) || isJvmBuildFile(filePath) || isDotnetBuildFile(filePath)) {
		return true
	}
	// Keep existing package and test configuration evidence.
	return (
		swiftMetadataPattern.test(filePath) ||
		COMPONENT_SETTINGS_PATTERN.test(fileName) ||
		isProjectManifest(fileName) ||
		packageLockfileNames.includes(fileName) ||
		/^(go\.sum|go\.work\.sum|\.nvmrc|\.bun-version|(?:vitest|jest|playwright|cypress)\.config\.[cm]?[jt]s)$/.test(
			fileName,
		)
	)
}

// Accept only tooling, manifests and production call sites.
function isTechStackFile(splitPath: SplitPath, filePath: string, sharedSwift = false): boolean {
	const isManifest = isManifestEvidence(filePath)
	if (isExcludedByFolder(splitPath, isManifest || sharedSwift)) {
		return false
	}
	// Retain dependency metadata even for test-only packages.
	if (isManifest) {
		return true
	}
	// Keep executable call sites and project configuration only.
	if (isExcludedByName(splitPath, sharedSwift)) {
		return false
	}
	return (
		!!toPackageManifestName(filePath) ||
		isRubyPath(filePath) ||
		isRubyTemplate(filePath) ||
		/^(?:tsconfig(?:\..+)?\.json|biome\.jsonc?|\.?(?:eslint|prettier|babel)rc(?:\.json)?|bunfig\.toml)$/.test(
			splitPath.fileName,
		)
	)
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
		hasInspectableName(splitPath) ||
		isRootReadme({ splitPath, modulePaths })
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
		hasInspectableName(splitPath) ||
		isRootReadme({ splitPath, modulePaths })
	)
}

// Reject provider state before checking guide extensions.
function isPrivateConfiguration({ folderNames, fileName }: SplitPath, allowTemplate = false): boolean {
	return (
		folderNames.some((folderName) => folderName.toLowerCase() === ".terraform") ||
		/(?:^|\.)tf(?:state|vars|plan)(?:\.|$)/i.test(fileName) ||
		(/^\.env(?:\.|$)/i.test(fileName) && !(allowTemplate && isEnvironmentTemplate(fileName)))
	)
}

function isEnvironmentTemplate(fileName: string): boolean {
	return /^\.env\.(example|sample|template|dist)$/i.test(fileName)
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
