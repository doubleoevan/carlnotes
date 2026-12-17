import { expect, test } from "bun:test"
import { ReaderLimitError } from "@carlnotes/pipeline/inspections/inspectionSourceReader"
import { measureReads, measureSnapshotSize, median, scaleReads, scaleSnapshot } from "./inspectionReaderBenchmark"

// isolate the benchmark from service settings
const fixtureArguments = [
	process.execPath,
	"scripts/benchmark-inspection-reader.ts",
	"--path",
	"evals/inspection-findings/repositories/model-calls/tree",
]

test("the fixture runs offline and the reports agree", () => {
	// read the fixture with only the executable path in the environment
	const fixtureResult = Bun.spawnSync(fixtureArguments, { env: { PATH: process.env.PATH } })
	const benchmarkOutput = fixtureResult.stdout.toString().trim()
	expect(fixtureResult.exitCode).toBe(0)

	// compare the reported peak with the Markdown and check for private paths
	const fixtureReport = JSON.parse(benchmarkOutput.split("\n").at(-1) ?? "")
	expect(fixtureReport.filesParsed).toBeGreaterThan(0)
	expect(benchmarkOutput).toContain(`| peakResidentBytes | ${fixtureReport.peakResidentBytes} |`)
	expect(benchmarkOutput).not.toContain("model-calls")

	// reject conflicting inputs before fetching anything
	const conflictingInputResult = Bun.spawnSync([...fixtureArguments, "--github", "invalid", "--json"])
	expect(conflictingInputResult.exitCode).toBe(1)
	expect(JSON.parse(conflictingInputResult.stdout.toString())).toMatchObject({ outcome: "failed", reason: "input" })

	// reject an explicit empty commit even with a local source
	const emptyCommitResult = Bun.spawnSync([...fixtureArguments, "--commit=", "--json"])
	expect(emptyCommitResult.exitCode).toBe(1)
	expect(JSON.parse(emptyCommitResult.stdout.toString())).toMatchObject({ outcome: "failed", reason: "input" })

	// compare Markdown and JSON fields and units, including measured zeros
	for (const [metricName, metricValue] of Object.entries(fixtureReport)) {
		expect(benchmarkOutput).toContain(`| ${metricName} | ${metricValue ?? "—"} |`)
	}

	// repeat the local read for each remaining inspection kind
	for (const inspectionKind of ["quality", "security", "upgrades"]) {
		const kindResult = Bun.spawnSync([...fixtureArguments, "--kind", inspectionKind, "--json"], {
			env: { PATH: process.env.PATH },
		})
		expect(kindResult.exitCode).toBe(0)
		const kindReport = JSON.parse(kindResult.stdout.toString())

		// verify the file count and kind-specific candidate total
		expect(kindReport.kind).toBe(inspectionKind)
		expect(kindReport.filesParsed).toBe(9)
		// Avoid reporting eight unused files when the fixture has no known entry point.
		expect(kindReport.staticCheckCandidates).toBe(0)

		// check for a positive peak below one GiB
		expect(kindReport.peakResidentBytes).toBeGreaterThan(0)
		expect(kindReport.peakResidentBytes).toBeLessThan(1024 ** 3)
	}
})

test("prepared bytes, physical lines and medians are independent of input order", async () => {
	const fixtureFiles = new Map([
		["a.ts", "é\r\nb\n"],
		["b.ts", "x"],
		["empty.ts", ""],
	])
	expect(measureSnapshotSize(fixtureFiles)).toEqual({ inspectableBytes: 7, linesRead: 3, filesRead: 3 })
	expect([...scaleSnapshot(fixtureFiles, 8)]).toEqual([
		["copy-0/a.ts", "é\r\nb\n"],
		["copy-0/b.ts", "x"],
		["copy-0/empty.ts", ""],
		["copy-1/a.ts", "é\r\nb\n"],
	])
	expect(() => scaleSnapshot(new Map([["empty", ""]]), 25_000_000)).toThrow()
	expect(median([5, 10, 0])).toBe(5)
	expect(median([])).toBeNull()
	const benchmarkMetrics = {}
	const samplePairs = [
		[0, 70],
		[14, 28],
		[7, 35],
		[35, 0],
	]
	await measureReads(
		fixtureFiles,
		4,
		async (_, runMetrics) => {
			const [parseWallMs, peakResidentBytes] = samplePairs.shift() ?? []
			Object.assign(runMetrics, { parseWallMs: parseWallMs, peakResidentBytes: peakResidentBytes })
		},
		benchmarkMetrics,
	)
	expect(benchmarkMetrics).toMatchObject({
		completedRuns: 4,
		parseWallMs: 10.5,
		peakResidentBytes: 31.5,
		parseWallMsPerMB: 1500000,
		peakResidentBytesPerMB: 4500000,
	})
})

