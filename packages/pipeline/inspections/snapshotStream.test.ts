import { expect, test } from "bun:test"
import { readSnapshotStream, type SnapshotFile, toSnapshotFrame, toSnapshotStream } from "./snapshotStream"

// an empty file, a name and a text that are longer in bytes than in characters, and a plain file
const SNAPSHOT_FILES: SnapshotFile[] = [
	["src/empty.ts", ""],
	["src/überblick.ts", 'const arrow = "→ \u{1F600}"\n'],
	["src/orders.ts", "export function listOrders() {}\n"],
]

test("a reader returns the files that a writer streamed, no matter how the pipe cuts them", async () => {
	// one chunk, then one chunk for each byte
	const streamBytes = await new Response(toSnapshotStream(SNAPSHOT_FILES)).bytes()
	expect(await Array.fromAsync(readSnapshotStream(toChunks(streamBytes, streamBytes.byteLength)))).toEqual(
		SNAPSHOT_FILES,
	)
	expect(await Array.fromAsync(readSnapshotStream(toChunks(streamBytes, 1)))).toEqual(SNAPSHOT_FILES)
})

test("a stream with no file is empty, and a header comes before the first file", async () => {
	expect(await Array.fromAsync(readSnapshotStream(toSnapshotStream([])))).toEqual([])
	const streamText = await new Response(toSnapshotStream([["a.ts", "b"]], Buffer.from("header\n"))).text()
	expect(streamText).toBe("header\n\0\0\0\u0004a.ts\0\0\0\u0001b")
})

test("a stream that ends inside a file returns the files before it, then throws", async () => {
	// cut the second file short
	const [firstFile = ["", ""], secondFile = ["", ""]] = SNAPSHOT_FILES
	const cutStream = Buffer.concat([toSnapshotFrame(...firstFile), toSnapshotFrame(...secondFile).subarray(0, -1)])
	const filesRead: SnapshotFile[] = []
	const readFiles = async (): Promise<void> => {
		for await (const snapshotFile of readSnapshotStream(toChunks(cutStream, 7))) {
			filesRead.push(snapshotFile)
		}
	}

	// the error comes after the whole file
	await expect(readFiles()).rejects.toThrow("ended inside a file")
	expect(filesRead).toEqual([firstFile])
})

test("a false length throws before its bytes arrive", async () => {
	// a path of 4 GB, then a content of 4 GB
	const longPath = Buffer.from([255, 255, 255, 255])
	const longContent = Buffer.from([0, 0, 0, 1, 97, 255, 255, 255, 255])
	for (const falseStream of [longPath, longContent]) {
		await expect(Array.fromAsync(readSnapshotStream(toChunks(falseStream, 64)))).rejects.toThrow("invalid frame")
	}
})

// the bytes in chunks of the given size. a pipe delivers bytes in chunks the same way
async function* toChunks(streamBytes: Uint8Array, chunkBytes: number): AsyncGenerator<Uint8Array> {
	for (let chunkStart = 0; chunkStart < streamBytes.byteLength; chunkStart += chunkBytes) {
		yield streamBytes.subarray(chunkStart, chunkStart + chunkBytes)
	}
}
