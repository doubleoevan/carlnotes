// read a commit's tree with the Git attributes that mark generated, vendored and documentation files applied to it, and
// with the files of .NET test projects marked
import { reportError } from "@carlnotes/server/monitoring"
import { runWithRetries } from "@carlnotes/server/retry"
import { markDotnetTestProjects } from "./dotnetTestProjects"
import { sharedExclusion } from "./inspectionFileRules"
import {
	type RepositoryName,
	RepositoryReadError,
	type RepositoryReader,
	type RepositoryTreeEntry,
} from "./repositoryReader"
import { markSwiftTestProjects } from "./swiftProjects"

// Apply the deepest matching Git attribute last, including explicit resets.
type AttributeRule = { folderPrefix: string; pathGlob: Bun.Glob; attributeValues: [string, boolean][] }
// Bound GitHub requests, retained patterns and CPU for a single selection.
const MAX_ATTRIBUTE_FILES = 64
const MAX_ATTRIBUTE_BYTES = 512 * 1024
const MAX_ATTRIBUTE_RULES = 2048
const MAX_ATTRIBUTE_CHECKS = 4_000_000
// Name the limit that left rules unread or unchecked. A file whose rules are not all known is never admitted.
function attributeLimitError(): RepositoryReadError {
	return new RepositoryReadError("failed", "Git attributes exceeded the Inspection selection limit")
}
// Decode a Git C-quoted pattern before splitting the attributes that follow it.
function splitAttributeRule(ruleLine: string): string[] {
	if (!ruleLine.startsWith('"')) {
		return /^[#!]/.test(ruleLine) ? [] : ruleLine.split(/\s+/)
	}
	// Accept a quoted filename with spaces, escaped punctuation or UTF-8 bytes in octal.
	const quotedPatternMatch = /^"((?:[^"\\]|\\(?:[abtnvfr"\\]|[0-3][0-7]{2}))*)"\s+/.exec(ruleLine)
	if (!quotedPatternMatch?.[1]) {
		return []
	}
	// Decode adjacent octal bytes together so non-ASCII paths survive.
	const charactersByEscape: Record<string, string> = { a: "\x07", b: "\b", t: "\t", n: "\n", v: "\v", f: "\f", r: "\r" }
	const decodedPattern = quotedPatternMatch[1].replace(
		/(?:\\[0-3][0-7]{2})+|\\(.)/g,
		(escapeText, escapedCharacter: string | undefined) => {
			if (escapedCharacter) {
				return charactersByEscape[escapedCharacter] ?? escapedCharacter
			}
			// Convert only the matched octal run.
			return Buffer.from(
				escapeText
					.slice(1)
					.split("\\")
					.map((octalDigits) => Number.parseInt(octalDigits, 8)),
			).toString()
		},
	)
	return [decodedPattern, ...ruleLine.slice(quotedPatternMatch[0].length).split(/\s+/)]
}
// Say whether attributes exclude a path, or return null if the limit on checks left some of the path's rules unchecked.
type AttributeCheck = (filePath: string) => boolean | null
// Compile each folder's patterns once.
function inspectionAttributes(attributeTextsByPath: ReadonlyMap<string, string>): AttributeCheck {
	const rulesByFolder = new Map<string, AttributeRule[]>()
	let ruleCount = 0
	for (const [attributeFilePath, attributeText] of attributeTextsByPath) {
		const folderPrefix = attributeFilePath.slice(0, -".gitattributes".length)
		const folderRules: AttributeRule[] = []
		rulesByFolder.set(folderPrefix, folderRules)
		// Keep rule order within each file.
		for (const ruleLine of attributeText.split(/\r?\n/)) {
			const [rawPattern, ...attributeTokens] = splitAttributeRule(ruleLine.trim())
			// Skip what Git ignores: a negative pattern, and a folder's pattern, which matches no file.
			if (!rawPattern || /^!|\/$/.test(rawPattern)) {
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
			folderRules.push({ folderPrefix, pathGlob: attributePattern(rawPattern), attributeValues })
		}
	}
	return matchInspectionAttributes(rulesByFolder)
}
// Match unanchored basenames at any depth. Escape each brace, because Git reads one as an ordinary character.
function attributePattern(rawPattern: string): Bun.Glob {
	const globPattern = rawPattern.replace(/\\.|[{}]/g, (matchedText) =>
		matchedText.length > 1 ? matchedText : `\\${matchedText}`,
	)
	return new Bun.Glob(globPattern.includes("/") ? globPattern.replace(/^\//, "") : `**/${globPattern}`)
}
function linguistAttributes(attributeToken: string): [string, boolean][] {
	const attributeMatch = attributeToken.match(
		/^([-!]?)(linguist-(?:generated|vendored|documentation))(?:=(true|false))?$/,
	)
	return attributeMatch?.[2] ? [[attributeMatch[2], !attributeMatch[1] && attributeMatch[3] !== "false"]] : []
}

function matchInspectionAttributes(rulesByFolder: Map<string, AttributeRule[]>): AttributeCheck {
	let remainingChecks = MAX_ATTRIBUTE_CHECKS
	// Visit ancestor directories from root to leaf so deeper rules can undo earlier exclusions.
	return (filePath) => {
		const activeExclusions = new Set<string>()
		for (let slashIndex = -1; ; ) {
			const folderRules = rulesByFolder.get(filePath.slice(0, slashIndex + 1))
			if (folderRules) {
				// Bound matching independently of the file download limit.
				if (folderRules.length > remainingChecks) {
					return null
				}
				remainingChecks -= folderRules.length
				applyAttributeRules(filePath, folderRules, activeExclusions)
			}
			// End after the file's own directory.
			slashIndex = filePath.indexOf("/", slashIndex + 1)
			if (slashIndex < 0) {
				return activeExclusions.size > 0
			}
		}
	}
}

function applyAttributeRules(filePath: string, folderRules: AttributeRule[], activeExclusions: Set<string>): void {
	for (const { folderPrefix, pathGlob, attributeValues } of folderRules) {
		if (!pathGlob.match(filePath.slice(folderPrefix.length))) {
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
 * Reads the tree at the pinned commit and marks what its Git attributes exclude and the files of .NET test projects.
 */
export async function readInspectionTree(
	repositoryReader: Pick<RepositoryReader, "listTree" | "readFiles">,
	repository: RepositoryName,
	commitSha: string,
): Promise<RepositoryTreeEntry[]> {
	const treeEntries = await readAttributedTree(repositoryReader, repository, commitSha)
	const readFiles = (paths: string[]) => repositoryReader.readFiles(repository, commitSha, paths)
	return markSwiftTestProjects(await markDotnetTestProjects(treeEntries, readFiles), readFiles)
}

// apply Git attributes at the pinned commit. mark folders with unreadable rules, and each file that the limit on checks
// left unchecked
async function readAttributedTree(
	repositoryReader: Pick<RepositoryReader, "listTree" | "readFiles">,
	repository: RepositoryName,
	commitSha: string,
): Promise<RepositoryTreeEntry[]> {
	const treeEntries = await repositoryReader.listTree(repository, commitSha)
	const attributeFiles = treeEntries.filter(
		(treeEntry) => /(^|\/)\.gitattributes$/.test(treeEntry.path) && !sharedExclusion(treeEntry),
	)

	if (!attributeFiles.length) {
		return treeEntries
	}
	// Keep unaffected folders readable without admitting source under unverified rules.
	try {
		return await applyTreeAttributes(treeEntries, attributeFiles, repositoryReader, repository, commitSha)
	} catch (error) {
		reportError(error, "inspection", { step: "attributes" })
		return excludeMissingAttributeScopes(treeEntries, attributeFiles)
	}
}

// Exclude only descendants of the unread rule files.
function excludeMissingAttributeScopes(
	treeEntries: RepositoryTreeEntry[],
	missingAttributeFiles: RepositoryTreeEntry[],
): RepositoryTreeEntry[] {
	const missingScopes = new Set(missingAttributeFiles.map(({ path }) => path.slice(0, -".gitattributes".length)))
	return treeEntries.map((treeEntry) => {
		for (let slashIndex = -1; ; ) {
			if (missingScopes.has(treeEntry.path.slice(0, slashIndex + 1))) {
				return toMissingScopeEntry(treeEntry)
			}
			// Visit only ancestor directories.
			slashIndex = treeEntry.path.indexOf("/", slashIndex + 1)
			if (slashIndex < 0) {
				return treeEntry
			}
		}
	})
}

// Leave out an entry whose rules are not all known, and name the entry as omitted.
function toMissingScopeEntry(treeEntry: RepositoryTreeEntry): RepositoryTreeEntry {
	return { ...treeEntry, isAttributeScopeMissing: true, linguistExcluded: true }
}

async function applyTreeAttributes(
	treeEntries: RepositoryTreeEntry[],
	attributeFiles: RepositoryTreeEntry[],
	repositoryReader: Pick<RepositoryReader, "readFiles">,
	repository: RepositoryName,
	commitSha: string,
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
	const attributeTextsByPath = await runWithRetries({
		attempts: 2,
		delayMs: 200,
		runAttempt: () =>
			repositoryReader.readFiles(
				repository,
				commitSha,
				attributeFiles.map((attributeFile) => attributeFile.path),
			),
	})
	// Reject replies above the file count or total byte limit.
	if (
		attributeTextsByPath.size > attributeFiles.length ||
		[...attributeTextsByPath.values()].reduce(
			(totalBytes, attributeText) => totalBytes + Buffer.byteLength(attributeText),
			0,
		) > MAX_ATTRIBUTE_BYTES
	) {
		throw attributeLimitError()
	}
	// Compile once per tree.
	const missingAttributeFiles = attributeFiles.filter(({ path }) => !attributeTextsByPath.has(path))
	const isExcludedByAttributes = inspectionAttributes(attributeTextsByPath)
	let isEveryPathChecked = true
	const checkedEntries = treeEntries.map((treeEntry) => {
		const isExcluded = isExcludedByAttributes(treeEntry.path)
		// Leave out only the paths that the limit left unchecked.
		if (isExcluded === null) {
			isEveryPathChecked = false
			return toMissingScopeEntry(treeEntry)
		}
		return isExcluded ? { ...treeEntry, linguistExcluded: true } : treeEntry
	})
	// Report a spent limit once. Every path that was checked stays.
	if (!isEveryPathChecked) {
		reportError(attributeLimitError(), "inspection", { step: "attributes" })
	}
	return missingAttributeFiles.length
		? excludeMissingAttributeScopes(checkedEntries, missingAttributeFiles)
		: checkedEntries
}
