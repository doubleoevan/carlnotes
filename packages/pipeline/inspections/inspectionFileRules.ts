import { inspectionPathExclusion } from "@carlnotes/contracts/inspectionPackageChanges"
import { reportError } from "@carlnotes/server/monitoring"
import { runWithRetries } from "@carlnotes/server/retry"
import {
	type RepositoryName,
	RepositoryReadError,
	type RepositoryReader,
	type RepositoryTreeEntry,
} from "./repositoryReader"

// Match the reader’s supported source and configuration formats.
const sourceExtensions = new Set([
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
])

/**
 * Checks whether a path names a source file by its extension.
 */
export function isInspectableSource(filePath: string): boolean {
	const fileExtension = filePath.slice(filePath.lastIndexOf(".") + 1).toLowerCase()
	return (fileExtension !== filePath && sourceExtensions.has(fileExtension)) || /\.(?:sql|pl|r)$/i.test(filePath)
}

export const INSPECTABLE_EXTENSIONS = new Set([
	...sourceExtensions,
	// Configuration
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
	"work",
	// Schema
	"sql",
	"graphql",
	"gql",
	"proto",
	"prisma",
	"thrift",
	"avsc",
])

// Exclude dependency stores and build output at any depth.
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

const TEST_FOLDER_NAMES = new Set(["test", "tests", "__tests__"])
const SNAPSHOT_FOLDER_NAME = "__snapshots__"
const GENERATED_FOLDER_NAMES = new Set(["generated", "__generated__"])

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

const MINIFIED_NAME_PART = ".min."
const TEST_NAME_PARTS = [".test.", ".spec."]
const GENERATED_NAME_PARTS = [".gen.", ".generated.", "_pb2.", ".pb."]

const MIGRATIONS_FOLDER_NAME = "migrations"

export type SplitPath = { folderNames: string[]; folderPath: string; fileName: string }

export function toSplitPath(filePath: string): SplitPath {
	// Use the current directory for root files.
	const pathParts = filePath.split("/")
	const folderNames = pathParts.slice(0, -1)
	const fileName = pathParts.at(-1) ?? ""
	const folderPath = folderNames.length === 0 ? "." : folderNames.join("/")
	return { folderNames, folderPath, fileName }
}

export function isExcludedByFolder({ folderNames, fileName }: SplitPath, shouldIncludeTests: boolean): boolean {
	// Reject excluded ancestors anywhere in the path.
	const isUnderExcludedFolder = folderNames.some(
		(folderName) =>
			EXCLUDED_FOLDER_NAMES.has(folderName) ||
			(!shouldIncludeTests && TEST_FOLDER_NAMES.has(folderName)) ||
			GENERATED_FOLDER_NAMES.has(folderName) ||
			folderName === SNAPSHOT_FOLDER_NAME,
	)
	if (isUnderExcludedFolder || inspectionPathExclusion(folderNames.join("/").concat("/")) === "generated") {
		return true
	}

	// Keep migration code while excluding generated schema snapshots.
	return fileName.endsWith(".json") && folderNames.includes(MIGRATIONS_FOLDER_NAME)
}

/** Match the Python test filenames outside conventional test folders too. */
export function isPythonTest(fileName: string): boolean {
	return /(?:^|\/)(?:test_[^/]*|[^/]*_test|conftest)\.py$/i.test(fileName)
}

export function isExcludedByName({ fileName }: SplitPath, shouldIncludeTests: boolean): boolean {
	// Exclude lockfiles, minified files and snapshots.
	if (LOCKFILE_NAMES.has(fileName) || fileName.includes(MINIFIED_NAME_PART) || fileName.endsWith(".snap")) {
		return true
	}

	// Respect the kind’s test and generated file policy.
	if (!shouldIncludeTests && isPythonTest(fileName)) {
		return true
	}
	return [...(shouldIncludeTests ? [] : TEST_NAME_PARTS), ...GENERATED_NAME_PARTS].some((namePart) =>
		fileName.includes(namePart),
	)
}

export function hasInspectableExtension(fileName: string): boolean {
	// Ignore a leading dot when finding the extension.
	const extensionStart = fileName.lastIndexOf(".")
	if (extensionStart <= 0) {
		return false
	}

	// Treat extension case consistently across filesystems.
	return INSPECTABLE_EXTENSIONS.has(fileName.slice(extensionStart + 1).toLowerCase())
}

