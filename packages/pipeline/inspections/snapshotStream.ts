// the snapshot stream. one process writes a snapshot's files one after another to the pipe of another process.
// each file is a path length, the path, a content length and the content. each length is four big-endian bytes

import { createMemoryCollection } from "@carlnotes/server/memoryCollection"

/**
 * Describes one file of a snapshot as its repository path and its text.
 */
export type SnapshotFile = [filePath: string, fileText: string]

/**
 * Describes the files of a snapshot one at a time from a stream or from memory.
 */
export type SnapshotFileSource = AsyncIterable<SnapshotFile> | Iterable<SnapshotFile>

// the bytes of files that one chunk of the stream gathers and the bytes of each length field
const STREAM_CHUNK_BYTES = 256 * 1024
const LENGTH_BYTES = 4

// no path or file of a selection is near these limits. a longer path or file means that the stream is not a snapshot
const MAXIMUM_PATH_BYTES = 64 * 1024
const MAXIMUM_CONTENT_BYTES = 64 * 1024 * 1024

/**
 * Returns one file's frame in the stream.
 */
export function toSnapshotFrame(filePath: string, fileText: string): Uint8Array {
	const pathBytes = Buffer.byteLength(filePath)
	const contentBytes = Buffer.byteLength(fileText)
	const snapshotFrame = Buffer.allocUnsafe(pathBytes + contentBytes + 2 * LENGTH_BYTES)

	// the path, then the content
	snapshotFrame.writeUInt32BE(pathBytes, 0)
	snapshotFrame.write(filePath, LENGTH_BYTES)
	snapshotFrame.writeUInt32BE(contentBytes, pathBytes + LENGTH_BYTES)
	snapshotFrame.write(fileText, pathBytes + 2 * LENGTH_BYTES)
	return snapshotFrame
}

/**
 * Returns the files as a stream after an optional header. The stream encodes files on request and holds no second copy.
 */
export function toSnapshotStream(
	snapshotFiles: Iterable<SnapshotFile>,
	streamHeader?: Uint8Array,
): ReadableStream<Uint8Array> {
	const unsentFiles = snapshotFiles[Symbol.iterator]()
	const collectMemory = createMemoryCollection()
	return new ReadableStream({
		start(streamController): void {
			if (streamHeader) {
				streamController.enqueue(streamHeader)
			}
		},
		pull(streamController): void {
			// gather whole files until the chunk is full
			const snapshotFrames: Uint8Array[] = []
			let chunkBytes = 0
			while (chunkBytes < STREAM_CHUNK_BYTES) {
				const { done: isLastFileSent, value: snapshotFile } = unsentFiles.next()
				if (isLastFileSent) {
					break
				}

				// a frame holds one whole file
				const snapshotFrame = toSnapshotFrame(...snapshotFile)
				snapshotFrames.push(snapshotFrame)
				chunkBytes += snapshotFrame.byteLength
			}

			// the stream ends once no file is left
			if (snapshotFrames.length) {
				streamController.enqueue(Buffer.concat(snapshotFrames))

				// let go of the chunks already written. the collector counts these chunks too late on its own
				collectMemory()
			} else {
				streamController.close()
			}
		},
	})
}

/**
 * Reads a stream's files one at a time. Returns every whole file before throwing an error for a cut or invalid stream.
 */
export async function* readSnapshotStream(snapshotStream: AsyncIterable<Uint8Array>): AsyncGenerator<SnapshotFile> {
	// buffer the chunks until they can complete a frame
	let bufferedChunks: Uint8Array[] = []
	let bufferedByteCount = 0
	let neededBytes = LENGTH_BYTES
	for await (const streamChunk of snapshotStream) {
		bufferedChunks.push(streamChunk)
		bufferedByteCount += streamChunk.byteLength

		// wait for the rest of the frame
		if (bufferedByteCount < neededBytes) {
			continue
		}

		// return every whole frame and buffer the start of the next frame
		let unreadBytes = Buffer.concat(bufferedChunks)
		neededBytes = toFrameBytes(unreadBytes)
		while (neededBytes <= unreadBytes.byteLength) {
			yield toSnapshotFile(unreadBytes.subarray(0, neededBytes))
			unreadBytes = unreadBytes.subarray(neededBytes)
			neededBytes = toFrameBytes(unreadBytes)
		}

		// buffer only the unread bytes. the files that were returned leave the buffer
		bufferedChunks = [unreadBytes]
		bufferedByteCount = unreadBytes.byteLength
	}

	// a stream ends between two files
	if (bufferedByteCount) {
		throw new Error("the snapshot stream ended inside a file")
	}
}

// how many bytes the first frame has or how many bytes must arrive before that count is known
function toFrameBytes(unreadBytes: Buffer): number {
	if (unreadBytes.byteLength < LENGTH_BYTES) {
		return LENGTH_BYTES
	}

	// the content's length follows the path
	const headBytes = checkLength(unreadBytes.readUInt32BE(0), MAXIMUM_PATH_BYTES) + 2 * LENGTH_BYTES
	if (unreadBytes.byteLength < headBytes) {
		return headBytes
	}
	return headBytes + checkLength(unreadBytes.readUInt32BE(headBytes - LENGTH_BYTES), MAXIMUM_CONTENT_BYTES)
}

// a false length must not make this process wait for or hold bytes that no file has
function checkLength(byteLength: number, maximumBytes: number): number {
	if (byteLength > maximumBytes) {
		throw new Error("the snapshot stream holds an invalid frame")
	}
	return byteLength
}

// the path and the text of one whole frame
function toSnapshotFile(snapshotFrame: Buffer): SnapshotFile {
	const pathEnd = LENGTH_BYTES + snapshotFrame.readUInt32BE(0)
	return [snapshotFrame.toString("utf8", LENGTH_BYTES, pathEnd), snapshotFrame.toString("utf8", pathEnd + LENGTH_BYTES)]
}
