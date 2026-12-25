// archive reader tests over crafted tars: a link, a device, and a path that climbs out are skipped, the read stops past
// its limits, and nothing is written to a disk
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import fs from "node:fs"
import { Readable } from "node:stream"
import { createGzip } from "node:zlib"
import { INSPECTABLE_FILE_SIZE_LIMIT_BYTES } from "@carlnotes/contracts/inspections"
import { runChildProcessRequest } from "@carlnotes/server/childProcessRequest"
import { type Headers, pack } from "tar-stream"
import {
	ArchiveTooLargeError,
	INSPECTION_ARCHIVE_LIMITS,
	type ReadArchiveFilesOptions,
	readArchiveFiles,
} from "./inspectionArchive"
import { readSnapshotStream, type SnapshotFile } from "./snapshotStream"

// GitHub's tarball puts every path under one top folder
const TOP_FOLDER = "carlnotes-fixtures-orders-api-0a1b2c3"

// put back every spy
afterEach(() => {
	mock.restore()
})

test("the archive preserves a literal replacement character and omits invalid UTF-8", async () => {
	// pack each entry from the original bytes
	const validSourceText = 'const symbol = "\uFFFD"'
	const sourceArchive = toGzippedTar([
		{ header: { name: `${TOP_FOLDER}/valid.ts` }, content: Buffer.from(validSourceText) },
		{ header: { name: `${TOP_FOLDER}/invalid.ts` }, content: Buffer.from([0xff]) },
	])
	const decodedArchiveFiles = await readFiles(sourceArchive, { filePaths: ["valid.ts", "invalid.ts"] })
	expect(decodedArchiveFiles).toEqual([["valid.ts", validSourceText]])
})

test("keeps the listed regular files, and skips a link, a device, a folder, and a path that climbs out", async () => {
	// a listed file, a link and a hard link to it, a device, a folder, and a listed path that climbs out of the top
	// folder, beside a file that is not listed
	const archive = toGzippedTar([
		{ header: { name: `${TOP_FOLDER}/src/orders.ts` }, content: "export function listOrders() {}\n" },
		{ header: { name: `${TOP_FOLDER}/src/link.ts`, type: "symlink", linkname: "/etc/passwd" } },
		{ header: { name: `${TOP_FOLDER}/src/hard.ts`, type: "link", linkname: `${TOP_FOLDER}/src/orders.ts` } },
		{ header: { name: `${TOP_FOLDER}/src/device.ts`, type: "character-device" } },
		{ header: { name: `${TOP_FOLDER}/src/folder.ts/`, type: "directory" } },
		{ header: { name: `${TOP_FOLDER}/../../escape.ts` }, content: "export const escaped = true\n" },
		{ header: { name: `${TOP_FOLDER}/src/unlisted.ts` }, content: "export const unlisted = true\n" },
	])

	// list each crafted path, so that only the entry's type or path keeps it out
	const files = await readFiles(archive, {
		filePaths: ["src/orders.ts", "src/link.ts", "src/hard.ts", "src/device.ts", "src/folder.ts", "../escape.ts"],
	})
	expect(files).toEqual([["src/orders.ts", "export function listOrders() {}\n"]])
})

test("stops one entry past the entry limit, which is 200,000", async () => {
	// one empty file past a limit of 10 entries, because an archive of 200,001 entries takes a minute to build
	const entries = Array.from({ length: 11 }, (_, i) => ({
		header: { name: `${TOP_FOLDER}/empty/${i}.ts` },
		content: "",
	}))
	const readError = await readFiles(toGzippedTar(entries), { maxEntryCount: 10 }).catch((error) => error)
	expect(readError).toBeInstanceOf(ArchiveTooLargeError)
	expect((readError as Error).message).toContain("10 entries")

	// the production limit
	expect(INSPECTION_ARCHIVE_LIMITS.maxEntryCount).toBe(200_000)
})

test("stops past the unpacked bytes limit, counting a skipped entry's size", async () => {
	// two unlisted files of 600 bytes each, past a limit of 1,000 bytes
	const archive = toGzippedTar([
		{ header: { name: `${TOP_FOLDER}/a.txt` }, content: "a".repeat(600) },
		{ header: { name: `${TOP_FOLDER}/b.txt` }, content: "b".repeat(600) },
	])
	const readError = await readFiles(archive, { maxUnpackedBytes: 1000 }).catch((error) => error)
	expect(readError).toBeInstanceOf(ArchiveTooLargeError)
})

