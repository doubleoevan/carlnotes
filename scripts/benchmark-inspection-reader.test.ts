import { expect, test } from "bun:test"
import { ReaderLimitError } from "@carlnotes/pipeline/inspections/sourceReader"
import { measureReads, measureSnapshotSize, median, scaleReads, scaleSnapshot } from "./inspectionReaderBenchmark"
import { findLeastHeadroom } from "./inspectionReadSlots"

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

	// lower the memory limit and step size to exercise the reader within a small budget
	const scaledResult = runFixture("--scaled", "--step-mb", "1", "--memory-limit-mb", "125")
	expect(scaledResult.exitCode).toBe(0)
	const { steps: scaledSteps, largestCompletedBytes } = JSON.parse(scaledResult.stdout.toString())
	expect(scaledSteps.length).toBeGreaterThanOrEqual(2)

	// retain the memory and duration of the interrupted step and the rate of the step's own sampled peak.
	// the source reader stops itself at 90% of the limit. a stop between samples leaves the sampled peak under the limit
	const stoppedStep = scaledSteps.at(-1)
	expect(stoppedStep).toMatchObject({
		outcome: "stopped",
		reason: "memory",
		targetBytes: scaledSteps.length * 1_000_000,
		completedRuns: 0,
	})
	expect(stoppedStep.peakResidentBytes).toBeGreaterThan(0)
	expect(stoppedStep.peakResidentBytesPerMB).toBe(
		(stoppedStep.peakResidentBytes * 1_000_000) / stoppedStep.inspectableBytes,
	)
	expect(stoppedStep.parseWallMs).toBeGreaterThan(0)

	// keep every completed step under the limit and exclude the last step from the largest completed size
	for (const completedStep of scaledSteps.slice(0, -1)) {
		expect(completedStep.outcome).toBe("succeeded")
		expect(completedStep.peakResidentBytes).toBeLessThan(125_000_000)
	}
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

