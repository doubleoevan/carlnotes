// a selection that the source reader fails on: the retries before a split and the degraded read
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import {
	restoreConnectionPool,
	type SentQuery,
	stubConnectionPool,
	toPlainSentValue,
	toTableUpdates,
} from "@carlnotes/db/connectionPoolStub"
import * as monitoring from "@carlnotes/server/monitoring"
import { readSourceBatch } from "./inspectionSourceReader"
import { readAvailableSource, readSnapshotSource } from "./readAvailableSource"
import { READER_TIME_LIMIT_MS, ReaderLimitError, SourceReaderSetupError } from "./sourceReader"
import { restoreReaderTestSettings, useFixtureBinary, useMissingReaderBinary } from "./sourceReadTestFixtures"

// restore the settings, the pool and the spies that a test changed
afterEach(() => {
	restoreReaderTestSettings()
	restoreConnectionPool()
	mock.restore()
})

test("a whole selection past a limit is read once more before the split", async () => {
	const files = new Map([
		["a.ts", "export const a = 1"],
		["b.ts", "export const b = 2"],
	])

	// end the first read of the whole selection at the time limit
	const readerRunPaths: string[][] = []
	const readBatch: Parameters<typeof readAvailableSource>[1] = async (readerOptions) => {
		readerRunPaths.push([...readerOptions.files.keys()])
		if (readerRunPaths.length === 1) {
			throw new ReaderLimitError("time")
		}
		return readSourceBatch(readerOptions)
	}

	// the second read of the whole selection maps both files, with no split and no unread file
	const unreadPaths: string[] = []
	const sourceRead = await readAvailableSource(
		{ files, inspectionKind: "performance", metrics: {}, onFailed: (paths) => unreadPaths.push(...paths) },
		readBatch,
	)
	expect(readerRunPaths).toEqual([
		["a.ts", "b.ts"],
		["a.ts", "b.ts"],
	])
	expect(sourceRead.map.files.map((mapFile) => mapFile.path)).toEqual(["a.ts", "b.ts"])
	expect(unreadPaths).toEqual([])
})

for (const [limitReason, limitName, expectedWholeSelectionReadCount] of [
	["time", "a time limit", 2],
	["killed", "a killed child", 2],
	["memory", "a memory limit", 1],
	["output", "the output budget", 1],
	["crash", "a crash", 1],
] as const) {
	test(`a whole selection that ends on ${limitName} is read ${expectedWholeSelectionReadCount === 2 ? "twice" : "once"}, then split down to the file that fails alone`, async () => {
		const files = new Map([
			["a.ts", "export const a = 1"],
			["b.ts", "export const b = 2"],
			["large.ts", "export const large = 3"],
		])

		// end every read that holds the large file on the limit
		let wholeSelectionReadCount = 0
		const readBatch: Parameters<typeof readAvailableSource>[1] = async (readerOptions) => {
			wholeSelectionReadCount += Number(readerOptions.files.size === files.size)
			if (readerOptions.files.has("large.ts")) {
				throw new ReaderLimitError(limitReason)
			}
			return readSourceBatch(readerOptions)
		}

		// only a time limit and a killed child read the whole selection again. the split isolates the large file
		const unreadPaths: string[] = []
		const sourceRead = await readAvailableSource(
			{ files, inspectionKind: "performance", metrics: {}, onFailed: (paths) => unreadPaths.push(...paths) },
			readBatch,
		)
		expect(wholeSelectionReadCount).toBe(expectedWholeSelectionReadCount)
		expect(unreadPaths).toEqual(["large.ts"])
		expect(sourceRead.map.files.map((mapFile) => mapFile.path)).toEqual(["a.ts", "b.ts"])
	})
}

for (const [resultName, maximumFileCount] of [
	["are read together once more", 4],
	["stay in their batches if they cannot be read together", 2],
] as const) {
	test(`the files beside a file that fails ${resultName}`, async () => {
		const readablePaths = ["a.ts", "b.ts", "c.ts", "d.ts"]
		const files = new Map([...readablePaths, "failing.ts"].map((path) => [path, "export const value = 1\n"]))

		// end each read of the failing file or of too many files, and keep the paths and the output budget of each read
		const readerRuns: { paths: string[]; outputBytes?: number }[] = []
		const readBatch: Parameters<typeof readAvailableSource>[1] = async (readerOptions) => {
			const batchPaths = [...readerOptions.files.keys()]
			readerRuns.push({ paths: batchPaths, outputBytes: readerOptions.outputBudget?.remainingBytes })

			// both limits end a read the same way
			if (batchPaths.includes("failing.ts") || batchPaths.length > maximumFileCount) {
				throw new ReaderLimitError("memory")
			}
			return readSourceBatch(readerOptions)
		}

		// the last run holds every file that a batch could read, with an output budget of its own
		const unreadPaths: string[] = []
		const sourceRead = await readAvailableSource(
			{ files, inspectionKind: "performance", metrics: {}, onFailed: (paths) => unreadPaths.push(...paths) },
			readBatch,
		)
		expect(readerRuns.at(-1)).toEqual({ paths: readablePaths, outputBytes: readerRuns[0]?.outputBytes })

		// each file has one entry whether that run fails or not
		expect(unreadPaths).toEqual(["failing.ts"])
		expect(sourceRead.map.files.map((mapFile) => mapFile.path)).toEqual(readablePaths)
	})
}

