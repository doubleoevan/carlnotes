// reading a repository archive, a gzipped tar from an untrusted repository, into the text of the files a snapshot
// keeps. it writes nothing to a disk and runs nothing: a link, a device, a folder, and a path that climbs out are
// skipped, and the read stops past its limits of entries and unpacked bytes
import { pipeline, type Readable } from "node:stream"
import { createGunzip } from "node:zlib"
import { extract } from "tar-stream"

// what a snapshot keeps of an archive: the paths to keep, and the limits the read stops past
export type ArchiveReadLimits = { maxEntryCount: number; maxUnpackedBytes: number }
export type ReadArchiveFilesOptions = ArchiveReadLimits & { filePaths: string[] }

// bound decompression independently of the selected source size
export const INSPECTION_ARCHIVE_LIMITS: ArchiveReadLimits = { maxEntryCount: 200_000, maxUnpackedBytes: 1024 ** 3 }

// signal a limit before consuming the next entry
export class ArchiveTooLargeError extends Error {
	constructor(message: string) {
		super(message)
		this.name = "ArchiveTooLargeError"
	}
}

/**
 * Returns the text of each listed file the archive holds, by its repository path. GitHub's tarball puts every path
 * under one top folder, which is dropped. Keeps complete entries after an interruption and throws if none survived.
 */
export async function readArchiveFiles(
	archive: Readable,
	{ filePaths, maxEntryCount, maxUnpackedBytes }: ReadArchiveFilesOptions,
	onFile?: (path: string, text: string) => void,
): Promise<Map<string, string>> {
	// gunzip the archive into the extractor, whose iteration rejects with any error of the pipeline
	const tarExtract = extract()
	pipeline(archive, createGunzip(), tarExtract, () => {})

	// the paths to keep, the kept files, and the entries and unpacked bytes read so far
	const keptPaths = new Set(filePaths)
	const decodedArchiveFiles = new Map<string, string>()
	let entryCount = 0
	let unpackedBytes = 0

	// read each entry's header, and stop past either limit before its content is read
	try {
		for await (const archiveEntry of tarExtract) {
			entryCount += 1
			unpackedBytes += archiveEntry.header.size ?? 0
			if (entryCount > maxEntryCount) {
				throw new ArchiveTooLargeError(`the archive holds more than ${maxEntryCount} entries`)
			}

			// an entry's size counts as read even if its content is skipped
			if (unpackedBytes > maxUnpackedBytes) {
				throw new ArchiveTooLargeError(`the archive unpacks to more than ${maxUnpackedBytes} bytes`)
			}

			// keep a regular file at a listed path, and drain every other entry unread
			const repositoryPath = toRepositoryPath(archiveEntry.header.name)
			if (archiveEntry.header.type !== "file" || repositoryPath === null || !keptPaths.has(repositoryPath)) {
				archiveEntry.resume()
				continue
			}

			// read a kept file's text
			const archiveEntryText = await readEntryText(archiveEntry)
			if (archiveEntryText !== undefined) {
				// Deliver each complete entry once, before the reader can reach a later limit.
				keptPaths.delete(repositoryPath)
				decodedArchiveFiles.set(repositoryPath, archiveEntryText)
				onFile?.(repositoryPath, archiveEntryText)
			}
		}
	} catch (error) {
		// return only entries whose entire body decoded before the stream stopped.
		if (!decodedArchiveFiles.size) {
			throw error
		}
	}
	return decodedArchiveFiles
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
