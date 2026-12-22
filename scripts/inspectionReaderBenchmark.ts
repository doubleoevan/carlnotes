import { ReaderLimitError } from "@carlnotes/pipeline/inspections/sourceReader"

const BYTES_PER_MB = 1_000_000
export type SnapshotFiles = Map<string, string>
export type ReaderMeasurements = Record<string, number>
type MeasureRead = (snapshotFiles: SnapshotFiles, readMetrics: ReaderMeasurements) => Promise<void>

// separate the snapshot builder's safety limit from a reader failure
class SyntheticPathLimitError extends Error {}

// distinguish the boundary step from completed samples in both reports
type ScaledReadStep = Record<string, string | number | null> &
	({ outcome: "succeeded" } | { outcome: "stopped"; reason: ReaderLimitError["reason"] | "pathLimit" | "headroom" })

// the options of a scaled series: the synthetic path limit, the step size that closes in on the stopped size,
// a single size to measure in place of a series and the headroom that a completed step reports
type ScaleReadsOptions = {
	maxPaths?: number
	refineStepBytes?: number
	singleSizeBytes?: number
	toHeadroom?: (stepMetrics: ReaderMeasurements) => { limitingProcess: string; limitingShare: number }
}

// a step that uses this share of any limit has no headroom left
const NO_HEADROOM_LIMIT_SHARE = 0.5

// count the bytes presented to the reader after snapshot preparation
export function measureSnapshotSize(snapshotFiles: SnapshotFiles): {
	inspectableBytes: number
	filesRead: number
	linesRead: number
} {
	// count the prepared bytes and physical lines across files
	let inspectableBytes = 0
	let linesRead = 0
	for (const sourceText of snapshotFiles.values()) {
		inspectableBytes += Buffer.byteLength(sourceText)
		linesRead += sourceText.match(/\r\n?|\n/g)?.length ?? 0

		// count the final line when it has no terminator
		if (sourceText && !/[\r\n]$/.test(sourceText)) {
			linesRead++
		}
	}
	return { inspectableBytes, filesRead: snapshotFiles.size, linesRead }
}

// Keep tiny Python projects inside the archive's 200,000-entry ceiling at 345 MB.
// Repeat complete module bodies within one file so the grammar still parses every operation.
function scaledModules(files: SnapshotFiles, targetBytes: number): SnapshotFiles {
	const { inspectableBytes } = measureSnapshotSize(files)
	const copies = Math.ceil(targetBytes / Math.max(1, inspectableBytes))
	if (copies * files.size <= 200_000 || !files.keys().some((path) => path.endsWith(".py"))) {
		return files
	}
	// Keep declarations and initializers once per project and preserve relative import paths.
	return new Map(
		[...files].map(([path, source]) => {
			if (!path.endsWith(".py") || path.endsWith("__init__.py") || !source.trim()) {
				return [path, source]
			}
			const body = source.endsWith("\n") ? source : `${source}\n`
			const repetitions = Math.max(1, Math.min(16, Math.floor(200_000 / Buffer.byteLength(body))))
			return [path, body.repeat(repetitions)]
		}),
	)
}

// use complete files so a target never splits a character or a declaration
export function scaleSnapshot(snapshotFiles: SnapshotFiles, targetBytes: number, maxPaths = 1_000_000): SnapshotFiles {
	// reject a snapshot that cannot grow by repetition
	const sourceFiles = [...scaledModules(snapshotFiles, targetBytes)].map(([sourcePath, sourceText]) => ({
		path: sourcePath,
		text: sourceText,
		bytes: Buffer.byteLength(sourceText),
	}))
	if (!sourceFiles.some((sourceFile) => sourceFile.bytes)) {
		throw Error("Empty snapshot")
	}

	// add complete copies in input order until the target is reached
	const scaledFiles: SnapshotFiles = new Map()
	let scaledBytes = 0
	for (let copyIndex = 0; scaledBytes < targetBytes; copyIndex++) {
		for (const { path: sourcePath, text: sourceText, bytes: sourceBytes } of sourceFiles) {
			// bound parent allocation for pathological inputs like a single one-byte file
			if (scaledFiles.size >= maxPaths) {
				throw new SyntheticPathLimitError("Too many synthetic paths")
			}

			// give each copy its own path and count its full size
			scaledFiles.set(`copy-${copyIndex}/${sourcePath}`, sourceText)
			scaledBytes += sourceBytes

			// stop at the first complete file that reaches the target
			if (scaledBytes >= targetBytes) {
				break
			}
		}
	}
	return scaledFiles
}