test("a selection that the reader can only read in parts is not read whole again after the split", async () => {
	const files = new Map(["a.ts", "b.ts"].map((path) => [path, "export const value = 1\n"]))

	// end the read of both files at the memory limit
	const readerRunPaths: string[][] = []
	const sourceRead = await readAvailableSource(
		{ files, inspectionKind: "performance", metrics: {} },
		async (readerOptions) => {
			readerRunPaths.push([...readerOptions.files.keys()])
			if (readerOptions.files.size > 1) {
				throw new ReaderLimitError("memory")
			}
			return readSourceBatch(readerOptions)
		},
	)
	expect(readerRunPaths).toEqual([["a.ts", "b.ts"], ["source-reader-check.ts"], ["a.ts"], ["b.ts"]])
	expect(sourceRead.map.files.map((mapFile) => mapFile.path)).toEqual(["a.ts", "b.ts"])
})

test("a spent output budget ends the split, so the rest of a selection is not read file by file", async () => {
	const files = new Map(
		Array.from({ length: 256 }, (_, index) => [`src/file${index}.ts`, `export const value${index} = 1\n`]),
	)

	// leave room for the results of 100 files and the check file
	let remainingFileCount = 101
	let readerRunCount = 0

	// refuse any batch whose results do not fit in that room
	const readBatch: Parameters<typeof readAvailableSource>[1] = async (readerOptions) => {
		readerRunCount += 1
		if (readerOptions.files.size > remainingFileCount) {
			throw new ReaderLimitError("output")
		}
		remainingFileCount -= readerOptions.files.size
		return readSourceBatch(readerOptions)
	}

	// the files that fit are mapped, and each other file is named once
	const unreadPaths: string[] = []
	const filePaths = [...files.keys()]
	const sourceRead = await readAvailableSource(
		{ files, inspectionKind: "performance", metrics: {}, onFailed: (paths) => unreadPaths.push(...paths) },
		readBatch,
	)
	expect(sourceRead.map.files.map((mapFile) => mapFile.path)).toEqual(filePaths.slice(0, 100).sort())
	expect(unreadPaths).toEqual(filePaths.slice(100))

	// 156 files do not fit. eight of them are read alone, and the last 148 take three runs in all
	expect(readerRunCount).toBe(28)
})

test("a file that fits is still read after eight files have passed the output budget alone", async () => {
	const largePaths = Array.from({ length: 8 }, (_, index) => `src/large${index}.ts`)
	const files = new Map([...largePaths, "src/small.ts"].map((path) => [path, "export const value = 1\n"]))

	// refuse any batch with a large file. a refused batch takes nothing from the budget
	const readBatch: Parameters<typeof readAvailableSource>[1] = async (readerOptions) => {
		if (largePaths.some((path) => readerOptions.files.has(path))) {
			throw new ReaderLimitError("output")
		}
		return readSourceBatch(readerOptions)
	}

	// the small file comes last, once the split has ended
	const unreadPaths: string[] = []
	const sourceRead = await readAvailableSource(
		{ files, inspectionKind: "performance", metrics: {}, onFailed: (paths) => unreadPaths.push(...paths) },
		readBatch,
	)
	expect(unreadPaths).toEqual(largePaths)
	expect(sourceRead.map.files.map((mapFile) => mapFile.path)).toEqual(["src/small.ts"])
})

