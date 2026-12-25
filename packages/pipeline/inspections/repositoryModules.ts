// a repository's modules: the members of its workspace manifests and "." for everything outside them, or for a
// repository with no members, its top-level folders and "." for the files at the root
import { type RepositoryModule, ROOT_MODULE_PATH } from "@carlnotes/contracts/inspections"
import { z } from "zod"
import { toFileModulePath, toInspectableFiles } from "./inspectableFiles"
import { RepositoryReadError, type RepositoryTreeEntry } from "./repositoryReader"
import { toRepositoryTreeRules } from "./repositoryTreeRules"

// a root workspace manifest, the file that marks each member folder, and the reader of its member patterns
type WorkspaceManifest = {
	manifestPath: string
	memberMarkerFileName: string
	readMemberPatterns: (manifestText: string) => string[]
}

// the four workspace manifests. a member is a folder that holds its ecosystem's own manifest, as each tool requires
const WORKSPACE_MANIFESTS: WorkspaceManifest[] = [
	{ manifestPath: "package.json", memberMarkerFileName: "package.json", readMemberPatterns: readPackageJsonWorkspaces },
	{
		manifestPath: "pnpm-workspace.yaml",
		memberMarkerFileName: "package.json",
		readMemberPatterns: readPnpmWorkspacePackages,
	},
	{ manifestPath: "go.work", memberMarkerFileName: "go.mod", readMemberPatterns: readGoWorkUses },
	{ manifestPath: "Cargo.toml", memberMarkerFileName: "Cargo.toml", readMemberPatterns: readCargoWorkspaceMembers },
]

// the root manifest paths a caller reads before it detects the modules
export const REPOSITORY_MODULE_MANIFEST_PATHS = WORKSPACE_MANIFESTS.map(
	(workspaceManifest) => workspaceManifest.manifestPath,
)

// the workspaces field of a package.json: a list of patterns, or an object that holds one
const packageJsonWorkspaces = z.object({
	workspaces: z.union([z.array(z.string()), z.object({ packages: z.array(z.string()) })]),
})

// the characters that open a quoted string in a manifest
const QUOTE_CHARACTERS = new Set(['"', "'", "`"])

// a tree listing and the text of each root manifest that exists, by its path
type DetectRepositoryModulesOptions = {
	inspectionKind?: import("@carlnotes/contracts/enums").InspectionKind
	treeEntries: RepositoryTreeEntry[]
	manifestTexts: Map<string, string>
}

/**
 * Returns a repository's modules sorted by path with "." last, each with its inspectable bytes, from its tree and root
 * manifests.
 */
export function detectRepositoryModules({
	treeEntries,
	manifestTexts,
	inspectionKind,
}: DetectRepositoryModulesOptions): RepositoryModule[] {
	// find the workspace members, then put every file in the one module it belongs to
	const memberPaths = findWorkspaceMemberPaths({ treeEntries, manifestTexts })
	const memberFolders = new Set(memberPaths)
	const moduleTreeEntries = Map.groupBy(treeEntries, (treeEntry) =>
		toFileModulePath({ path: treeEntry.path, memberFolders }),
	)

	// measure each module's own files by the inspectable rules, as an Inspection of that module alone reads them
	const treeRules = toRepositoryTreeRules(treeEntries)
	const repositoryModules = [...moduleTreeEntries].map(([modulePath, treeEntriesOfModule]) => ({
		path: modulePath,
		inspectableBytes: toInspectableFiles({
			treeEntries: treeEntriesOfModule,
			measureOnly: true,
			inspectionKind,
			modulePaths: [modulePath],
			memberPaths: memberPaths.length ? [modulePath] : [],
			treeRules,
		}).inspectableBytes,
	}))

	// leave out a module with nothing to inspect, and sort by path with ".", everything else, last
	const inspectableModules = repositoryModules.filter((repositoryModule) => repositoryModule.inspectableBytes > 0)
	return inspectableModules.toSorted((first, second) =>
		toModuleSortKey(first.path).localeCompare(toModuleSortKey(second.path)),
	)
}

/**
 * Returns the member folders every present root manifest names, with its globs matched against the tree. A pin passes
 * them to toInspectableFiles with the picked module paths.
 */