test("the synthetic path limit preserves the last completed size", async () => {
	// reach the path limit before the third read starts
	const sourceFiles = new Map([["small.ts", "x"]])
	const scaledReport = await scaleReads(sourceFiles, 1, 1, async () => {}, { maxPaths: 2 })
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

test("a run with no slot option keeps the recorded report's fields", () => {
	// compare the field names and their order with the recorded report of a run with no slot option
	const plainResult = Bun.spawnSync([...fixtureArguments, "--runs", "2", "--json"], { env: { PATH: process.env.PATH } })
	const recordedReportFields = [
		"version kind outcome runs inspectableBytes filesRead linesRead peakResidentBytesPerMB parseWallMsPerMB",
		"completedRuns snapshotMs parseWallMs peakResidentBytes filesParsed filesCompleted filesFailedToParse filesReused",
		"symbolsMapped importsResolved importsUnresolved staticCheckCandidates staticCheckMs",
	]
	// the source reader's own peak follows the recorded report's fields
	const plainReport = JSON.parse(plainResult.stdout.toString())
	expect(Object.keys(plainReport)).toEqual([
		...recordedReportFields.join(" ").split(" "),
		"sourceReaderPeakResidentBytes",
	])
	expect(plainReport.sourceReaderPeakResidentBytes).toBeGreaterThan(0)
	expect(plainReport.sourceReaderPeakResidentBytes).toBeLessThanOrEqual(plainReport.peakResidentBytes)
})

test("slots report each slot, each measured child and the benchmark's own peak", () => {
	// run two slots through the children that each inspection kind has. Tech Stack binds its call sites with no child
	for (const inspectionKind of ["quality", "security", "upgrades"]) {
		const slotResult = Bun.spawnSync(
			[...fixtureArguments, "--kind", inspectionKind, "--slots", "2", "--static-checks", "--snapshot-child", "--json"],
			{ env: { PATH: process.env.PATH } },
		)
		const slotReport = JSON.parse(slotResult.stdout.toString())
		expect(slotReport).toMatchObject({ outcome: "succeeded", kind: inspectionKind, filesRead: 9, filesParsed: 9 })

		// each measured process has a peak in slot 1 and in slot 2
		const hasStaticCheckChild = inspectionKind !== "upgrades"
		const measuredFieldSuffixes = ["PeakResidentBytes", "SnapshotChildPeakResidentBytes"]
		for (const measuredFieldSuffix of hasStaticCheckChild
			? [...measuredFieldSuffixes, "StaticCheckChildPeakResidentBytes"]
			: measuredFieldSuffixes) {
			expect(slotReport[`slot1${measuredFieldSuffix}`]).toBeGreaterThan(0)
			expect(slotReport[`slot2${measuredFieldSuffix}`]).toBeGreaterThan(0)
		}
		// Tech Stack starts no static check child
		expect((slotReport.staticCheckChildWallMs ?? 0) > 0).toBe(hasStaticCheckChild)
		expect(slotReport.benchmarkPeakResidentBytes).toBeGreaterThan(0)
	}

	// reject a slot count that is not a small positive integer
	expect(Bun.spawnSync([...fixtureArguments, "--slots", "0", "--json"]).exitCode).toBe(1)
	expect(Bun.spawnSync([...fixtureArguments, "--slots", "9", "--json"]).exitCode).toBe(1)
}, 45000)

test("a scaled series stops without headroom and closes in with smaller steps", async () => {
	// use half of the limit at 40 bytes. the 50-byte step stops and the 10-byte steps close in on the stopped size
	const sourceFiles = new Map([["small.ts", "12345"]])
	const scaledReport = await scaleReads(
		sourceFiles,
		2,
		50,
		async (inputFiles, runMetrics) => {
			runMetrics.peakResidentBytes = inputFiles.size * 5
		},
		{
			refineStepBytes: 10,
			toHeadroom: (stepMetrics) => findLeastHeadroom({ timeLimitMs: 1000, memoryLimitBytes: 80 }, stepMetrics),
		},
	)
	expect(scaledReport.steps.map(({ targetBytes, outcome }) => [targetBytes, outcome])).toEqual([
		[50, "stopped"],
		[10, "succeeded"],
		[20, "succeeded"],
		[30, "succeeded"],
		[40, "stopped"],
	])
	expect(scaledReport.largestCompletedBytes).toBe(30)

	// each step names what leaves the least headroom
	expect(scaledReport.steps[0]).toMatchObject({ reason: "headroom", limitingProcess: "reader", limitingShare: 0.625 })
	expect(scaledReport.steps[3]).toMatchObject({ limitingShare: 0.375, highestPeakResidentBytes: 30 })
})

test("a scaled series with two slots reports its headroom at each step", () => {
	// lower the memory limit. a fixture's copies reach half of the limit within a few steps
	const seriesOptions = ["--slots", "2", "--static-checks", "--snapshot-child", "--scaled", "--step-mb", "5"]
	const lowMemoryLimitOptions = ["--kind", "quality", "--memory-limit-mb", "220", "--json"]
	const seriesResult = Bun.spawnSync([...fixtureArguments, ...seriesOptions, ...lowMemoryLimitOptions], {
		env: { PATH: process.env.PATH },
	})
	const seriesReport = JSON.parse(seriesResult.stdout.toString())
	expect(seriesReport).toMatchObject({ outcome: "succeeded", kind: "quality" })

	// each completed step names its limiting process. the first stop ends the growth
	const { steps } = seriesReport
	const measuredSteps = steps.filter((step: { reason?: string }) => !step.reason || step.reason === "headroom")
	expect(measuredSteps.length).toBeGreaterThan(0)
	for (const step of measuredSteps) {
		expect(step.limitingProcess).toBeString()
		// Expose missing container measurements instead of inferring spare capacity.
		expect(step.headroomStatus).toBe(step.missingMeasurements ? "unverified" : "measured")
		if (!step.containerLimitBytes) {
			expect(step.headroomStatus).toBe("unverified")
		}
		expect(step.limitingShare >= 0.5).toBe(step.outcome === "stopped")
	}

	// the lowered limit ends the series
	expect(steps.some((step: { outcome: string }) => step.outcome === "stopped")).toBeTrue()
}, 90000)

test("each run after a size's first loads the last read's map, as a later Inspection does", () => {
	// measure 5 MB three times from an archive whose packed texts were let go of. the median run holds a last read
	const repeatOptions = ["--slots", "2", "--snapshot-child", "--scaled", "--size-mb", "5", "--runs", "3", "--json"]
	const repeatResult = Bun.spawnSync([...fixtureArguments, ...repeatOptions], { env: { PATH: process.env.PATH } })
	const [repeatStep] = JSON.parse(repeatResult.stdout.toString()).steps
	expect(repeatStep.outcome).toBe("succeeded")
	expect(repeatStep.priorMapFiles).toBe(repeatStep.filesRead)

	// a size's only run has no last read
	const singleRunOptions = ["--slots", "2", "--scaled", "--size-mb", "5", "--runs", "1", "--json"]
	const singleRunResult = Bun.spawnSync([...fixtureArguments, ...singleRunOptions], { env: { PATH: process.env.PATH } })
	expect(JSON.parse(singleRunResult.stdout.toString()).steps[0].priorMapFiles).toBe(0)
}, 90000)

test("a single size runs one step and needs scaled mode without a step size", () => {
	// measure 5 MB alone
	const sizeResult = Bun.spawnSync([...fixtureArguments, "--scaled", "--size-mb", "5", "--json"], {
		env: { PATH: process.env.PATH },
	})
	const sizeReport = JSON.parse(sizeResult.stdout.toString())
	expect(sizeReport.steps).toHaveLength(1)
	expect(sizeReport.steps[0]).toMatchObject({ targetBytes: 5_000_000, outcome: "succeeded" })

	// reject the size outside scaled mode and beside a step size
	expect(Bun.spawnSync([...fixtureArguments, "--size-mb", "5", "--json"]).exitCode).toBe(1)
	const stepAndSizeOptions = ["--scaled", "--size-mb", "5", "--step-mb", "5", "--json"]
	expect(Bun.spawnSync([...fixtureArguments, ...stepAndSizeOptions]).exitCode).toBe(1)
}, 45000)

test("an idle worker's memory needs slot measurement", () => {
	// reject the idle worker's memory alone and name the slot measurement that the option needs
	const idleWorkerResult = Bun.spawnSync([...fixtureArguments, "--idle-worker-mb", "100", "--json"], {
		env: { PATH: process.env.PATH },
		stderr: "pipe",
	})
	expect(idleWorkerResult.exitCode).toBe(1)
	expect(JSON.parse(idleWorkerResult.stdout.toString())).toMatchObject({ outcome: "failed", reason: "input" })
	expect(idleWorkerResult.stderr.toString()).toContain("--idle-worker-mb needs slot measurement")

	// accept the idle worker's memory beside a slot option
	const slotResult = Bun.spawnSync([...fixtureArguments, "--slots", "1", "--idle-worker-mb", "100", "--json"], {
		env: { PATH: process.env.PATH },
	})
	expect(slotResult.exitCode).toBe(0)
}, 45000)

test("the container counts only if it has a limit", () => {
	// compare the same peaks with and without a container's limit
	const slotLimits = { timeLimitMs: 1000, memoryLimitBytes: 100 }
	const peakMetrics = { peakResidentBytes: 20, snapshotChildPeakResidentBytes: 30, containerPeakBytes: 90 }
	expect(findLeastHeadroom(slotLimits, { ...peakMetrics, highestSnapshotChildWallMs: 450 })).toEqual({
		limitingProcess: "snapshotChildTime",
		limitingShare: 450 / slotLimits.timeLimitMs,
	})
	expect(findLeastHeadroom(slotLimits, { ...peakMetrics, highestSourceReaderPeakResidentBytes: 48 })).toEqual({
		limitingProcess: "sourceReader",
		limitingShare: 0.48,
	})
	expect(findLeastHeadroom(slotLimits, peakMetrics)).toEqual({ limitingProcess: "snapshotChild", limitingShare: 0.3 })
	expect(findLeastHeadroom(slotLimits, { ...peakMetrics, containerLimitBytes: 200 })).toEqual({
		limitingProcess: "container",
		limitingShare: 0.45,
	})
})

test("scale Python projects with complete modules under the archive entry ceiling", () => {
	const source = "from .db import load\n\ndef index():\n    return load()\n"
	const tree = new Map([
		["pyproject.toml", "[project]\nname='items'\n"],
		["items/__init__.py", ""],
		["items/db.py", "def load(): pass\n"],
		["items/api.py", source],
	])
	const scaled = scaleSnapshot(tree, 10_000_000)
	const size = measureSnapshotSize(scaled)
	// Require the full byte count and preserve whole Python modules.
	expect(size.inspectableBytes).toBeGreaterThanOrEqual(10_000_000)
	expect(size.filesRead).toBeLessThan(200000)
	expect(scaled.get("copy-0/items/api.py")).toBe(source.repeat(16))
	expect(scaled.get("copy-1/items/__init__.py")).toBe("")
	expect(scaled.get("copy-1/pyproject.toml")).toBe(tree.get("pyproject.toml"))
})

test("one missing slot measurement leaves the series unverified even if both other runs succeeded", async () => {
	const result: Record<string, number> = {}
	let runs = 0
	await measureReads(
		new Map([["a.py", "pass"]]),
		3,
		async (_, metrics) => {
			metrics.missingMeasurements = Number(++runs === 1)
		},
		result,
	)
	expect(result.missingMeasurements).toBe(1)
})