test("a split ends once its failed reads have taken an hour, and the files that still wait are read or named", async () => {
	const slowPaths = Array.from({ length: 512 }, (_, index) => `src/slow${index}.ts`)
	const readablePaths = Array.from({ length: 512 }, (_, index) => `src/readable${index}.ts`)
	const files = new Map([...slowPaths, ...readablePaths].map((path) => [path, "export const value = 1\n"]))

	// stop the clock, so that only a failed read moves it
	let clockMs = 0
	spyOn(performance, "now").mockImplementation(() => clockMs)

	// end each read that holds a slow file at the reader's time limit
	const readBatch: Parameters<typeof readAvailableSource>[1] = async (readerOptions) => {
		if (slowPaths.some((path) => readerOptions.files.has(path))) {
			clockMs += READER_TIME_LIMIT_MS
			throw new ReaderLimitError("time")
		}
		return readSourceBatch(readerOptions)
	}

	// the slow files come first and fill the hour. each of their batches that still waits then takes one more read
	const unreadPaths: string[] = []
	const sourceRead = await readAvailableSource(
		{ files, inspectionKind: "performance", metrics: {}, onFailed: (paths) => unreadPaths.push(...paths) },
		readBatch,
	)
	expect(clockMs).toBeGreaterThanOrEqual(60 * 60_000)
	expect(clockMs).toBeLessThan(75 * 60_000)

	// every file is mapped or named once
	expect(unreadPaths.toSorted()).toEqual(slowPaths.toSorted())
	expect(sourceRead.map.files.map((mapFile) => mapFile.path)).toEqual(readablePaths.toSorted())
})

test("a source reader that crashes on every run degrades after three check reads and never splits", async () => {
	const files = new Map(
		Array.from({ length: 64 }, (_, index) => [`src/file${index}.ts`, `export const value${index} = 1\n`]),
	)

	// crash every run, the check reads included
	const readerRunPaths: string[][] = []
	const readBatch: Parameters<typeof readAvailableSource>[1] = async (readerOptions) => {
		readerRunPaths.push([...readerOptions.files.keys()])
		throw new ReaderLimitError("crash")
	}

	// the whole selection is read once and the check file three times, and every file is unread in a degraded read
	const unreadPaths: string[] = []
	const sourceRead = await readAvailableSource(
		{ files, inspectionKind: "performance", metrics: {}, onFailed: (paths) => unreadPaths.push(...paths) },
		readBatch,
	)
	expect(readerRunPaths).toEqual([[...files.keys()], ...Array(3).fill(["source-reader-check.ts"])])
	expect(sourceRead.readerFailure).toBeInstanceOf(SourceReaderSetupError)
	expect(unreadPaths.toSorted()).toEqual([...files.keys()].toSorted())
	expect(sourceRead.map.files).toHaveLength(64)
})

test("a source reader that leaves the check file unread degrades without a split", async () => {
	const files = new Map([
		["a.ts", "export const a = 1\n"],
		["b.ts", "export const b = 2\n"],
	])

	// crash on the whole selection, and return the check file unread
	const readerRunPaths: string[][] = []
	const readBatch: Parameters<typeof readAvailableSource>[1] = async (readerOptions) => {
		readerRunPaths.push([...readerOptions.files.keys()])
		if (!readerOptions.files.has("source-reader-check.ts")) {
			throw new ReaderLimitError("crash")
		}
		const readerCheckResult = await readSourceBatch(readerOptions)
		return {
			...readerCheckResult,
			files: [],
			unreadPaths: [{ path: "source-reader-check.ts", reason: "parseFailure" as const }],
		}
	}

	// no batch of the selection is read after the check, and the read is degraded
	const sourceRead = await readAvailableSource(
		{ files, inspectionKind: "performance", metrics: {}, onFailed: () => {} },
		readBatch,
	)
	expect(readerRunPaths.filter((paths) => !paths.includes("source-reader-check.ts"))).toEqual([["a.ts", "b.ts"]])
	expect(sourceRead.readerFailure).toBeInstanceOf(SourceReaderSetupError)
})