export function findWorkspaceMemberPaths({ treeEntries, manifestTexts }: DetectRepositoryModulesOptions): string[] {
	const memberPaths = new Set<string>()
	for (const workspaceManifest of WORKSPACE_MANIFESTS) {
		// skip a manifest the repository does not have
		const manifestText = manifestTexts.get(workspaceManifest.manifestPath)
		if (manifestText === undefined) {
			continue
		}

		// match the manifest's patterns against the folders that hold its marker file
		const markedFolderPaths = findMarkedFolderPaths({ treeEntries, fileName: workspaceManifest.memberMarkerFileName })
		const memberPatterns = workspaceManifest.readMemberPatterns(manifestText)
		for (const memberPath of matchMemberPatterns({ folderPaths: markedFolderPaths, memberPatterns })) {
			memberPaths.add(memberPath)
		}
	}
	return [...memberPaths]
}

// a tree listing and the marker file name
type FindMarkedFolderPathsOptions = { treeEntries: RepositoryTreeEntry[]; fileName: string }

// find every folder below the root that directly holds a file of the name
function findMarkedFolderPaths({ treeEntries, fileName }: FindMarkedFolderPathsOptions): string[] {
	// a marker file at the root has no slash before its name, so the root is never matched
	const markerFileSuffix = `/${fileName}`
	const markerPaths = treeEntries.map((treeEntry) => treeEntry.path).filter((path) => path.endsWith(markerFileSuffix))
	return markerPaths.map((markerPath) => markerPath.slice(0, -markerFileSuffix.length))
}

// the candidate folders and a manifest's member patterns
type MatchMemberPatternsOptions = { folderPaths: string[]; memberPatterns: string[] }

// keep the folders a pattern matches and no "!" pattern excludes. the root is never a member, because it is the module "."
function matchMemberPatterns({ folderPaths, memberPatterns }: MatchMemberPatternsOptions): string[] {
	// Limit the synchronous work a public manifest can request before the size check.
	if (
		memberPatterns.length > 2048 ||
		memberPatterns.some((pattern) => pattern.length > 1024) ||
		folderPaths.length * memberPatterns.length > 2_000_000
	) {
		throw new RepositoryReadError("failed", "Workspace patterns exceed the inspection limit")
	}

	// split the patterns into the included and the excluded, as globs over folder paths
	const normalizedPatterns = memberPatterns.map(toNormalizedPattern)
	const includedPatterns = normalizedPatterns.filter((pattern) => !pattern.startsWith("!"))
	const excludedPatterns = normalizedPatterns.filter((pattern) => pattern.startsWith("!"))
	try {
		const includedGlobs = includedPatterns.map((pattern) => new Bun.Glob(pattern))
		const excludedGlobs = excludedPatterns.map((pattern) => new Bun.Glob(pattern.slice(1)))

		// keep a folder an included glob matches and no excluded glob does
		return folderPaths.filter(
			(folderPath) =>
				includedGlobs.some((glob) => glob.match(folderPath)) && !excludedGlobs.some((glob) => glob.match(folderPath)),
		)
	} catch {
		// A malformed exclusion must never silently broaden the selected workspace.
		throw new RepositoryReadError("failed", "Invalid workspace pattern")
	}
}

// trim a pattern, unquote it, and drop a leading "./" and a trailing "/", keeping a leading "!"
function toNormalizedPattern(memberPattern: string): string {
	// set the "!" aside while the folder pattern is trimmed
	const unquotedPattern = toUnquoted(memberPattern)
	const isExcluded = unquotedPattern.startsWith("!")
	const patternBody = isExcluded ? unquotedPattern.slice(1) : unquotedPattern

	// drop the leading "./" and the trailing "/", then put the "!" back
	const folderPattern = patternBody.replace(/^(\.\/)+/, "").replace(/\/+$/, "")
	return isExcluded ? `!${folderPattern}` : folderPattern
}

// read a package.json's workspaces, or none if the file is not json or has no list
function readPackageJsonWorkspaces(manifestText: string): string[] {
	// parse the json, and read a file that does not parse as one with no workspaces
	let packageJson: unknown
	try {
		packageJson = JSON.parse(manifestText)
	} catch {
		return []
	}

	// read the list, or the list inside the object form
	const parseWorkspacesResult = packageJsonWorkspaces.safeParse(packageJson)
	if (!parseWorkspacesResult.success) {
		return []
	}
	const workspaces = parseWorkspacesResult.data.workspaces
	return Array.isArray(workspaces) ? workspaces : workspaces.packages
}

