// the rules that pick an Inspection's files from a tree listing. every rule reads a path or a blob size and never a
// file's content, so a measure from the listing and a snapshot from the archive hold the same files

import type { InspectionKind } from "@carlnotes/contracts/enums"
import { isPackageEvalFixturePath } from "@carlnotes/contracts/inspectionPackageChanges"
import {
	INSPECTABLE_FILE_SIZE_LIMIT_BYTES,
	INSPECTION_SIZE_LIMIT_BYTES,
	ROOT_MODULE_PATH,
} from "@carlnotes/contracts/inspections"
import { isRulebookPath, rulebookScope } from "./inspectionRulebook"
import type { RepositoryTreeEntry } from "./repositoryReader"

// Change only the affected snapshot keys when an inspection kind changes its file selection.
export const INSPECTABLE_FILE_RULES_VERSION = { performance: 2, quality: 3, upgrades: 6 } as const

export { INSPECTABLE_FILE_SIZE_LIMIT_BYTES }

// the source, config, and schema extensions an Inspection reads. markdown is left out, except a README
export const INSPECTABLE_EXTENSIONS = new Set([
	// source
	"ts",
	"tsx",
	"mts",
	"cts",
	"js",
	"jsx",
	"mjs",
	"cjs",
	"py",
	"go",
	"rs",
	"rb",
	"java",
	"kt",
	"kts",
	"scala",
	"swift",
	"m",
	"mm",
	"c",
	"h",
	"cc",
	"cpp",
	"cxx",
	"hpp",
	"cs",
	"fs",
	"php",
	"ex",
	"exs",
	"erl",
	"clj",
	"dart",
	"lua",
	"zig",
	"sh",
	"bash",
	"zsh",
	"vue",
	"svelte",
	"astro",
	"html",
	"css",
	"scss",
	"sass",
	"less",
	// config
	"json",
	"jsonc",
	"yaml",
	"yml",
	"toml",
	"ini",
	"cfg",
	"conf",
	"xml",
	"properties",
	"gradle",
	"mod",
	// schema
	"sql",
	"graphql",
	"gql",
	"proto",
	"prisma",
	"thrift",
	"avsc",
])

// a README file name, with or without an extension, in any case
const README_FILE_NAME = /^readme(\.[^.]+)?$/i

// the dependency, build, and cache folders an Inspection never reads, at any depth
const EXCLUDED_FOLDER_NAMES = new Set([
	"node_modules",
	"vendor",
	"dist",
	"build",
	"out",
	"target",
	"coverage",
	".git",
	"__pycache__",
])

// the folders of tests, test snapshots, and generated code, at any depth
const TEST_FOLDER_NAMES = new Set(["test", "tests", "__tests__"])
const SNAPSHOT_FOLDER_NAME = "__snapshots__"
const GENERATED_FOLDER_NAMES = new Set(["generated", "__generated__"])

// the package managers' lockfile names
const LOCKFILE_NAMES = new Set([
	"package-lock.json",
	"npm-shrinkwrap.json",
	"yarn.lock",
	"pnpm-lock.yaml",
	"bun.lock",
	"bun.lockb",
	"Cargo.lock",
	"go.sum",
	"poetry.lock",
	"Pipfile.lock",
	"uv.lock",
	"Gemfile.lock",
	"composer.lock",
	"pubspec.lock",
	"mix.lock",
	"Package.resolved",
])

// the name parts of a minified file, a test file, and generated code
const MINIFIED_NAME_PART = ".min."
const TEST_NAME_PARTS = [".test.", ".spec."]
const GENERATED_NAME_PARTS = [".gen.", ".generated.", "_pb2.", ".pb."]

// the folder Drizzle and other migration tools write their schema snapshots into
const MIGRATIONS_FOLDER_NAME = "migrations"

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

// one file's path split into its folder names, its folder path, and its file name
type SplitPath = { folderNames: string[]; folderPath: string; fileName: string }

/**
 * Returns the inspectable files of a tree listing, their total size, and the total size of every blob in the tree.
 */
