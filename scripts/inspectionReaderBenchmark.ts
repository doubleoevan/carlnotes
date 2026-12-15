import { ReaderLimitError } from "@carlnotes/pipeline/inspections/inspectionSourceReader"

const BYTES_PER_MB = 1_000_000
type SnapshotFiles = Map<string, string>
type ReaderMeasurements = Record<string, number>
type MeasureRead = (snapshotFiles: SnapshotFiles, readMetrics: ReaderMeasurements) => Promise<void>

// separate the snapshot builder's safety cap from a reader failure
class SyntheticPathLimitError extends Error {}

// distinguish the boundary step from completed samples in both reports
type ScaledReadStep = Record<string, string | number | null> &
	({ outcome: "succeeded" } | { outcome: "stopped"; reason: ReaderLimitError["reason"] | "pathLimit" })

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

// use complete files so a target never splits a character or a declaration
export function scaleSnapshot(snapshotFiles: SnapshotFiles, targetBytes: number, maxPaths = 1_000_000): SnapshotFiles {
	// reject a snapshot that cannot grow by repetition
	const sourceFiles = [...snapshotFiles].map(([sourcePath, sourceText]) => ({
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
		const medianValue = median(readSamples.flatMap((sampleMetrics) => sampleMetrics[metricName] ?? []))

		// retain measured zeros and omit missing values
		if (medianValue !== null) {
			readMetrics[metricName] = medianValue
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
	maxPaths?: number,
): Promise<{ steps: ScaledReadStep[]; largestCompletedBytes: number }> {
	// start each trial from the original files
	const scaledSteps: ScaledReadStep[] = []
	let largestCompletedBytes = 0

	// increase the target by the same number of bytes each time
	for (let targetBytes = stepBytes; ; targetBytes += stepBytes) {
		const stepMetrics: ReaderMeasurements = { targetBytes }
		try {
			const scaledFiles = scaleSnapshot(snapshotFiles, targetBytes, maxPaths)
			await measureReads(scaledFiles, runCount, measureRead, stepMetrics)
		} catch (scalingError) {
			// propagate errors unrelated to the snapshot or reader limits
			if (!(scalingError instanceof ReaderLimitError || scalingError instanceof SyntheticPathLimitError)) {
				throw scalingError
			}

			// keep the interrupted step alongside completed reads
			scaledSteps.push({
				...stepMeasurements(stepMetrics),
				outcome: "stopped",
				reason: scalingError instanceof SyntheticPathLimitError ? "pathLimit" : scalingError.reason,
			})
			return { steps: scaledSteps, largestCompletedBytes }
		}
		scaledSteps.push({ ...stepMeasurements(stepMetrics), outcome: "succeeded" })
		largestCompletedBytes = stepMetrics.inspectableBytes ?? 0
	}
}
