// reading a repository archive, a gzipped tar from an untrusted repository, into the text of the files a snapshot
// keeps. it writes nothing to a disk and runs nothing: a link, a device, a folder, and a path that climbs out are
// skipped, and the read stops past its limits of entries and unpacked bytes
import { pipeline, type Readable } from "node:stream"
import { createGunzip } from "node:zlib"
import { INSPECTABLE_FILE_SIZE_LIMIT_BYTES } from "@carlnotes/contracts/inspections"
import { extract } from "tar-stream"
import type { SnapshotFile } from "./snapshotStream"

// the paths that a snapshot keeps of an archive, the largest kept file and the limits that stop the read
export type ArchiveReadLimits = { maxEntryCount: number; maxUnpackedBytes: number; maxFileBytes: number }
export type ReadArchiveFilesOptions = ArchiveReadLimits & { filePaths: string[] }

// bound decompression independently of the selected source size
export const INSPECTION_ARCHIVE_LIMITS: ArchiveReadLimits = {
	maxEntryCount: 200_000,
	maxUnpackedBytes: 1024 ** 3,
	maxFileBytes: INSPECTABLE_FILE_SIZE_LIMIT_BYTES,
}

// signal a limit before consuming the next entry
export class ArchiveTooLargeError extends Error {
	constructor(message: string) {
		super(message)
		this.name = "ArchiveTooLargeError"
	}
}

/**
 * Reads the listed files of the archive one at a time and keeps no file. An interrupted archive ends the read early.
 */
export async function* readArchiveFiles(
	archive: Readable,
	{ filePaths, maxEntryCount, maxUnpackedBytes, maxFileBytes }: ReadArchiveFilesOptions,
): AsyncGenerator<SnapshotFile> {
	// gunzip the archive into the extractor, whose iteration rejects with any error of the pipeline
	const tarExtract = extract()
	pipeline(archive, createGunzip(), tarExtract, () => {})

	// the paths to keep and the counts of files, entries and unpacked bytes read so far
	const keptPaths = new Set(filePaths)
	let fileCount = 0
	let entryCount = 0
	let unpackedBytes = 0

	// read each entry's header, and stop past either limit before its content is read
	try {
		for await (const archiveEntry of tarExtract) {
			const { name: archivePath, type: entryType, size: entryBytes = 0 } = archiveEntry.header
			entryCount += 1
			unpackedBytes += entryBytes
			if (entryCount > maxEntryCount) {
				throw new ArchiveTooLargeError(`the archive holds more than ${maxEntryCount} entries`)
			}

			// an entry's size counts as read even if its content is skipped
			if (unpackedBytes > maxUnpackedBytes) {
				throw new ArchiveTooLargeError(`the archive unpacks to more than ${maxUnpackedBytes} bytes`)
			}

			// keep a regular file at a listed path, and drain every other entry unread
			const repositoryPath = toRepositoryPath(archivePath)
			const isKeptFile = entryType === "file" && entryBytes <= maxFileBytes
			if (!isKeptFile || repositoryPath === null || !keptPaths.has(repositoryPath)) {
				archiveEntry.resume()
				continue
			}

			// read a kept file's text
			const archiveEntryText = await readEntryText(archiveEntry)
			if (archiveEntryText !== undefined) {
				// return each complete file once before the read can reach a later limit
				keptPaths.delete(repositoryPath)
				fileCount += 1
				yield [repositoryPath, archiveEntryText]
			}
		}
	} catch (error) {
		// the files before an interruption are whole and still count. throw the error only if no file was read
		if (!fileCount) {
			throw error
		}
	}
}

// the path below the archive's top folder, or null for a path that climbs out, starts at the root, or has no file
function toRepositoryPath(archivePath: string): string | null {
	// drop the top folder, and refuse an empty, ".", or ".." segment, a backslash, and a path from the root
	const [, ...pathSegments] = archivePath.split("/")
	const isUnsafe =
		archivePath.startsWith("/") ||
		archivePath.includes("\\") ||
		pathSegments.length === 0 ||
		pathSegments.some((pathSegment) => pathSegment === "" || pathSegment === "." || pathSegment === "..")
	return isUnsafe ? null : pathSegments.join("/")
}

// an entry's content as UTF-8 text
async function readEntryText(archiveEntry: Readable): Promise<string | undefined> {
	const entryChunks: Uint8Array[] = []
	for await (const entryChunk of archiveEntry) {
		entryChunks.push(entryChunk)
	}
	return decodeInspectionSource(Buffer.concat(entryChunks))
}

// reject malformed bytes while preserving a literal Unicode replacement character
export function decodeInspectionSource(sourceBytes: Uint8Array): string | undefined {
	try {
		return new TextDecoder("utf-8", { fatal: true }).decode(sourceBytes)
	} catch {
		return undefined
	}
}
