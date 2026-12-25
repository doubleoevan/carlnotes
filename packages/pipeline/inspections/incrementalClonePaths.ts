// find the copies of changed files in a whole selection. an incremental Quality read includes both sides of each copy

import { createMemoryCollection } from "@carlnotes/server/memoryCollection"
import { readComponentScripts } from "./componentFiles"
import { isGeneratedCsharp } from "./generatedCsharp"
import {
	CLONE_TOKEN,
	CLONE_WINDOW_TOKENS,
	type CloneSearch,
	lexicalTokens,
	MAX_CLONE_WINDOWS,
	matchingTokens,
	toComparedText,
	tokenWindowKey,
	toVerifiedClonePair,
} from "./inspectionClonePairs"
import type { SnapshotFile } from "./snapshotStream"

// the changed paths and the bytes of counterparts that the read can still add
export type IncrementalCloneRequest = { paths: string[]; remainingBytes: number }

// the windows of the files that the last round added, a number for each token of these files and the pairs of tokens
// that follow each other in these files
type ChangedFilesSearch = CloneSearch & { tokenNumbers: Map<string, number>; tokenPairs: Set<number> }

// two token numbers make one exact key below this many tokens. past this many tokens two pairs can share a key.
// a shared key only makes the search hash a file for nothing
const TOKEN_NUMBER_LIMIT = 2 ** 26

// the compressed files of the selection
type CompressedFiles = ReadonlyMap<string, Uint8Array>

/**
 * Returns the changed paths and their verified counterparts, or null if complete coverage needs a Full read.
 */
export async function incrementalClonePaths(
	{ paths: changedPaths, remainingBytes }: IncrementalCloneRequest,
	files: AsyncIterable<SnapshotFile>,
): Promise<string[] | null> {
	// hold every file compressed before the first round. a changed file can come last and each round rereads every file.
	// the duplicate check skips generated C# code, so its copies are no counterparts
	const compressedFiles = new Map<string, Uint8Array>()
	for await (const [filePath, fileText] of files) {
		if (!isGeneratedCsharp(filePath, fileText)) {
			compressedFiles.set(
				filePath,
				Bun.zstdCompressSync(readComponentScripts(filePath, fileText).sourceCode, { level: 1 }),
			)
		}
	}

	// each round starts from the files that the last round added. an added file can have copies of its own
	const includedPaths = new Set(changedPaths)
	const cloneSearch: ChangedFilesSearch = {
		windows: new Map(),
		tokenNumbers: new Map(),
		tokenPairs: new Set(),
		indexed: 0,
		compared: 0,
	}

	// stop at a round that adds no file
	let addedPaths = changedPaths
	while (addedPaths.length) {
		if (!indexChangedFiles(cloneSearch, compressedFiles, addedPaths)) {
			return null
		}

		// files too short for a clone have no copies to find
		const cloneCounterparts = cloneSearch.windows.size
			? findCounterparts(cloneSearch, compressedFiles, includedPaths)
			: []
		addedPaths = []
		for (const cloneCounterpart of cloneCounterparts) {
			// charge each counterpart once against the expansion allowance
			remainingBytes -= cloneCounterpart?.byteLength ?? 0
			if (!cloneCounterpart || remainingBytes < 0) {
				return null
			}

			// add the counterpart to the read and look for the counterpart's own copies in the next round
			addedPaths.push(cloneCounterpart.filePath)
			includedPaths.add(cloneCounterpart.filePath)
		}
	}
	return [...includedPaths]
}

// the files outside the read that hold a copy of an indexed file, one at a time so the allowance can end the search.
// null means that the search passed its limits
function* findCounterparts(
	cloneSearch: ChangedFilesSearch,
	compressedFiles: CompressedFiles,
	includedPaths: ReadonlySet<string>,
): Generator<{ filePath: string; byteLength: number } | null> {
	const collectMemory = createMemoryCollection()
	for (const [filePath, compressedFile] of compressedFiles) {
		if (includedPaths.has(filePath)) {
			continue
		}

		// skip a file with no copy
		const fileText = readCompressedFile(compressedFile)
		const hasMatchingClone = matchesChangedFile(cloneSearch, filePath, fileText)
		if (hasMatchingClone !== false) {
			yield hasMatchingClone && { filePath, byteLength: Buffer.byteLength(fileText) }
		}
		collectMemory()
	}
}

// a compressed file's text, or an empty text for a generated file or a path outside the selection
function readCompressedFile(compressedFile: Uint8Array | undefined): string {
	return compressedFile ? Bun.zstdDecompressSync(compressedFile).toString() : ""
}

