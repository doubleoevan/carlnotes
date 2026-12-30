// what one snapshot read found. the read has the repository map, the static check candidates and the package call sites
import { createHash } from "node:crypto"
import type { ScriptUses, SourceReaderResult } from "@carlnotes/contracts/sourceReader"
import {
	type InspectionRepositoryMap,
	limitInspectionMap,
	toInspectionMap,
	toLineVisibility,
} from "./inspectionRepositoryMap"

export type InspectionSourceRead = Pick<
	SourceReaderResult,
	"localHints" | "candidates" | "packageCallSites" | "incompletePackages" | "packageManifests" | "peakResidentBytes"
> & {
	map: InspectionRepositoryMap
	swiftImports?: Map<string, string[]>
	scriptUses?: Map<string, ScriptUses>
	// the selected files with no entry in the map, or every selected file of a degraded read
	unreadPaths: string[]
	// the failure that left a degraded read without the source reader. a degraded read maps paths, hashes and sizes alone
	readerFailure?: Error
}

/**
 * Joins the results of a read's batches into one read with the paths that no batch could read.
 */
export function joinSourceReads(
	readerResults: readonly SourceReaderResult[],
	unreadPaths: Iterable<string>,
): InspectionSourceRead {
	// Strip review evidence before deriving discovery inputs or storing the repository map.
	const scriptUses = new Map<string, ScriptUses>()
	const swiftImports = new Map<string, string[]>()
	const files = readerResults
		.flatMap((result) => result.files)
		.map((file) => {
			if (!file.scriptUses && !file.swiftImports) {
				return file
			}
			// Keep the live syntax facts only for this selection.
			const { scriptUses: uses, swiftImports: modules, ...mapped } = file
			if (modules) {
				swiftImports.set(file.path, modules)
			}
			// Keep script facts independent of Swift imports.
			if (uses) {
				scriptUses.set(file.path, uses)
			}
			return mapped
		})
	// Drop edges to unread files while joining batches.
	return {
		localHints: readerResults.flatMap((result) => result.localHints ?? []),
		map: toInspectionMap(files),
		...(swiftImports.size ? { swiftImports } : {}),
		...(scriptUses.size ? { scriptUses } : {}),
		candidates: readerResults.flatMap((readerResult) => readerResult.candidates).sort(orderByPath("path")),
		packageCallSites: readerResults
			.flatMap((readerResult) => readerResult.packageCallSites)
			.sort(orderByPath("filePath")),
		// the batches each list their own files alone
		incompletePackages: readerResults
			.flatMap((readerResult) => readerResult.incompletePackages)
			.sort(orderByPath("filePath")),
		packageManifests: readerResults.flatMap((readerResult) => readerResult.packageManifests).sort(orderByPath("path")),
		unreadPaths: [...unreadPaths].sort(),
		peakResidentBytes: Math.max(...readerResults.map((readerResult) => readerResult.peakResidentBytes)),
	}
}

/**
 * Returns a degraded read of the files: each file's path, hash, size and line count, and no symbols, imports, calls,
 * candidates or package call sites. Every file stays unread by the source reader and stays in the snapshot.
 */
export function toDegradedSourceRead(files: ReadonlyMap<string, string>, readerFailure: Error): InspectionSourceRead {
	// encode every file into one buffer. a string of n UTF-16 code units takes at most 3n bytes in UTF-8
	let longestFileTextLength = 0
	for (const fileText of files.values()) {
		longestFileTextLength = Math.max(longestFileTextLength, fileText.length)
	}
	const textEncoder = new TextEncoder()
	const encodedFileBuffer = new Uint8Array(longestFileTextLength * 3)

	// hash and count each file as the source reader does, so the read decision compares the same values
	const sourceFiles = [...files].map(([path, fileText]) => {
		const { written: encodedByteCount } = textEncoder.encodeInto(fileText, encodedFileBuffer)
		return {
			path,
			hash: createHash("sha256").update(encodedFileBuffer.subarray(0, encodedByteCount)).digest("hex"),
			bytes: encodedByteCount,
			lines: fileText.split("\n").length,
			language: "text",
			symbols: [],
			references: [],
			unresolved: [],
			calls: [],
			routes: [],
			jobs: [],
			queries: [],
		}
	})
	return {
		...joinSourceReads([], [...files.keys()]),
		map: toInspectionMap(sourceFiles),
		peakResidentBytes: 0,
		readerFailure,
	}
}

/**
 * Returns the read limited to the map entries of the visible files and the candidates on the files' visible lines. A
 * candidate names the query behind its call only if the query's line is visible too.
 */
export function limitSourceRead<SourceRead extends Pick<InspectionSourceRead, "map" | "candidates">>(
	sourceRead: SourceRead,
	visibleFiles: ReadonlyMap<string, string>,
): SourceRead {
	// split each file's lines once no matter how many candidates the file has
	const lineVisibilityByPath = new Map(
		sourceRead.map.files.flatMap((mapFile) => {
			const visibleText = visibleFiles.get(mapFile.path)
			return visibleText === undefined ? [] : [[mapFile.path, toLineVisibility(mapFile, visibleText)] as const]
		}),
	)
	const isLineVisible = (filePath: string, lineNumber: number): boolean =>
		!!lineVisibilityByPath.get(filePath)?.(lineNumber)
	return {
		...sourceRead,
		map: limitInspectionMap(sourceRead.map, visibleFiles),
		candidates: sourceRead.candidates.flatMap(({ queryPath, queryLine, ...sourceCandidate }) => {
			if (!isLineVisible(sourceCandidate.path, sourceCandidate.line)) {
				return []
			}
			if (queryPath && queryLine && isLineVisible(queryPath, queryLine)) {
				return [{ ...sourceCandidate, queryPath, queryLine }]
			}
			// An observation may repeat the location of a hidden row request.
			if (queryPath && sourceCandidate.checkObservation?.includes(queryPath)) {
				delete sourceCandidate.checkObservation
			}
			return [sourceCandidate]
		}),
	}
}

// the source reader writes each batch in path order. a stable sort by path alone keeps every file's own order
function orderByPath<PathKey extends string>(
	pathKey: PathKey,
): (first: Record<PathKey, string>, second: Record<PathKey, string>) => number {
	return (first, second) => (first[pathKey] < second[pathKey] ? -1 : Number(first[pathKey] > second[pathKey]))
}
