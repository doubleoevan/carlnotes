import { afterEach, expect, test } from "bun:test"
import { mkdtempSync, rmSync, watch } from "node:fs"
import { readFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { INSPECTION_SIZE_LIMIT_BYTES } from "@carlnotes/contracts/inspections"
import { readInspectionSource, readSourceBatch, toOutputBudget } from "./inspectionSourceReader"
import { toPeakResidentBytes } from "./readerTreeMemory"
import { ReaderLimitError } from "./sourceReader"
import {
	makeTemporaryFolder,
	readTestSource,
	restoreReaderTestSettings,
	useFixtureBinary,
} from "./sourceReadTestFixtures"

// restore the settings that a test changed
afterEach(restoreReaderTestSettings)

test("raw peak units agree to the byte", () => {
	// normalize both platform readings to 64 MiB
	expect(toPeakResidentBytes(67108864, "darwin")).toBe(67108864)
	expect(toPeakResidentBytes(65536, "linux")).toBe(67108864)
})

test("the reader child streams the snapshot to the binary and returns its read", async () => {
	// a manifest, an import and a file past one chunk of the stream
	const snapshotFiles = new Map([
		["package.json", '{"dependencies":{"hono":"^4.0.0"}}'],
		["a.ts", 'import {b} from "./b"\nimport { Hono } from "hono"\nnew Hono()\neval(b)'],
		["b.ts", `export const b=2\n${"// padding\n".repeat(60_000)}`],
	])

	// compare the child's read with a direct run of the source reader
	const readerMetrics: Record<string, number> = {}
	const sourceRead = await readInspectionSource({
		files: snapshotFiles,
		inspectionKind: "quality",
		metrics: readerMetrics,
	})
	const directRead = readTestSource(snapshotFiles, "quality")
	expect(sourceRead.localHints).toContainEqual([
		"security",
		{ checkName: "dynamicCode", line: 4, path: "a.ts", subject: "injection" },
	])
	expect({ ...sourceRead, localHints: directRead.localHints, peakResidentBytes: 0 }).toEqual({
		...directRead,
		localHints: directRead.localHints,
		peakResidentBytes: 0,
	})
	expect(sourceRead.packageCallSites).toMatchObject([{ packageName: "hono", filePath: "a.ts", line: 3 }])
	expect(readerMetrics).toMatchObject({ filesParsed: 3, filesReused: 0, filesFailedToParse: 0, importsResolved: 1 })

	// the process tree's peak is at least the source reader's own peak. the two are equal if a read ends before a sample
	// adds the child's memory to the reader's
	expect(sourceRead.peakResidentBytes).toBeGreaterThan(0)
	expect(readerMetrics.peakResidentBytes).toBeGreaterThanOrEqual(sourceRead.peakResidentBytes)
	expect(readerMetrics.peakResidentBytes).toBeLessThan(1024 ** 3)

	// verify a high previous peak cannot stop the second read
	readerMetrics.peakResidentBytes = 2 ** 32
	readerMetrics.snapshotMs = 5
	await readInspectionSource({ files: snapshotFiles, inspectionKind: "quality", metrics: readerMetrics })
	expect(readerMetrics.peakResidentBytes).toBeLessThan(2 ** 32)
	expect(readerMetrics.snapshotMs).toBe(5)
})

test("a read writes no repository file to disk", async () => {
	// watch the reader's temporary folder for the whole read
	const temporaryFolder = makeTemporaryFolder()
	const writtenFiles: (string | null)[] = []
	const folderWatcher = watch(temporaryFolder, { recursive: true }, (_event, fileName) => writtenFiles.push(fileName))
	Bun.env.TMPDIR = temporaryFolder
	expect(tmpdir()).toBe(temporaryFolder)

	// read a file larger than one chunk of the stream
	const snapshotFiles = new Map([["a.ts", `export const a=1\n${"// padding\n".repeat(60_000)}`]])
	await readInspectionSource({ files: snapshotFiles, inspectionKind: "performance", metrics: {} })
	await Bun.sleep(100)
	folderWatcher.close()
	expect(writtenFiles).toEqual([])
})

test("cancellation after a valid child reply discards the read counts", async () => {
	// deliver cancellation at the response boundary after the startup check
	const readAbortController = new AbortController()
	const cancellationSignal = readAbortController.signal
	const originalAbortCheck = cancellationSignal.throwIfAborted.bind(cancellationSignal)
	let hasCheckedStartup = false
	// intercept the completion check without racing a timer
	cancellationSignal.throwIfAborted = () => {
		if (hasCheckedStartup) {
			readAbortController.abort(Error("cancelled"))
		}
		hasCheckedStartup = true
		originalAbortCheck()
	}

	// preserve elapsed time without publishing the cancelled result
	const readerMetrics: Record<string, number> = {}
	const snapshotFiles = new Map([["a.ts", "export const a=1"]])
	await expect(
		readInspectionSource({
			files: snapshotFiles,
			inspectionKind: "performance",
			metrics: readerMetrics,
			signal: cancellationSignal,
		}),
	).rejects.toThrow("cancelled")
	expect(readerMetrics.filesParsed).toBeUndefined()
	expect(readerMetrics.parseWallMs).toBeGreaterThan(0)
})

test("a killed reader retains its grandchild allocation and elapsed time", async () => {
	// stop the reader by signal after its descendant holds 64 MiB
	const readerMetrics: Record<string, number> = {}
	await expect(
		readInspectionSource({
			files: new Map(),
			inspectionKind: "performance",
			metrics: readerMetrics,
			script: new URL("./readerMemoryFixture.ts", import.meta.url),
		}),
	).rejects.toThrow("Reader stopped")
	expect(readerMetrics.peakResidentBytes).toBeGreaterThan(64 * 1024 * 1024)
	expect(readerMetrics.peakResidentBytes).toBeLessThan(1024 ** 3)
	expect(readerMetrics.parseWallMs).toBeGreaterThan(0)
	expect(readerMetrics.filesParsed).toBeUndefined()
	expect(readerMetrics.filesCompleted).toBe(2)
})

test("cancellation during reader startup stops the child before its timeout", async () => {
	// cancel as soon as the reader registers its listener
	const readAbortController = new AbortController()
	const cancellationSignal = readAbortController.signal
	cancellationSignal.addEventListener = () => readAbortController.abort()

	// distinguish a prompt cancellation from a watchdog timeout
	const fixtureScriptUrl = new URL("./readerMemoryFixture.ts", import.meta.url)
	const snapshotFiles = new Map([["timeout", ""]])
	await expect(
		readInspectionSource({
			files: snapshotFiles,
			inspectionKind: "performance",
			metrics: {},
			signal: cancellationSignal,
			script: fixtureScriptUrl,
			timeLimitMs: 2500,
		}),
	).rejects.toThrow("Reader stopped")
})

test("a bad result keeps the time without inventing counts", async () => {
	useFixtureBinary()
	const readBadResult = (
		snapshotFiles: Map<string, string>,
		readerMetrics = {},
	): ReturnType<typeof readInspectionSource> =>
		readInspectionSource({ files: snapshotFiles, inspectionKind: "performance", metrics: readerMetrics })

	// no entry, an entry with no hash, a path listed twice and a path outside the snapshot
	for (const [badPath, fileText] of [
		["missing.ts", ""],
		["incomplete.ts", ""],
		["unread.ts", "unread.ts,unread.ts"],
		["unread.ts", "outside.ts"],
	] as const) {
		const readerMetrics: Record<string, number> = { filesParsed: 1, filesFailedToParse: 0 }
		await expect(readBadResult(new Map([[badPath, fileText]]), readerMetrics)).rejects.toThrow(
			"Invalid reader response",
		)
		expect(readerMetrics.parseWallMs).toBeGreaterThan(0)
		expect(readerMetrics.filesParsed).toBeUndefined()
		expect(readerMetrics.filesFailedToParse).toBeUndefined()
	}
})

test("a child past its time limit is stopped", async () => {
	const readerMetrics: Record<string, number> = { filesParsed: 1 }
	await expect(
		readInspectionSource({
			files: new Map([["timeout", ""]]),
			inspectionKind: "performance",
			metrics: readerMetrics,
			script: new URL("./readerMemoryFixture.ts", import.meta.url),
			timeLimitMs: 100,
		}),
	).rejects.toThrow("Reader timed out")
	expect(readerMetrics.parseWallMs).toBeGreaterThan(0)
	expect(readerMetrics.filesParsed).toBeUndefined()
})

test("an allocation in a descendant trips the tree limit", async () => {
	const readerMetrics: Record<string, number> = {}
	await expect(
		readInspectionSource({
			files: new Map(),
			inspectionKind: "performance",
			metrics: readerMetrics,
			script: new URL("./readerMemoryFixture.ts", import.meta.url),
			memoryLimitBytes: 64 * 1024 * 1024,
		}),
	).rejects.toMatchObject({ reason: "memory" })
	expect(readerMetrics.peakResidentBytes).toBeGreaterThanOrEqual(64 * 1024 * 1024)
})

test("a file the binary cannot read is counted apart from an empty one", async () => {
	useFixtureBinary()
	const snapshotFiles = new Map([
		["empty.ts", ""],
		["unread.ts", "unread.ts"],
	])

	// name the unread file to the caller and keep the path out of the metrics
	const readerMetrics: Record<string, number> = {}
	const failedPaths: string[] = []
	const sourceRead = await readInspectionSource({
		files: snapshotFiles,
		inspectionKind: "performance",
		metrics: readerMetrics,
		onFailed: (paths) => failedPaths.push(...paths),
	})
	expect(sourceRead.map.files.map((mapFile) => mapFile.path)).toEqual(["empty.ts"])
	expect(sourceRead.unreadPaths).toEqual(["unread.ts"])
	expect(failedPaths).toEqual(["unread.ts"])
	expect(readerMetrics).toMatchObject({ filesParsed: 1, filesReused: 0, filesFailedToParse: 1 })
	expect(JSON.stringify(readerMetrics)).not.toContain("unread.ts")
})

test("a reader that exits early leaves no running helper", async () => {
	// keep the helper identity private to this test
	const fixtureDirectory = mkdtempSync(join(tmpdir(), "reader-exit-"))
	const helperPidPath = join(fixtureDirectory, "helper")
	try {
		const snapshotFiles = new Map([
			["orphan", ""],
			[helperPidPath, ""],
		])
		const fixtureScriptUrl = new URL("./readerMemoryFixture.ts", import.meta.url)
		await expect(
			readInspectionSource({
				files: snapshotFiles,
				inspectionKind: "performance",
				script: fixtureScriptUrl,
				metrics: {},
			}),
		).rejects.toThrow("Reader stopped")

		// allow the operating system to reap a stopped child
		const helperProcessId = Number(await Bun.file(helperPidPath).text())
		expect(helperProcessId).toBeGreaterThan(1)
		for (let pollAttempt = 0; pollAttempt < 40; pollAttempt++) {
			const helperProcessState = await helperState(helperProcessId)
			// accept a reaped helper or a zombie awaiting collection
			if (!helperProcessState || helperProcessState.startsWith("Z")) {
				return
			}
			await Bun.sleep(25)
		}
		// fail if the helper survived the reader
		throw Error("Reader helper still running")
	} finally {
		rmSync(fixtureDirectory, { recursive: true, force: true })
	}
})

async function helperState(helperProcessId: number): Promise<string> {
	// use procfs on Linux where the worker image may omit ps
	if (process.platform !== "linux") {
		return Bun.spawnSync(["ps", "-o", "stat=", "-p", String(helperProcessId)])
			.stdout.toString()
			.trim()
	}

	// treat only a missing process as reaped
	try {
		const processStatus = await readFile(`/proc/${helperProcessId}/status`, "utf8")
		return /^State:\s+(\w)/m.exec(processStatus)?.[1] ?? "unknown"
	} catch (statusReadError) {
		// surface permission and I/O failures to the test
		if (statusReadError instanceof Error && "code" in statusReadError && statusReadError.code === "ENOENT") {
			return ""
		}
		throw statusReadError
	}
}

test("a selection may return four times its text and never more than the size limit", () => {
	// repeat one file's text, so that the selection takes no more memory than the file
	const fileText = "a".repeat(1_000_000)
	const toSelection = (fileCount: number): Map<string, string> =>
		new Map(Array.from({ length: fileCount }, (_, i) => [`src/file-${i}.ts`, fileText]))

	// a small selection has the minimum, and a selection over a quarter of the size limit has the size limit
	expect(toOutputBudget(toSelection(1)).remainingBytes).toBe(16 * 1024 * 1024)
	expect(toOutputBudget(toSelection(20)).remainingBytes).toBe(80_000_000)
	expect(toOutputBudget(toSelection(87)).remainingBytes).toBe(INSPECTION_SIZE_LIMIT_BYTES)
	expect(toOutputBudget(toSelection(345)).remainingBytes).toBe(INSPECTION_SIZE_LIMIT_BYTES)
})

test("a read returns no more result text than its output budget holds", async () => {
	const files = new Map([["a.ts", "export const a = 1"]])
	const readOptions = { files, inspectionKind: "performance" as const, metrics: {} }

	// a budget smaller than the result fails the read. the failed read spends none of the budget
	const smallBudget = { remainingBytes: 10 }
	await expect(readSourceBatch({ ...readOptions, outputBudget: smallBudget })).rejects.toEqual(
		new ReaderLimitError("output"),
	)
	expect(smallBudget.remainingBytes).toBe(10)

	// a budget that holds the result is spent by the result's length
	const largeBudget = { remainingBytes: 1_000_000 }
	await readSourceBatch({ ...readOptions, outputBudget: largeBudget })
	expect(largeBudget.remainingBytes).toBeLessThan(1_000_000)
})
