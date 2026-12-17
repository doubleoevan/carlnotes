import { expect, test } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import { readFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { buildInspectionMap } from "./inspectionRepositoryMap"
import { readAvailableSource, readInspectionSource, toPeakResidentBytes } from "./inspectionSourceReader"

test("raw peak units agree to the byte", () => {
	// normalize both platform readings to 64 MiB
	expect(toPeakResidentBytes(67108864, "darwin")).toBe(67108864)
	expect(toPeakResidentBytes(65536, "linux")).toBe(67108864)
})

test("the primary child and incremental reuse preserve the map", async () => {
	// count edges across the complete index
	const snapshotFiles = new Map([
		["a.ts", 'import {b} from "./b"'],
		["b.ts", "export const b=2"],
	])

	// compare the child result with a direct map of the same files
	const readerMetrics: Record<string, number> = {}
	const previousRepositoryMap = await readInspectionSource({ files: snapshotFiles, metrics: readerMetrics })
	expect(previousRepositoryMap).toEqual(buildInspectionMap(snapshotFiles))
	expect(readerMetrics.filesParsed).toBe(2)
	expect(readerMetrics.peakResidentBytes).toBeGreaterThan(0)
	expect(readerMetrics.peakResidentBytes).toBeLessThan(1024 ** 3)

	// verify a high previous peak cannot stop the second read
	readerMetrics.peakResidentBytes = 2 ** 32
	readerMetrics.snapshotMs = 5
	await readInspectionSource({ files: snapshotFiles, prior: previousRepositoryMap, metrics: readerMetrics })
	expect(readerMetrics.filesReused).toBe(2)
	expect(readerMetrics.peakResidentBytes).toBeLessThan(2 ** 32)
	expect(readerMetrics.snapshotMs).toBe(5)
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
		readInspectionSource({ files: snapshotFiles, metrics: readerMetrics, signal: cancellationSignal }),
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
			metrics: {},
			signal: cancellationSignal,
			script: fixtureScriptUrl,
			timeLimitMs: 2500,
		}),
	).rejects.toThrow("Reader stopped")
})

test("a bad reply and a timeout keep time without inventing counts", async () => {
	for (const readerFailureScenario of ["invalid", "incomplete", "timeout"]) {
		// preserve timing in the parent when the reader produces no valid map
		const readerMetrics: Record<string, number> = { filesParsed: 1, filesFailedToParse: 0 }
		const snapshotFiles = new Map([[readerFailureScenario, ""]])
		const fixtureScriptUrl = new URL("./readerMemoryFixture.ts", import.meta.url)
		await expect(
			readInspectionSource({
				files: snapshotFiles,
				metrics: readerMetrics,
				script: fixtureScriptUrl,
				timeLimitMs: readerFailureScenario === "timeout" ? 100 : 5000,
			}),
		).rejects.toThrow(readerFailureScenario === "timeout" ? "Reader timed out" : "Invalid reader response")
		expect(readerMetrics.parseWallMs).toBeGreaterThan(0)
		expect(readerMetrics.filesParsed).toBeUndefined()
		expect(readerMetrics.filesFailedToParse).toBeUndefined()
	}
})

test("an allocation in a descendant trips the tree limit", async () => {
	const readerMetrics: Record<string, number> = {}
	await expect(
		readInspectionSource({
			files: new Map(),
			metrics: readerMetrics,
			script: new URL("./readerMemoryFixture.ts", import.meta.url),
			memoryLimitBytes: 64 * 1024 * 1024,
		}),
	).rejects.toMatchObject({ reason: "memory" })
	expect(readerMetrics.peakResidentBytes).toBeGreaterThanOrEqual(64 * 1024 * 1024)
})