test("writes no file to a disk", async () => {
	// every way a read could write a file fails the test
	const writeSpies = [
		spyOn(Bun, "write"),
		spyOn(fs, "writeFileSync"),
		spyOn(fs, "createWriteStream"),
		spyOn(fs, "mkdirSync"),
		spyOn(fs.promises, "writeFile"),
		spyOn(fs.promises, "mkdir"),
	]

	// read a file and a folder
	const archive = toGzippedTar([
		{ header: { name: `${TOP_FOLDER}/src/`, type: "directory" } },
		{ header: { name: `${TOP_FOLDER}/src/orders.ts` }, content: "export function listOrders() {}\n" },
	])
	const files = await readFiles(archive, { filePaths: ["src/orders.ts"] })
	expect(files).toHaveLength(1)
	for (const writeSpy of writeSpies) {
		expect(writeSpy).not.toHaveBeenCalled()
	}
})

test("skips a listed file over the size limit and reads the one after it", async () => {
	// a file can grow between the tree that measured it and the archive, such as by a checkout filter
	const archive = toGzippedTar([
		{ header: { name: `${TOP_FOLDER}/large.ts` }, content: "a".repeat(INSPECTABLE_FILE_SIZE_LIMIT_BYTES + 1) },
		{ header: { name: `${TOP_FOLDER}/small.ts` }, content: "ok" },
	])
	expect(await readFiles(archive, { filePaths: ["large.ts", "small.ts"] })).toEqual([["small.ts", "ok"]])
})

test("the child's memory does not grow with the selection", async () => {
	// 400 MB of files in a child that stops at 192 MB
	const fileText = "a".repeat(INSPECTABLE_FILE_SIZE_LIMIT_BYTES)
	const filePaths = Array.from({ length: 2000 }, (_, i) => `src/${i}.ts`)
	const archive = toGzippedTar(
		filePaths.map((filePath) => ({ header: { name: `${TOP_FOLDER}/${filePath}` }, content: fileText })),
	)

	// count the files as they arrive
	let filesRead: Promise<number> | undefined
	const archiveReply = await runChildProcessRequest({
		scriptPath: Bun.fileURLToPath(new URL("./inspectionSnapshotChild.ts", import.meta.url)),
		request: { ...INSPECTION_ARCHIVE_LIMITS, filePaths, memoryLimitBytes: 192 * 1024 * 1024 },
		stdin: Readable.toWeb(archive) as unknown as ReadableStream<Uint8Array>,
		env: {},
		timeLimitMs: 60_000,
		readOutput: (childOutput) => {
			filesRead = countFiles(childOutput)
		},
		toResult: (childReply: { status: string }) => childReply.status,
		toTimeLimitError: () => new Error("the child ran out of time"),
		toExitError: () => new Error("the child stopped"),
	})
	expect(archiveReply).toBe("read")
	expect(await filesRead).toBe(filePaths.length)
}, 60_000)

// the number of files in a snapshot stream
async function countFiles(childOutput: ReadableStream<Uint8Array>): Promise<number> {
	let fileCount = 0
	for await (const _snapshotFile of readSnapshotStream(childOutput)) {
		fileCount += 1
	}
	return fileCount
}

// the files of one archive, read under the production limits unless the test changes a limit
function readFiles(archiveStream: Readable, readOptions: Partial<ReadArchiveFilesOptions>): Promise<SnapshotFile[]> {
	return Array.fromAsync(
		readArchiveFiles(archiveStream, { ...INSPECTION_ARCHIVE_LIMITS, filePaths: [], ...readOptions }),
	)
}

// a gzipped tar of the entries, packed as it is read
function toGzippedTar(archiveEntries: { header: Headers; content?: string | Buffer }[]): Readable {
	const tarPack = pack()
	void (async () => {
		// add the entries a batch at a time, so the reader drains the packed bytes as they are made
		for (const [i, { header: archiveEntryHeader, content: archiveEntryContent }] of archiveEntries.entries()) {
			tarPack.entry({ size: archiveEntryContent?.length ?? 0, ...archiveEntryHeader }, archiveEntryContent)
			if (i % 1000 === 999) {
				await new Promise((resolve) => setImmediate(resolve))
			}
		}
		tarPack.finalize()
	})()

	// gzip the tar as GitHub's tarball is
	return tarPack.pipe(createGzip())
}

test("an unrelated asset past the byte limit preserves only the fully decoded earlier file", async () => {
	// stop before reading the large body, even though a second selected file follows it.
	const archive = toGzippedTar([
		{ header: { name: `${TOP_FOLDER}/first.ts` }, content: "ok" },
		{ header: { name: `${TOP_FOLDER}/asset` }, content: "a".repeat(1024) },
		{ header: { name: `${TOP_FOLDER}/last.ts` }, content: "unread" },
	])
	const files = await readFiles(archive, { maxUnpackedBytes: 1000, filePaths: ["first.ts", "last.ts"] })
	expect(files).toEqual([["first.ts", "ok"]])
})