export function median(sampleValues: number[]): number | null {
	if (!sampleValues.length) {
		return null
	}
	const sortedValues = sampleValues.toSorted((leftValue, rightValue) => leftValue - rightValue)
	const middleIndex = Math.floor(sortedValues.length / 2)
	return ((sortedValues[middleIndex] ?? 0) + (sortedValues[Math.floor((sortedValues.length - 1) / 2)] ?? 0)) / 2
}

// calculate rates from the actual snapshot size including the last whole file
function calculateReadRates(readMetrics: ReaderMeasurements, inspectableBytes: number): void {
	if (!inspectableBytes) {
		return
	}

	// normalize each available measurement by the actual input size
	if (readMetrics.peakResidentBytes !== undefined) {
		readMetrics.peakResidentBytesPerMB = (readMetrics.peakResidentBytes * BYTES_PER_MB) / inspectableBytes
	}
	if (readMetrics.parseWallMs !== undefined) {
		readMetrics.parseWallMsPerMB = (readMetrics.parseWallMs * BYTES_PER_MB) / inspectableBytes
	}
}

export async function measureReads(
	snapshotFiles: SnapshotFiles,
	runCount: number,
	measureRead: MeasureRead,
	readMetrics: ReaderMeasurements,
	toHighestRunMetricName?: (metricName: string) => string | undefined,
): Promise<void> {
	// record the common input size once
	const snapshotSize = measureSnapshotSize(snapshotFiles)
	Object.assign(readMetrics, snapshotSize)
	const readSamples: ReaderMeasurements[] = []

	// collect independent observations for each cold read
	for (let i = 0; i < runCount; i++) {
		const runMeasurements: ReaderMeasurements = {}
		try {
			await measureRead(snapshotFiles, runMeasurements)
		} catch (readError) {
			// exclude interrupted trials from the median of completed reads
			calculateReadRates(runMeasurements, snapshotSize.inspectableBytes)
			Object.assign(readMetrics, runMeasurements, { completedRuns: i })
			throw readError
		}

		// add rates only to the sample that produced them
		calculateReadRates(runMeasurements, snapshotSize.inspectableBytes)
		readSamples.push(runMeasurements)
	}

	// take a separate median for each available measurement
	readMetrics.completedRuns = runCount
	for (const metricName of new Set(readSamples.flatMap((sampleMetrics) => Object.keys(sampleMetrics)))) {
		// Retain missing measurements even when all other samples were complete.
		// Sum incomplete runs across samples under the existing benchmark key.
		if (metricName === "missingMeasurements") {
			readMetrics[metricName] = readSamples.reduce((total, sample) => total + (sample.missingMeasurements ?? 0), 0)
			continue
		}
		const medianValue = median(readSamples.flatMap((sampleMetrics) => sampleMetrics[metricName] ?? []))

		// retain measured zeros and omit missing values
		if (medianValue !== null) {
			readMetrics[metricName] = medianValue
		}

		// add the highest run of a measurement that is held to a limit
		const highestRunMetricName = toHighestRunMetricName?.(metricName)
		if (highestRunMetricName) {
			readMetrics[highestRunMetricName] = Math.max(
				...readSamples.map((sampleMetrics) => sampleMetrics[metricName] ?? 0),
			)
		}
	}
}

// keep the same size and rate columns even if a reader stops between memory samples
function stepMeasurements(readMetrics: ReaderMeasurements): Record<string, number | null> {
	return {
		...readMetrics,
		peakResidentBytes: readMetrics.peakResidentBytes ?? null,
		parseWallMs: readMetrics.parseWallMs ?? null,
		peakResidentBytesPerMB: readMetrics.peakResidentBytesPerMB ?? null,
		parseWallMsPerMB: readMetrics.parseWallMsPerMB ?? null,
	}
}