test("an alternate reader reports a failed file separately from reuse and an empty parse", async () => {
	// keep one reused file and change two others while the fourth explicitly fails
	const snapshotFiles = new Map([
		["reused.ts", "export const a=1"],
		["empty.ts", "old"],
		["import.ts", "old"],
		["failed.ts", "failed.ts"],
	])
	const previousRepositoryMap = buildInspectionMap(snapshotFiles)
	snapshotFiles.set("empty.ts", "")
	snapshotFiles.set("import.ts", 'import "./missing"')

	// require exactly one outcome per input file without exposing failure paths
	const readerMetrics: Record<string, number> = {}
	const fixtureScriptUrl = new URL("./readerMemoryFixture.ts", import.meta.url)
	const repositoryMap = await readInspectionSource({
		files: snapshotFiles,
		prior: previousRepositoryMap,
		metrics: readerMetrics,
		script: fixtureScriptUrl,
	})
	expect(repositoryMap).toEqual(buildInspectionMap(snapshotFiles, previousRepositoryMap))
	expect(readerMetrics).toMatchObject({ filesParsed: 2, filesReused: 1, filesFailedToParse: 1, importsUnresolved: 1 })
	expect(JSON.stringify(readerMetrics)).not.toContain("failed.ts")

	// reject duplicate failures and files outside the submitted snapshot
	for (const invalidFailedPaths of ["failed.ts,failed.ts", "outside.ts"]) {
		snapshotFiles.set("failed.ts", invalidFailedPaths)
		await expect(
			readInspectionSource({
				files: snapshotFiles,
				prior: previousRepositoryMap,
				metrics: {},
				script: fixtureScriptUrl,
			}),
		).rejects.toThrow("Invalid reader response")
	}
})

test("a reader that exits early leaves no running helper", async () => {
	// keep the helper identity private to this test
	const fixtureDirectory = mkdtempSync(join(tmpdir(), "reader-exit-"))
	const helperPidPath = join(fixtureDirectory, "helper")
	try {
		const snapshotFiles = new Map([["orphan", helperPidPath]])
		const fixtureScriptUrl = new URL("./readerMemoryFixture.ts", import.meta.url)
		await expect(readInspectionSource({ files: snapshotFiles, script: fixtureScriptUrl, metrics: {} })).rejects.toThrow(
			"Reader stopped",
		)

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

test("split a crashing batch and rebuild the read with all readable siblings", async () => {
	const files = new Map([
		["a.ts", "export const a=1"],
		["crash.ts", ""],
		["b.ts", "export const b=2"],
	])
	const unreadPaths: string[] = []
	const read: typeof readInspectionSource = async ({ files }) => {
		if (files.has("crash.ts")) {
			throw new Error("Reader stopped")
		}
		return buildInspectionMap(files)
	}
	// Reindex the surviving siblings together.
	const repositoryMap = await readAvailableSource(
		{ files, metrics: {}, onFailed: (paths) => unreadPaths.push(...paths) },
		read,
	)
	expect(unreadPaths).toEqual(["crash.ts"])
	expect(repositoryMap.files.map((file) => file.path)).toEqual(["a.ts", "b.ts"])
	// A genuinely empty result cannot be passed off as a clean read.
	await expect(
		readAvailableSource({ files: new Map([["crash.ts", ""]]), metrics: {}, onFailed: () => {} }, read),
	).rejects.toThrow("unavailable")
})

test("a batch size limit preserves every smaller result and cross-batch import", async () => {
	const files = new Map([
		["a.ts", 'import {b} from "./b"'],
		["b.ts", "export const b=2"],
	])
	const unreadPaths: string[] = []
	// Reject only the combined batch, even on a second attempt.
	const read: typeof readInspectionSource = async ({ files }) => {
		if (files.size > 1) {
			throw new Error("Reader memory limit")
		}
		return buildInspectionMap(files)
	}
	// compare the reconstructed graph to a complete read
	const repositoryMap = await readAvailableSource(
		{ files, metrics: {}, onFailed: (paths) => unreadPaths.push(...paths) },
		read,
	)
	expect(repositoryMap).toEqual(buildInspectionMap(files))
	expect(unreadPaths).toEqual([])
})