export function toInspectableFiles(options: ToInspectableFilesOptions): InspectableFiles {
	// keep the files of the picked modules, or every file, that every other rule passes
	const { treeEntries, modulePaths } = options
	const isInPickedModule = toPickedModuleCheck(options)
	const isQualityInspection = options.inspectionKind === "quality"
	const needsRootManifest =
		options.inspectionKind === "upgrades" && modulePaths !== null && options.memberPaths.length === 0
	const files = treeEntries.filter((treeEntry) => {
		// read inherited rules without admitting source from an unselected sibling
		const scope = isQualityInspection && isRulebookPath(treeEntry.path) ? rulebookScope(treeEntry.path) : null
		const isInheritedGuide =
			scope !== null && modulePaths?.some((path) => !scope || path === scope || path.startsWith(`${scope}/`))
		// Charge an inherited manifest exactly once and apply the same file limits.
		return (
			(isInheritedGuide ||
				(needsRootManifest && treeEntry.path === "package.json") ||
				isInPickedModule(treeEntry.path)) &&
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
	const shouldIncludeTests =
		isQualityInspection ||
		(inspectionKind === "upgrades" &&
			(splitPath.fileName === "package.json" || /\.[cm]?[jt]sx?$/.test(splitPath.fileName)))
	// apply folder exclusions
	if (isExcludedByFolder(splitPath, shouldIncludeTests)) {
		return false
	}
	if (isExcludedByName(splitPath, shouldIncludeTests)) {
		return false
	}

	// Keep the Performance additions behind the same module and size checks.
	if (inspectionKind === "performance") {
		return isPerformanceFile(splitPath, modulePaths)
	}

	// keep a file of a listed extension, or a README at the root or at a picked module's root
	return (
		(isQualityInspection &&
			(isRulebookPath(treeEntry.path) ||
				isGuideCandidate(splitPath.fileName) ||
				// recognize source files and root documentation
				isPotentialSource(splitPath.fileName))) ||
		hasInspectableExtension(splitPath.fileName) ||
		isRootReadme({ splitPath, modulePaths })
	)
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

// split a path into its folder names, its folder path, and its file name. a file at the root has the folder path "."
function toSplitPath(path: string): SplitPath {
	// the last part is the file name, and the parts before it are its folders
	const pathParts = path.split("/")
	const folderNames = pathParts.slice(0, -1)
	const fileName = pathParts.at(-1) ?? ""
	const folderPath = folderNames.length === 0 ? "." : folderNames.join("/")
	return { folderNames, folderPath, fileName }
}

// check for a dependency, build, test, snapshot, or generated folder above the file, or a migration snapshot's json
function isExcludedByFolder({ folderNames, fileName }: SplitPath, shouldIncludeTests: boolean): boolean {
	// leave out a file under any excluded folder
	const isUnderExcludedFolder = folderNames.some(
		(folderName) =>
			EXCLUDED_FOLDER_NAMES.has(folderName) ||
			(!shouldIncludeTests && TEST_FOLDER_NAMES.has(folderName)) ||
			GENERATED_FOLDER_NAMES.has(folderName) ||
			folderName === SNAPSHOT_FOLDER_NAME,
	)
	if (isUnderExcludedFolder) {
		return true
	}

	// leave out the json a migration tool writes, and keep the migrations themselves
	return fileName.endsWith(".json") && folderNames.includes(MIGRATIONS_FOLDER_NAME)
}

// check for a lockfile, a minified file, a test snapshot, a test file, or generated code by the file's name
function isExcludedByName({ fileName }: SplitPath, shouldIncludeTests: boolean): boolean {
	// leave out a lockfile, a minified file, and a test snapshot
	if (LOCKFILE_NAMES.has(fileName) || fileName.includes(MINIFIED_NAME_PART) || fileName.endsWith(".snap")) {
		return true
	}

	// leave out a test file and generated code
	return [...(shouldIncludeTests ? [] : TEST_NAME_PARTS), ...GENERATED_NAME_PARTS].some((namePart) =>
		fileName.includes(namePart),
	)
}

// check the file's extension against the list
function hasInspectableExtension(fileName: string): boolean {
	// a name with no dot after its first character has no extension
	const extensionStart = fileName.lastIndexOf(".")
	if (extensionStart <= 0) {
		return false
	}

	// compare the extension in lowercase
	return INSPECTABLE_EXTENSIONS.has(fileName.slice(extensionStart + 1).toLowerCase())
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

function isPerformanceFile(splitPath: SplitPath, modulePaths: string[] | null): boolean {
	// Exclude local inputs, state and provider caches before matching config extensions.
	const { folderNames, fileName } = splitPath
	if (folderNames.includes(".terraform") || /(?:^|\.)tf(?:state|vars|plan)(?:\.|$)|^\.env(?:\.|$)/i.test(fileName)) {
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
	// Place supporting files behind production code.
	if (/(^|\/)(examples?|samples?|demos?)\//i.test(path)) {
		return 4
	}
	if (/(^|\/)(__)?(fixtures?|mocks?)(__)?\//i.test(path)) {
		return 3
	}
	// keep eligible test files before fixtures.
	if (/(^|\/)(__)?(tests?|specs?)(__)?\/|[._-](test|spec)\./i.test(path)) {
		return 2
	}
	return 1
}

/** Fits whole files under the same limit for quotes, reservations and snapshots. */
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
