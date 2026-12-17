// Compare inert text only. The source reader can replace this detector without changing the review scope.
import { createHash } from "node:crypto"

type CloneSpan = { path: string; line: number; endLine: number }
type ClonePair = { left: CloneSpan; right: CloneSpan }
type CloneDetector = (snapshotFiles: ReadonlyMap<string, string>) => { pairs: ClonePair[]; complete: boolean }
type SourceToken = { text: string; line: number }
type TokenOccurrence = { path: string; start: number; tokens: SourceToken[] }
const CLONE_WINDOW_TOKENS = 25
const MAX_CLONE_WINDOWS = 100_000
const MAX_CLONE_PAIRS = 1000

function lexicalTokens(fileText: string): SourceToken[] {
	const tokens: SourceToken[] = []
	for (const [lineIndex, sourceLine] of fileText.split("\n").entries()) {
		for (const [tokenText] of sourceLine.matchAll(/[\p{L}_$][\p{L}\p{N}_$]*|\d+(?:\.\d+)?|[^\s]/gu)) {
			tokens.push({ text: tokenText, line: lineIndex + 1 })
			// Stop tokenizing once the bounded index cannot consume more.
			if (tokens.length > MAX_CLONE_WINDOWS + CLONE_WINDOW_TOKENS) {
				return tokens
			}
		}
	}
	return tokens
}

function matchingSpan(
	{ tokens, path: filePath, start: startTokenIndex }: TokenOccurrence,
	matchingTokenCount: number,
): CloneSpan | undefined {
	const lineNumbers = new Set(
		tokens.slice(startTokenIndex, startTokenIndex + matchingTokenCount).map((token) => token.line),
	)
	if (lineNumbers.size < 5) {
		return
	}
	return {
		path: filePath,
		line: tokens[startTokenIndex]?.line ?? 1,
		endLine: tokens[startTokenIndex + matchingTokenCount - 1]?.line ?? 1,
	}
}

function tokenWindowKey(tokens: SourceToken[], startTokenIndex: number): string {
	return createHash("sha256")
		.update(
			tokens
				.slice(startTokenIndex, startTokenIndex + CLONE_WINDOW_TOKENS)
				.map((token) => token.text)
				.join("\0"),
		)
		.digest("hex")
}

export const findInspectionClones: CloneDetector = (snapshotFiles) => {
	const cloneSearch: CloneSearch = { windows: new Map(), indexed: 0, compared: 0 }
	const clonePairs: ClonePair[] = []
	for (const [filePath, fileText] of [...snapshotFiles].sort(([firstPath], [secondPath]) =>
		firstPath.localeCompare(secondPath),
	)) {
		if (!indexCloneFile({ filePath, fileText, cloneSearch, clonePairs })) {
			return { pairs: clonePairs, complete: false }
		}
	}
	return { pairs: clonePairs, complete: true }
}

type IndexCloneFileOptions = {
	filePath: string
	fileText: string
	cloneSearch: CloneSearch
	clonePairs: ClonePair[]
}

function indexCloneFile({ filePath, fileText, cloneSearch, clonePairs }: IndexCloneFileOptions): boolean {
	// report a truncated token stream even when the last window is too short
	const tokens = lexicalTokens(fileText)
	if (tokens.length > MAX_CLONE_WINDOWS + CLONE_WINDOW_TOKENS) {
		return false
	}
	// retain every eligible startTokenIndex so a shorter or single-line prefix cannot hide a later pair
	let nextDisjointStart = 0
	for (let startTokenIndex = 0; startTokenIndex + 2 * CLONE_WINDOW_TOKENS <= tokens.length; startTokenIndex++) {
		if (++cloneSearch.indexed > MAX_CLONE_WINDOWS || clonePairs.length >= MAX_CLONE_PAIRS) {
			return false
		}
		const currentOccurrence = { path: filePath, tokens, start: startTokenIndex }
		const windowDigest = tokenWindowKey(tokens, startTokenIndex)
		const occurrences = cloneSearch.windows.get(windowDigest) ?? []
		// emit one lead for each verified disjoint span
		if (startTokenIndex >= nextDisjointStart) {
			const cloneMatch = matchCloneWindow({ cloneSearch, currentOccurrence, occurrences })
			if (cloneMatch === null) {
				return false
			}
			// keep the first qualifying match for this start
			if (cloneMatch) {
				clonePairs.push(cloneMatch.pair)
				nextDisjointStart = startTokenIndex + cloneMatch.length
			}
		}
		// retain the occurrence for later files, including starts inside an earlier pair
		occurrences.push(currentOccurrence)
		cloneSearch.windows.set(windowDigest, occurrences)
	}
	return true
}

type MatchCloneWindowOptions = {
	cloneSearch: CloneSearch
	currentOccurrence: TokenOccurrence
	occurrences: TokenOccurrence[]
}