export async function scaleReads(
	snapshotFiles: SnapshotFiles,
	runCount: number,
	stepBytes: number,
	measureRead: MeasureRead,
	scaleOptions: ScaleReadsOptions = {},
): Promise<{ steps: ScaledReadStep[]; largestCompletedBytes: number }> {
	// start each trial from the original files
	const scaledSteps: ScaledReadStep[] = []
	let largestCompletedBytes = 0
	let completedSizeBytes = 0

	// measure one size and return whether the series goes on
	const measureStep = async (targetBytes: number): Promise<boolean> => {
		const scaledStep = await measureScaledStep({ snapshotFiles, runCount, targetBytes, measureRead, scaleOptions })
		scaledSteps.push(scaledStep)
		if (scaledStep.outcome === "stopped") {
			return false
		}

		// a completed size is the largest so far
		completedSizeBytes = targetBytes
		largestCompletedBytes = Number(scaledStep.inspectableBytes ?? 0)
		return true
	}

	// measure the single size alone with no series
	if (scaleOptions.singleSizeBytes) {
		await measureStep(scaleOptions.singleSizeBytes)
		return { steps: scaledSteps, largestCompletedBytes }
	}

	// increase the target by the same number of bytes each time
	let stoppedSizeBytes = stepBytes
	while (await measureStep(stoppedSizeBytes)) {
		stoppedSizeBytes += stepBytes
	}

	// close in on the stopped size in smaller steps
	const refineStepBytes = scaleOptions.refineStepBytes ?? stepBytes
	let refinedSizeBytes = completedSizeBytes + refineStepBytes
	while (refinedSizeBytes < stoppedSizeBytes && (await measureStep(refinedSizeBytes))) {
		refinedSizeBytes += refineStepBytes
	}
	return { steps: scaledSteps, largestCompletedBytes }
}

// run one size and keep an interrupted step's observations
async function measureScaledStep({
	snapshotFiles,
	runCount,
	targetBytes,
	measureRead,
	scaleOptions: { maxPaths, toHeadroom, singleSizeBytes },
}: {
	snapshotFiles: SnapshotFiles
	runCount: number
	targetBytes: number
	measureRead: MeasureRead
	scaleOptions: ScaleReadsOptions
}): Promise<ScaledReadStep> {
	const stepMetrics: ReaderMeasurements = { targetBytes }
	try {
		const scaledFiles = scaleSnapshot(snapshotFiles, targetBytes, maxPaths)

		// a single size has no later step. only the scaled copy keeps the source texts from here on
		if (singleSizeBytes) {
			snapshotFiles.clear()
		}
		await measureReads(scaledFiles, runCount, measureRead, stepMetrics, toHeadroom && toHighestRunMetricName)
	} catch (scalingError) {
		// propagate errors unrelated to the snapshot or reader limits
		if (!(scalingError instanceof ReaderLimitError || scalingError instanceof SyntheticPathLimitError)) {
			throw scalingError
		}

		// keep the interrupted step alongside completed reads
		return {
			...stepMeasurements(stepMetrics),
			outcome: "stopped",
			reason: scalingError instanceof SyntheticPathLimitError ? "pathLimit" : scalingError.reason,
		}
	}

	// a completed step with no headroom left stops the series too
	const stepHeadroom = toHeadroom?.(stepMetrics)
	if (stepHeadroom && stepHeadroom.limitingShare >= NO_HEADROOM_LIMIT_SHARE) {
		return { ...stepMeasurements(stepMetrics), ...stepHeadroom, outcome: "stopped", reason: "headroom" }
	}
	return { ...stepMeasurements(stepMetrics), ...stepHeadroom, outcome: "succeeded" }
}

/**
 * Returns the field for the highest run of a limited measurement, or undefined for a count or a rate.
 */
export function toHighestRunMetricName(metricName: string): string | undefined {
	const isHeldToLimit = /(?:peakResidentBytes|PeakBytes|WallMs)$/i.test(metricName) && !metricName.startsWith("slot")
	return isHeldToLimit ? `highest${metricName.charAt(0).toUpperCase()}${metricName.slice(1)}` : undefined
}