// Apply the deepest matching Git attribute last, including explicit resets.
type AttributeRule = { scope: string; pattern: Bun.Glob; values: [string, boolean][] }
// Bound GitHub requests, retained patterns and CPU for a single selection.
const MAX_ATTRIBUTE_FILES = 64
const MAX_ATTRIBUTE_BYTES = 512 * 1024
const MAX_ATTRIBUTE_RULES = 2048
const MAX_ATTRIBUTE_CHECKS = 4_000_000
// Refuse the selection before a partial policy can admit generated source.
function attributeLimitError(): RepositoryReadError {
	return new RepositoryReadError("failed", "Git attributes exceeded the Inspection selection limit")
}
// Decode a Git C-quoted pattern before splitting the attributes that follow it.
function splitAttributeRule(line: string): string[] {
	if (!line.startsWith('"')) {
		return /^[#!]/.test(line) ? [] : line.split(/\s+/)
	}
	// Accept a quoted filename with spaces, escaped punctuation or UTF-8 bytes in octal.
	const quoted = /^"((?:[^"\\]|\\(?:[abtnvfr"\\]|[0-3][0-7]{2}))*)"\s+/.exec(line)
	if (!quoted?.[1]) {
		return []
	}
	// Decode adjacent octal bytes together so non-ASCII paths survive.
	const escapes: Record<string, string> = { a: "\x07", b: "\b", t: "\t", n: "\n", v: "\v", f: "\f", r: "\r" }
	const pattern = quoted[1].replace(/(?:\\[0-3][0-7]{2})+|\\(.)/g, (match, escaped: string | undefined) => {
		if (escaped) {
			return escapes[escaped] ?? escaped
		}
		// Convert only the matched octal run.
		return Buffer.from(
			match
				.slice(1)
				.split("\\")
				.map((octal) => Number.parseInt(octal, 8)),
		).toString()
	})
	return [pattern, ...line.slice(quoted[0].length).split(/\s+/)]
}
// Compile each folder's patterns once.
function inspectionAttributes(attributeFiles: ReadonlyMap<string, string>): (path: string) => boolean {
	const rulesByFolder = new Map<string, AttributeRule[]>()
	let ruleCount = 0
	for (const [attributeFile, attributeText] of attributeFiles) {
		const folderPrefix = attributeFile.slice(0, -".gitattributes".length)
		const rules: AttributeRule[] = []
		rulesByFolder.set(folderPrefix, rules)
		// Keep rule order within each file.
		for (const line of attributeText.split(/\r?\n/)) {
			const [rawPattern, ...attributeTokens] = splitAttributeRule(line.trim())
			if (!rawPattern || rawPattern.endsWith("/")) {
				continue
			}
			// Accept only Linguist's exclusion attributes.
			const attributeValues = attributeTokens.flatMap(linguistAttributes)
			if (!attributeValues.length) {
				continue
			}
			// Interpret an unanchored basename at every depth under this directory.
			if (++ruleCount > MAX_ATTRIBUTE_RULES || rawPattern.length > 1024) {
				throw attributeLimitError()
			}
			rules.push({ scope: folderPrefix, pattern: attributePattern(rawPattern), values: attributeValues })
		}
	}
	return matchInspectionAttributes(rulesByFolder)
}
// Match unanchored basenames at any depth.
function attributePattern(rawPattern: string): Bun.Glob {
	return new Bun.Glob(rawPattern.includes("/") ? rawPattern.replace(/^\//, "") : `**/${rawPattern}`)
}
function linguistAttributes(token: string): [string, boolean][] {
	const match = token.match(/^([-!]?)(linguist-(?:generated|vendored|documentation))(?:=(true|false))?$/)
	return match?.[2] ? [[match[2], !match[1] && match[3] !== "false"]] : []
}

function matchInspectionAttributes(rulesByFolder: Map<string, AttributeRule[]>): (path: string) => boolean {
	let remainingChecks = MAX_ATTRIBUTE_CHECKS
	// Visit ancestor directories from root to leaf so deeper rules can undo earlier exclusions.
	return (path) => {
		const activeExclusions = new Set<string>()
		for (let slashIndex = -1; ; ) {
			const rules = rulesByFolder.get(path.slice(0, slashIndex + 1))
			if (rules) {
				// Bound matching independently of the file download limit.
				remainingChecks -= rules.length
				if (remainingChecks < 0) {
					throw attributeLimitError()
				}
				applyAttributeRules(path, rules, activeExclusions)
			}
			// End after the file's own directory.
			slashIndex = path.indexOf("/", slashIndex + 1)
			if (slashIndex < 0) {
				return activeExclusions.size > 0
			}
		}
	}
}

function applyAttributeRules(path: string, rules: AttributeRule[], activeExclusions: Set<string>): void {
	for (const { scope: folderPrefix, pattern, values: attributeValues } of rules) {
		if (!pattern.match(path.slice(folderPrefix.length))) {
			continue
		}
		// Resolve each attribute independently.
		for (const [attributeName, isActive] of attributeValues) {
			if (!isActive) {
				activeExclusions.delete(attributeName)
				continue
			}
			// Preserve other active exclusions on this path.
			activeExclusions.add(attributeName)
		}
	}
}

/**
 * Applies Git attributes at the pinned commit and marks folders with unreadable rules.
 */
export async function readInspectionTree(
	reader: Pick<RepositoryReader, "listTree" | "readFiles">,
	repository: RepositoryName,
	commit: string,
): Promise<RepositoryTreeEntry[]> {
	const entries = await reader.listTree(repository, commit)
	const attributeFiles = entries.filter((entry) => /(^|\/)\.gitattributes$/.test(entry.path) && !sharedExclusion(entry))

	if (!attributeFiles.length) {
		return entries
	}
	// Keep unaffected folders readable without admitting source under unverified rules.
	try {
		return await applyTreeAttributes(entries, attributeFiles, reader, repository, commit)
	} catch (error) {
		reportError(error, "inspection", { step: "attributes" })
		return excludeMissingAttributeScopes(entries, attributeFiles)
	}
}

// Exclude only descendants of the unread rule files.
function excludeMissingAttributeScopes(
	entries: RepositoryTreeEntry[],
	missingFiles: RepositoryTreeEntry[],
): RepositoryTreeEntry[] {
	const missingScopes = new Set(missingFiles.map(({ path }) => path.slice(0, -".gitattributes".length)))
	return entries.map((entry) => {
		for (let slashIndex = -1; ; ) {
			if (missingScopes.has(entry.path.slice(0, slashIndex + 1))) {
				return { ...entry, isAttributeScopeMissing: true, linguistExcluded: true }
			}
			// Visit only ancestor directories.
			slashIndex = entry.path.indexOf("/", slashIndex + 1)
			if (slashIndex < 0) {
				return entry
			}
		}
	})
}

async function applyTreeAttributes(
	entries: RepositoryTreeEntry[],
	attributeFiles: RepositoryTreeEntry[],
	reader: Pick<RepositoryReader, "readFiles">,
	repository: RepositoryName,
	commit: string,
): Promise<RepositoryTreeEntry[]> {
	// Bound both request count and memory before fetching any file.
	if (
		attributeFiles.length > MAX_ATTRIBUTE_FILES ||
		attributeFiles.some((attributeFile) => attributeFile.size > 256 * 1024) ||
		attributeFiles.reduce((totalBytes, attributeFile) => totalBytes + attributeFile.size, 0) > MAX_ATTRIBUTE_BYTES
	) {
		throw attributeLimitError()
	}
	// Retry the same bounded selection once before marking its folders incomplete.
	const attributes = await runWithRetries({
		attempts: 2,
		delayMs: 200,
		runAttempt: () =>
			reader.readFiles(
				repository,
				commit,
				attributeFiles.map((attributeFile) => attributeFile.path),
			),
	})
	// Reject replies above the file count or total byte limit.
	if (
		attributes.size > attributeFiles.length ||
		[...attributes.values()].reduce((totalBytes, attributeText) => totalBytes + Buffer.byteLength(attributeText), 0) >
			MAX_ATTRIBUTE_BYTES
	) {
		throw attributeLimitError()
	}
	// Compile once per tree.
	const missing = attributeFiles.filter(({ path }) => !attributes.has(path))
	const isExcludedByAttributes = inspectionAttributes(attributes)
	const checked = entries.map((entry) =>
		isExcludedByAttributes(entry.path) ? { ...entry, linguistExcluded: true } : entry,
	)
	return missing.length ? excludeMissingAttributeScopes(checked, missing) : checked
}

/**
 * Returns the first exclusion common to every Inspection kind.
 */
export function sharedExclusion(entry: RepositoryTreeEntry): string | undefined {
	if (entry.linguistExcluded || entry.isAttributeScopeMissing) {
		return "attributes"
	}
	// Preserve metadata needed by package resolution.
	if (
		entry.size > 256_000 &&
		/\.json$/i.test(entry.path) &&
		!/(^|\/)(package|package-lock|npm-shrinkwrap)\.json$/.test(entry.path)
	) {
		return "data"
	}
	// Match whole folder names independently of case.
	return inspectionPathExclusion(entry.path)
}