function matchCloneWindow({
	cloneSearch,
	currentOccurrence,
	occurrences,
}: MatchCloneWindowOptions): { pair: ClonePair; length: number } | null | undefined {
	const { path: filePath, start: startTokenIndex, tokens } = currentOccurrence
	for (const priorOccurrence of occurrences) {
		// bound comparisons on repeated tokens, including overlapping starts in a single file
		const tokenLimit = matchLimit(priorOccurrence, filePath, startTokenIndex, tokens.length)
		const matchingTokenCount = matchingTokens(priorOccurrence, tokens, startTokenIndex, tokenLimit)
		cloneSearch.compared += matchingTokenCount + 1
		if (cloneSearch.compared > MAX_CLONE_WINDOWS) {
			return null
		}
		// reject short prefixes without discarding the next candidate
		if (matchingTokenCount < 2 * CLONE_WINDOW_TOKENS) {
			continue
		}
		// verify line coverage on both sides before accepting the lead
		const leftSpan = matchingSpan(priorOccurrence, matchingTokenCount)
		const rightSpan = matchingSpan(currentOccurrence, matchingTokenCount)
		if (leftSpan && rightSpan) {
			return { pair: { left: leftSpan, right: rightSpan }, length: matchingTokenCount }
		}
	}
}

function matchingTokens(
	priorOccurrence: TokenOccurrence,
	tokens: SourceToken[],
	startTokenIndex: number,
	tokenLimit: number,
): number {
	let matchingTokenCount = 0
	while (
		matchingTokenCount < tokenLimit &&
		tokens[startTokenIndex + matchingTokenCount] &&
		priorOccurrence.tokens[priorOccurrence.start + matchingTokenCount]?.text ===
			tokens[startTokenIndex + matchingTokenCount]?.text
	) {
		// Count only tokens verified on both sides.
		matchingTokenCount++
	}
	return matchingTokenCount
}

function matchLimit(
	priorOccurrence: TokenOccurrence,
	filePath: string,
	startTokenIndex: number,
	tokenCount: number,
): number {
	return priorOccurrence.path === filePath ? startTokenIndex - priorOccurrence.start : tokenCount - startTokenIndex
}

type CloneSearch = { windows: Map<string, TokenOccurrence[]>; indexed: number; compared: number }
function indexChangedFiles(
	cloneSearch: CloneSearch,
	snapshotFiles: Map<string, string>,
	changedPaths: string[],
): boolean {
	cloneSearch.windows.clear()
	for (const filePath of changedPaths) {
		const tokens = lexicalTokens(snapshotFiles.get(filePath) ?? "")
		if (tokens.length > MAX_CLONE_WINDOWS + CLONE_WINDOW_TOKENS) {
			return false
		}
		// Only starts with enough tokens to verify a full clone can lead to a match.
		for (let startTokenIndex = 0; startTokenIndex + 2 * CLONE_WINDOW_TOKENS <= tokens.length; startTokenIndex++) {
			if (++cloneSearch.indexed > MAX_CLONE_WINDOWS) {
				return false
			}
			// Index all possible matches until the memory limit.
			const windowDigest = tokenWindowKey(tokens, startTokenIndex)
			const occurrences = cloneSearch.windows.get(windowDigest) ?? []
			occurrences.push({ path: filePath, start: startTokenIndex, tokens })
			cloneSearch.windows.set(windowDigest, occurrences)
		}
	}
	return true
}

function matchesChangedFile(cloneSearch: CloneSearch, filePath: string, fileText: string): boolean | null {
	const tokens = lexicalTokens(fileText)
	if (tokens.length > MAX_CLONE_WINDOWS + CLONE_WINDOW_TOKENS) {
		return null
	}
	// Skip windows absent from changed files.
	for (let startTokenIndex = 0; startTokenIndex + 2 * CLONE_WINDOW_TOKENS <= tokens.length; startTokenIndex++) {
		const occurrences = cloneSearch.windows.get(tokenWindowKey(tokens, startTokenIndex))
		if (!occurrences) {
			continue
		}
		// Charge repeated matches to the same limit across all rounds.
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
			// Require five source lines on both sides.
			if (
				matchingTokenCount >= 2 * CLONE_WINDOW_TOKENS &&
				matchingSpan(priorOccurrence, matchingTokenCount) &&
				matchingSpan({ path: filePath, tokens, start: startTokenIndex }, matchingTokenCount)
			) {
				// Accept only verified spans.
				return true
			}
		}
	}
	return false
}

/**
 * Returns changed paths and verified counterparts, or null when complete coverage needs a Full read.
 */
export function incrementalClonePaths({
	files: snapshotFiles,
	paths: changedPaths,
	remainingBytes,
}: {
	files: Map<string, string>
	paths: string[]
	remainingBytes: number
}): string[] | null {
	const includedPaths = new Set(changedPaths)
	const cloneSearch: CloneSearch = { windows: new Map(), indexed: 0, compared: 0 }
	let addedPaths = changedPaths
	// Visit only files newly included in this round.
	while (addedPaths.length) {
		if (!indexChangedFiles(cloneSearch, snapshotFiles, addedPaths)) {
			return null
		}
		if (!cloneSearch.windows.size) {
			return [...includedPaths]
		}
		addedPaths = []
		// Repeat only for new counterparts that might have their own copies.
		for (const [counterpartPath, fileText] of snapshotFiles
			.entries()
			.filter(([filePath]) => !includedPaths.has(filePath))) {
			const hasMatchingClone = matchesChangedFile(cloneSearch, counterpartPath, fileText)
			if (hasMatchingClone === false) {
				continue
			}
			// Charge each counterpart once against the expansion allowance.
			remainingBytes -= Buffer.byteLength(fileText)
			if (hasMatchingClone === null || remainingBytes < 0) {
				return null
			}
			addedPaths.push(counterpartPath)
			includedPaths.add(counterpartPath)
		}
	}
	// Keep changes and verified counterparts in one selection.
	return [...includedPaths]
}
