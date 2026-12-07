// reading a repository archive, a gzipped tar from an untrusted repository, into the text of the files a snapshot
// keeps. it writes nothing to a disk and runs nothing: a link, a device, a folder, and a path that climbs out are
// skipped, and the read stops past its limits of entries and unpacked bytes
import type { Readable } from "node:stream"
import { pipeline } from "node:stream"
import { createGunzip } from "node:zlib"
import { extract } from "tar-stream"

// what a snapshot keeps of an archive: the paths to keep, and the limits the read stops past
export type ArchiveReadLimits = { maxEntryCount: number; maxUnpackedBytes: number }
export type ReadArchiveFilesOptions = ArchiveReadLimits & { filePaths: string[] }

// the limits a repository archive's read stops past: 1 GB of unpacked bytes, which the inspection size limit on the
// tree makes a safety stop, and 200,000 entries
export const INSPECTION_ARCHIVE_LIMITS: ArchiveReadLimits = { maxEntryCount: 200_000, maxUnpackedBytes: 1024 ** 3 }

// an archive past its limits, which fails the Inspection with the reason archiveTooLarge
export class ArchiveTooLargeError extends Error {
	constructor(message: string) {
		super(message)
		this.name = "ArchiveTooLargeError"
	}
}

/**
 * Returns the text of each listed file the archive holds, by its repository path. GitHub's tarball puts every path
 * under one top folder, which is dropped. Rejects with ArchiveTooLargeError past either limit.
 */
export async function readArchiveFiles(
	archive: Readable,
	{ filePaths, maxEntryCount, maxUnpackedBytes }: ReadArchiveFilesOptions,
): Promise<Map<string, string>> {
	// gunzip the archive into the extractor, whose iteration rejects with any error of the pipeline
	const tarExtract = extract()
	pipeline(archive, createGunzip(), tarExtract, () => {})

	// the paths to keep, the kept files, and the entries and unpacked bytes read so far
	const keptPaths = new Set(filePaths)
	const files = new Map<string, string>()
	let entryCount = 0
	let unpackedBytes = 0

	// read each entry's header, and stop past either limit before its content is read
	for await (const entry of tarExtract) {
		entryCount += 1
		unpackedBytes += entry.header.size ?? 0
		if (entryCount > maxEntryCount) {
			throw new ArchiveTooLargeError(`the archive holds more than ${maxEntryCount} entries`)
		}

		// an entry's size counts as read even if its content is skipped
		if (unpackedBytes > maxUnpackedBytes) {
			throw new ArchiveTooLargeError(`the archive unpacks to more than ${maxUnpackedBytes} bytes`)
		}

		// keep a regular file at a listed path, and drain every other entry unread
		const path = toRepositoryPath(entry.header.name)
		if (entry.header.type !== "file" || path === null || !keptPaths.has(path)) {
			entry.resume()
			continue
		}

		// read a kept file's text
		files.set(path, await readEntryText(entry))
	}
	return files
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
async function readEntryText(entry: Readable): Promise<string> {
	const chunks: Uint8Array[] = []
	for await (const chunk of entry) {
		chunks.push(chunk)
	}
	return new TextDecoder().decode(Buffer.concat(chunks))
}
