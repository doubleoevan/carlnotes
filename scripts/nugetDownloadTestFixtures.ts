// a nuget.org for the tests of the NuGet table script: it returns parts of zip archives that the tests write
import { spyOn } from "bun:test"
import { deflateRawSync } from "node:zlib"

/** A file of a package. The path stands in the archive as it is written here. */
export type ArchiveEntry = { writtenPath: string; fileContent: Buffer; isCompressed?: boolean }

/** Answers every request of a test. The second argument is the part of the file that the request asks for. */
export function stubFetch(toResponse: (requestUrl: string, requestedRange: string) => Response): void {
	const answerRequest = async (requestUrl: string | URL | Request, requestInit?: RequestInit): Promise<Response> =>
		toResponse(String(requestUrl), new Headers(requestInit?.headers).get("range") ?? "")
	spyOn(globalThis, "fetch").mockImplementation(Object.assign(answerRequest, { preconnect: () => {} }))
}

/** Returns the requested part of an archive, as nuget.org does. */
export function toPartResponse(archiveBytes: Buffer, requestedRange: string): Response {
	// a range with no start counts from the end, and one can reach past it
	const [, firstByte, lastByte] = requestedRange.match(/^bytes=(\d*)-(\d+)$/) ?? []
	const rangeStart = firstByte ? Number(firstByte) : Math.max(0, archiveBytes.length - Number(lastByte))
	const rangeEnd = firstByte ? Math.min(archiveBytes.length, Number(lastByte) + 1) : archiveBytes.length
	return new Response(new Uint8Array(archiveBytes.subarray(rangeStart, rangeEnd)), {
		status: 206,
		headers: { "content-range": `bytes ${rangeStart}-${rangeEnd - 1}/${archiveBytes.length}` },
	})
}

/** Writes a zip archive: each file behind its header, the list of files and the end of the list. */
export function toArchive({
	archiveEntries,
	archiveComment = "",
}: {
	archiveEntries: ArchiveEntry[]
	archiveComment?: string
}): Buffer {
	const fileParts: Buffer[] = []
	const listParts: Buffer[] = []
	let archiveLength = 0
	for (const { writtenPath, fileContent, isCompressed = false } of archiveEntries) {
		// the header repeats what the list says, and its extra field is longer than the one in the list
		const storedContent = isCompressed ? deflateRawSync(fileContent) : fileContent
		const pathBytes = Buffer.from(writtenPath)
		const fileHeader = Buffer.alloc(30)
		fileHeader.writeUInt32LE(0x04034b50, 0)
		fileHeader.writeUInt16LE(pathBytes.length, 26)
		fileHeader.writeUInt16LE(20, 28)

		// the list names the file, its size and where it starts
		const listedFile = Buffer.alloc(46)
		listedFile.writeUInt32LE(0x02014b50, 0)
		listedFile.writeUInt16LE(isCompressed ? 8 : 0, 10)
		listedFile.writeUInt32LE(storedContent.length, 20)
		listedFile.writeUInt16LE(pathBytes.length, 28)
		listedFile.writeUInt16LE(4, 30)
		listedFile.writeUInt32LE(archiveLength, 42)

		// add both parts and move on to the next file
		const filePart = Buffer.concat([fileHeader, pathBytes, Buffer.alloc(20), storedContent])
		fileParts.push(filePart)
		listParts.push(Buffer.concat([listedFile, pathBytes, Buffer.alloc(4)]))
		archiveLength += filePart.length
	}

	// the end says how long the list is and where it starts
	const fileList = Buffer.concat(listParts)
	const listEnd = Buffer.alloc(22)
	listEnd.writeUInt32LE(0x06054b50, 0)
	listEnd.writeUInt32LE(fileList.length, 12)
	listEnd.writeUInt32LE(archiveLength, 16)
	listEnd.writeUInt16LE(archiveComment.length, 20)
	return Buffer.concat([...fileParts, fileList, listEnd, Buffer.from(archiveComment)])
}