// index the windows and token pairs of the files that a round starts from. false means that the files pass the limits
function indexChangedFiles(
	cloneSearch: ChangedFilesSearch,
	compressedFiles: CompressedFiles,
	changedPaths: string[],
): boolean {
	cloneSearch.windows.clear()
	cloneSearch.tokenNumbers.clear()
	cloneSearch.tokenPairs.clear()

	// the limits count the files of every round
	for (const filePath of changedPaths) {
		const tokens = lexicalTokens(readCompressedFile(compressedFiles.get(filePath)))
		if (tokens.length > MAX_CLONE_WINDOWS + CLONE_WINDOW_TOKENS) {
			return false
		}

		// keep every token pair. a file without these pairs is skipped before its windows are hashed
		indexTokenPairs(cloneSearch, tokens)

		// only a start with enough tokens to verify a full clone can lead to a match
		for (let startTokenIndex = 0; startTokenIndex + 2 * CLONE_WINDOW_TOKENS <= tokens.length; startTokenIndex++) {
			if (++cloneSearch.indexed > MAX_CLONE_WINDOWS) {
				return false
			}

			// index every possible match up to the limit
			const occurrences = cloneSearch.windows.getOrInsertComputed(tokenWindowKey(tokens, startTokenIndex), () => [])
			occurrences.push({ path: filePath, start: startTokenIndex, tokens })
		}
	}
	return true
}

// number each token and keep each pair of tokens that follow each other
function indexTokenPairs(
	{ tokenNumbers, tokenPairs }: ChangedFilesSearch,
	fileTokens: readonly { text: string }[],
): void {
	let previousNumber = -1
	for (const { text: tokenText } of fileTokens) {
		const tokenNumber = tokenNumbers.getOrInsert(tokenText, tokenNumbers.size)

		// the first token of a file follows none
		if (previousNumber >= 0) {
			tokenPairs.add(previousNumber * TOKEN_NUMBER_LIMIT + tokenNumber)
		}
		previousNumber = tokenNumber
	}
}

// the tokens where a clone can start. enough changed token pairs follow each of these tokens in a row.
// a copy holds every pair of its original. reading the pairs costs far less than hashing every window
function findCloneStarts({ tokenNumbers, tokenPairs }: ChangedFilesSearch, fileText: string): number[] {
	const startTokenIndexes: number[] = []
	let tokenCount = 0

	// the length of the row that ends at the last token and the number of that token
	let matchingTokenCount = 0
	let previousNumber: number | undefined

	// check each token as a pair with the previous token
	for (const [tokenText] of toComparedText(fileText).matchAll(CLONE_TOKEN)) {
		const tokenNumber = tokenNumbers.get(tokenText)
		const isChangedPair =
			tokenNumber !== undefined &&
			previousNumber !== undefined &&
			tokenPairs.has(previousNumber * TOKEN_NUMBER_LIMIT + tokenNumber)

		// a pair that breaks the row can start the next row with its second token
		matchingTokenCount = isChangedPair ? matchingTokenCount + 1 : 1
		previousNumber = tokenNumber
		tokenCount++

		// the start is the first of the last tokens that a clone needs
		if (matchingTokenCount >= 2 * CLONE_WINDOW_TOKENS) {
			startTokenIndexes.push(tokenCount - 2 * CLONE_WINDOW_TOKENS)
		}
	}
	return startTokenIndexes
}

// whether a file holds a verified copy of a changed file, or null if the search passes its limits
function matchesChangedFile(cloneSearch: ChangedFilesSearch, filePath: string, fileText: string): boolean | null {
	// most files end here
	const startTokenIndexes = findCloneStarts(cloneSearch, fileText)
	if (!startTokenIndexes.length) {
		return false
	}

	// a file with more tokens than the search may index needs a Full read
	const tokens = lexicalTokens(fileText)
	if (tokens.length > MAX_CLONE_WINDOWS + CLONE_WINDOW_TOKENS) {
		return null
	}

	// skip windows absent from changed files
	for (const startTokenIndex of startTokenIndexes) {
		const occurrences = cloneSearch.windows.get(tokenWindowKey(tokens, startTokenIndex))
		if (!occurrences) {
			continue
		}

		// charge repeated matches to the same limit across all rounds
		const currentOccurrence = { path: filePath, tokens, start: startTokenIndex }
		for (const priorOccurrence of occurrences) {
			const matchingTokenCount = matchingTokens(
				priorOccurrence,
				tokens,
				startTokenIndex,
				tokens.length - startTokenIndex,
			)
			cloneSearch.compared += matchingTokenCount + 1
			if (cloneSearch.compared > MAX_CLONE_WINDOWS) {
				return null
			}

			// accept only a verified span
			if (toVerifiedClonePair({ priorOccurrence, currentOccurrence, matchingTokenCount })) {
				return true
			}
		}
	}
	return false
}