// read the packages list of a pnpm-workspace.yaml, as a block list or a list on the key's own line
function readPnpmWorkspacePackages(manifestText: string): string[] {
	// find the top-level packages key, without comments
	const lines = manifestText.split("\n").map((line) => toUncommentedLine({ line, commentMarker: "#" }))
	const packagesLineIndex = lines.findIndex((line) => /^packages\s*:/.test(line))
	if (packagesLineIndex === -1) {
		return []
	}

	// read a flow list on the key's own line
	const inlineValue = (lines[packagesLineIndex] ?? "").replace(/^packages\s*:/, "").trim()
	if (inlineValue.startsWith("[")) {
		return inlineValue
			.replace(/^\[|\]$/g, "")
			.split(",")
			.map(toUnquoted)
			.filter(Boolean)
	}

	// read the dash items below the key, until the next top-level key
	const followingLines = lines.slice(packagesLineIndex + 1)
	const nextKeyOffset = followingLines.findIndex((line) => /^[^\s-]/.test(line))
	const listLines = nextKeyOffset === -1 ? followingLines : followingLines.slice(0, nextKeyOffset)
	return listLines.flatMap((line) => line.trim().match(/^-\s*(\S.*)$/s)?.[1] ?? []).map(toUnquoted)
}

// read the use directives of a go.work, in the single form and the block form
function readGoWorkUses(manifestText: string): string[] {
	// drop the line comments
	const goWorkText = manifestText
		.split("\n")
		.map((line) => toUncommentedLine({ line, commentMarker: "//" }))
		.join("\n")

	// read each block's paths, then each single directive's path. a block that nothing closes ends with the file, so a
	// hostile file is read once
	const blockPaths = [...goWorkText.matchAll(/^[ \t]*use[ \t]*\(([^)]*)/gm)].flatMap((blockMatch) =>
		(blockMatch[1] ?? "").split(/\s+/).filter(Boolean),
	)
	const singlePaths = [...goWorkText.matchAll(/^[ \t]*use[ \t]+([^\s(]\S*)/gm)].map(
		(singleMatch) => singleMatch[1] ?? "",
	)
	return [...blockPaths, ...singlePaths]
}

// read the members of a Cargo.toml's [workspace] table
function readCargoWorkspaceMembers(manifestText: string): string[] {
	// find the [workspace] table, without comments
	const lines = manifestText.split("\n").map((line) => toUncommentedLine({ line, commentMarker: "#" }))
	const workspaceLineIndex = lines.findIndex((line) => line.trim() === "[workspace]")
	if (workspaceLineIndex === -1) {
		return []
	}

	// read the members array inside the table, which ends at the next table header
	const tableLines = lines.slice(workspaceLineIndex + 1)
	const nextTableOffset = tableLines.findIndex((line) => line.trim().startsWith("["))
	const workspaceTableText = (nextTableOffset === -1 ? tableLines : tableLines.slice(0, nextTableOffset)).join("\n")
	const membersMatch = workspaceTableText.match(/^[ \t]*members[ \t]*=[ \t]*\[([^\]]*)/m)
	return [...(membersMatch?.[1] ?? "").matchAll(/"([^"]*)"|'([^']*)'/g)].map(
		(memberMatch) => memberMatch[1] ?? memberMatch[2] ?? "",
	)
}

// a manifest line and its comment marker
type ToUncommentedLineOptions = { line: string; commentMarker: string }

// cut a line at its comment marker, if the marker is outside quotes
function toUncommentedLine({ line, commentMarker }: ToUncommentedLineOptions): string {
	let openQuote: string | null = null
	for (let i = 0; i < line.length; i++) {
		// skip over a quoted string, so a marker inside it is kept
		const character = line[i] ?? ""
		if (openQuote !== null) {
			openQuote = character === openQuote ? null : openQuote
			continue
		}

		// open a quoted string
		if (QUOTE_CHARACTERS.has(character)) {
			openQuote = character
			continue
		}

		// cut the line at the first marker outside quotes
		if (line.startsWith(commentMarker, i)) {
			return line.slice(0, i)
		}
	}
	return line
}

// trim a value and drop the quotes around it
function toUnquoted(value: string): string {
	// a quoted value opens and closes with the same quote character
	const trimmedValue = value.trim()
	const firstCharacter = trimmedValue.at(0) ?? ""
	const isQuoted =
		QUOTE_CHARACTERS.has(firstCharacter) && trimmedValue.endsWith(firstCharacter) && trimmedValue.length > 1
	return isQuoted ? trimmedValue.slice(1, -1) : trimmedValue
}

// the key that sorts "." after every folder path
function toModuleSortKey(modulePath: string): string {
	return modulePath === ROOT_MODULE_PATH ? "\uffff" : modulePath
}
