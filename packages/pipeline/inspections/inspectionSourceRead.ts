// what one snapshot read found. the read has the repository map, the static check candidates and the package call sites
import type { SourceReaderResult } from "@carlnotes/contracts/sourceReader"
import {
	type InspectionRepositoryMap,
	limitInspectionMap,
	toInspectionMap,
	toLineVisibility,
} from "./inspectionRepositoryMap"

export type InspectionSourceRead = Pick<
	SourceReaderResult,
	"candidates" | "packageCallSites" | "incompletePackages" | "packageManifests" | "peakResidentBytes"
> & {
	map: InspectionRepositoryMap
	// the selected files with no entry in the map
	unreadPaths: string[]
}

/**
 * Joins the results of a read's batches into one read with the paths that no batch could read.
 */
export function joinSourceReads(
	readerResults: readonly SourceReaderResult[],
	unreadPaths: Iterable<string>,
): InspectionSourceRead {
	// a batch resolves imports against every selected path. an edge to an unread file is dropped here
	return {
		map: toInspectionMap(readerResults.flatMap((readerResult) => readerResult.files)),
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
 * Returns the read limited to the map entries of the visible files and the candidates on the files' visible lines.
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
	return {
		...sourceRead,
		map: limitInspectionMap(sourceRead.map, visibleFiles),
		candidates: sourceRead.candidates.filter(({ path, line }) => lineVisibilityByPath.get(path)?.(line)),
	}
}

// the source reader writes each batch in path order. a stable sort by path alone keeps every file's own order
function orderByPath<PathKey extends string>(
	pathKey: PathKey,
): (first: Record<PathKey, string>, second: Record<PathKey, string>) => number {
	return (first, second) => (first[pathKey] < second[pathKey] ? -1 : Number(first[pathKey] > second[pathKey]))
}