test("scaled fixture keeps the limit step and the last completed size", () => {
	// add the machine-readable output flag to the shared fixture
	const runFixture = (...benchmarkOptions: string[]): { exitCode: number; stdout: Buffer } =>
		Bun.spawnSync([...fixtureArguments, "--json", ...benchmarkOptions], { env: { PATH: process.env.PATH } })

	// lower the memory cap and step size to exercise the reader within a small budget
	const scaledResult = runFixture("--scaled", "--step-mb", "1", "--memory-limit-mb", "125")
	expect(scaledResult.exitCode).toBe(0)
	const { steps: scaledSteps, largestCompletedBytes } = JSON.parse(scaledResult.stdout.toString())
	expect(scaledSteps.length).toBeGreaterThanOrEqual(2)

	// retain the memory and duration of the interrupted step
	expect(scaledSteps.at(-1)).toMatchObject({
		outcome: "stopped",
		reason: "memory",
		targetBytes: scaledSteps.length * 1_000_000,
	})
	expect(scaledSteps.at(-1).peakResidentBytes).toBeGreaterThanOrEqual(125_000_000)
	expect(scaledSteps.at(-1).parseWallMs).toBeGreaterThan(0)

	// exclude that last step from the largest completed size
	expect(scaledSteps.at(-2).outcome).toBe("succeeded")
	expect(largestCompletedBytes).toBe(scaledSteps.at(-2).inspectableBytes)

	// force a timeout on the first default step
	const timeoutReport = JSON.parse(runFixture("--scaled", "--time-limit-ms", "1").stdout.toString())
	expect(timeoutReport.largestCompletedBytes).toBe(0)
	expect(timeoutReport.steps[0]).toMatchObject({ targetBytes: 25_000_000, outcome: "stopped", reason: "time" })

	// require a failing exit for an ordinary interrupted read
	expect(runFixture("--memory-limit-mb", "1").exitCode).toBe(1)

	// reject invalid repetition counts
	for (const invalidRunCount of ["0", "1.5", "-1", "nan"]) {
		expect(runFixture("--runs", invalidRunCount).exitCode).toBe(1)
	}
	expect(JSON.parse(runFixture("--runs", "2").stdout.toString())).toMatchObject({
		completedRuns: 2,
		runs: 2,
		filesRead: 9,
	})
}, 45000)

test("a killed repetition preserves the last complete step and its own observations", async () => {
	// return two complete samples at the first size and interrupt the second run at the next size
	const sourceFiles = new Map([["unit.ts", "1234"]])
	let readAttemptNumber = 0
	const scaledReport = await scaleReads(sourceFiles, 2, 4, async (fixtureFiles, runMetrics) => {
		// record independent values for each cold read
		readAttemptNumber++
		runMetrics.peakResidentBytes = readAttemptNumber * 10
		runMetrics.parseWallMs = readAttemptNumber * 2
		if (readAttemptNumber === 4) {
			throw new ReaderLimitError("killed")
		}
		runMetrics.filesParsed = fixtureFiles.size
	})

	// exclude the incomplete size and keep the first step's medians
	expect(scaledReport.largestCompletedBytes).toBe(4)
	expect(scaledReport.steps).toHaveLength(2)
	expect(scaledReport.steps[0]).toMatchObject({
		outcome: "succeeded",
		completedRuns: 2,
		peakResidentBytes: 15,
		parseWallMs: 3,
	})
	expect(scaledReport.steps[1]).toMatchObject({
		outcome: "stopped",
		reason: "killed",
		completedRuns: 1,
		inspectableBytes: 8,
		peakResidentBytes: 40,
		parseWallMs: 8,
	})
	expect(scaledReport.steps[1]).not.toHaveProperty("filesParsed")
})

test("the synthetic path cap preserves the last completed size", async () => {
	// reach the path cap before the third read starts
	const sourceFiles = new Map([["small.ts", "x"]])
	const scaledReport = await scaleReads(sourceFiles, 1, 1, async () => {}, 2)
	expect(scaledReport.largestCompletedBytes).toBe(2)
	expect(scaledReport.steps).toHaveLength(3)

	// distinguish snapshot preparation from a killed reader
	expect(scaledReport.steps[2]).toMatchObject({
		targetBytes: 3,
		outcome: "stopped",
		reason: "pathLimit",
		peakResidentBytes: null,
		parseWallMs: null,
	})
})

test("scaled steps preserve unavailable peaks and measured zeros in the same columns", async () => {
	// finish one step with zero elapsed milliseconds and interrupt the next before sampling
	const fixtureFiles = new Map([["small.ts", "x"]])
	const scaledReport = await scaleReads(fixtureFiles, 1, 1, async (inputFiles, runMetrics) => {
		if (inputFiles.size > 1) {
			throw new ReaderLimitError("time")
		}
		runMetrics.parseWallMs = 0
	})

	// keep unknown readings distinct from genuine zeros in JSON
	expect(scaledReport.steps[0]).toMatchObject({
		peakResidentBytes: null,
		peakResidentBytesPerMB: null,
		parseWallMs: 0,
		parseWallMsPerMB: 0,
	})
	expect(scaledReport.steps[1]).toMatchObject({
		peakResidentBytes: null,
		peakResidentBytesPerMB: null,
		parseWallMs: null,
		parseWallMsPerMB: null,
	})
})