for (const [failureName, prepareReader, files] of [
	[
		"a refused request",
		useFixtureBinary,
		new Map([
			["a.ts", "export const a = 1\n"],
			["refused.ts", ""],
		]),
	],
	[
		"a missing binary",
		() => {
			useMissingReaderBinary()
		},
		new Map([
			["a.ts", "export const a = 1\n"],
			["b.ts", "const b = 2"],
		]),
	],
] as const) {
	test(`${failureName} is tried three times and then gives a degraded read of every file`, async () => {
		prepareReader()
		const snapshotFiles = new Map(files)
		const readerMetrics: Record<string, number> = {}
		const unreadPaths: string[] = []

		// count the tries through the batch read
		let readerRunCount = 0
		const sourceRead = await readAvailableSource(
			{
				files: snapshotFiles,
				inspectionKind: "performance",
				metrics: readerMetrics,
				onFailed: (paths) => unreadPaths.push(...paths),
			},
			(readerOptions) => {
				readerRunCount += 1
				return readSourceBatch(readerOptions)
			},
		)

		// the map has every file's path, hash, size and line count, and nothing the reader finds
		expect(readerRunCount).toBe(3)
		expect(sourceRead.readerFailure?.message).toContain("cannot run")
		expect(sourceRead.map.files.map(({ path, bytes, lines, language }) => [path, bytes, lines, language])).toEqual(
			[...files].map(([path, fileText]) => [path, fileText.length, fileText.split("\n").length, "text"]),
		)
		expect(sourceRead.map.files.every((mapFile) => /^[a-f0-9]{64}$/.test(mapFile.hash))).toBe(true)
		expect(sourceRead.map.files.flatMap((mapFile) => [...mapFile.symbols, ...mapFile.references])).toEqual([])
		expect([sourceRead.candidates, sourceRead.packageCallSites, sourceRead.packageManifests]).toEqual([[], [], []])

		// every file is unread by the source reader and stays in the snapshot for the finding pass
		expect(unreadPaths).toEqual([...files.keys()])
		expect(sourceRead.unreadPaths).toEqual([...files.keys()])
		expect([...snapshotFiles.keys()]).toEqual([...files.keys()])
		expect(readerMetrics).toMatchObject({ filesParsed: 0, filesFailedToParse: files.size })
	})
}

test("a reader that runs on its second try records no unread file", async () => {
	const files = new Map([["a.ts", "export const a = 1"]])

	// fail the first try as a binary that cannot start
	let readerRunCount = 0
	const readBatch: Parameters<typeof readAvailableSource>[1] = async (readerOptions) => {
		readerRunCount += 1
		if (readerRunCount === 1) {
			throw new SourceReaderSetupError("Source reader cannot run: spawn failed")
		}
		return readSourceBatch(readerOptions)
	}

	// the second try maps the file
	const unreadPaths: string[] = []
	const sourceRead = await readAvailableSource(
		{ files, inspectionKind: "performance", metrics: {}, onFailed: (paths) => unreadPaths.push(...paths) },
		readBatch,
	)
	expect(readerRunCount).toBe(2)
	expect(sourceRead.readerFailure).toBeUndefined()
	expect(sourceRead.map.files.map((mapFile) => mapFile.language)).toEqual(["typescript"])
	expect(unreadPaths).toEqual([])
})

test("a snapshot read with a missing binary gives a degraded read", async () => {
	useMissingReaderBinary()
	const snapshotFiles = new Map([["a.ts", "export const a = 1"]])
	const snapshotRead = await readSnapshotSource({ snapshotFiles, inspectionKind: "quality" })
	expect(snapshotRead.readerFailure?.message).toContain("cannot run")
	expect(snapshotRead.map.files.map((mapFile) => mapFile.path)).toEqual(["a.ts"])
})

test("a degraded snapshot read records a reader gap on its Inspection and reports once", async () => {
	useMissingReaderBinary()
	const reportErrorNameSpy = spyOn(monitoring, "reportErrorName").mockImplementation(() => {})

	// the Inspection is running with no gap, and only the first insert writes the degraded read's step
	let isDegradedSourceReadStepWritten = false
	const sentQueries = stubConnectionPool(({ text }: SentQuery) => {
		if (text.startsWith('select "report_gaps"')) {
			return [[null]]
		}
		// write the step on the first insert alone
		if (!text.startsWith('insert into "inspection_steps"') || isDegradedSourceReadStepWritten) {
			return []
		}
		isDegradedSourceReadStepWritten = true
		return [["source-reader-degraded"]]
	})

	// the comparison and the rechecks each read a snapshot of the same Inspection
	const pinnedInspection = { inspectionId: "inspection-1", topicId: "topic-1" }
	const snapshotFiles = new Map([["a.ts", "export const a = 1"]])
	await readSnapshotSource({ snapshotFiles, inspectionKind: "quality", pinnedInspection })
	await readSnapshotSource({ snapshotFiles: new Map(snapshotFiles), inspectionKind: "quality", pinnedInspection })

	// each read names the file as unread, and Sentry receives the failure once
	const reportGapUpdates = toTableUpdates(sentQueries, "inspections")
	expect(reportGapUpdates).toHaveLength(2)
	expect(reportGapUpdates[0]?.values.map(toPlainSentValue)).toContainEqual([{ reason: "reader", items: ["a.ts"] }])
	expect(reportErrorNameSpy).toHaveBeenCalledTimes(1)

	// a read for no Inspection records nothing
	const sentQueryCountBeforeReadWithoutInspection = sentQueries.length
	await readSnapshotSource({ snapshotFiles: new Map(snapshotFiles), inspectionKind: "quality" })
	expect(sentQueries).toHaveLength(sentQueryCountBeforeReadWithoutInspection)
})
