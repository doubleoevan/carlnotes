import { INSPECTABLE_FILE_SIZE_LIMIT_BYTES } from "@carlnotes/contracts/inspections"
import { isDotnetProject } from "@carlnotes/pipeline/inspections/dotnetManifestPaths"
import { INSPECTION_ARCHIVE_LIMITS } from "@carlnotes/pipeline/inspections/inspectionArchive"
import { isCsharpPath, isPhpPath } from "@carlnotes/pipeline/inspections/inspectionFileRules"
import {
	isCargoManifest,
	isComposerManifest,
	isJvmManifest,
	isJvmSourcePath,
	isRustPath,
} from "@carlnotes/pipeline/inspections/packageManifestPaths"
import { isGemManifest, isRubyPath } from "@carlnotes/pipeline/inspections/rubyFilePaths"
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

// a Rust crate root and a mod.rs declare their modules, so a repeated body would declare each module again
const RUST_DECLARING_PATH = /(?:^|\/)(?:src\/(?:lib|main)\.rs|src\/bin\/[^/]+\.rs|build\.rs|mod\.rs)$/
// a declaration of a module that another file holds, which any other Rust file may make too
const RUST_MODULE_DECLARATION = /^\s*(?:pub(?:\([^)]*\))?\s+)?mod\s+[\w#]+\s*;/m

// the line that ends the code of a Ruby file. the text below it is data
const RUBY_DATA_LINE = /^__END__\r?$/m

// check whether a module's body can be repeated in its file. a Python initializer, a Rust file that declares modules, a
// Ruby file that declares gems or holds data and a PHP file that opens with code and ends with HTML, or the reverse,
// stay as written
function isRepeatableModule(filePath: string, sourceText: string): boolean {
	// Repeat complete Swift declarations and keep both manifests and file-level imports once.
	if (filePath.endsWith(".swift")) {
		return !/(?:^|\/)Package(?:@swift-[^/]+)?\.swift$/.test(filePath)
	}
	if (filePath.endsWith(".py")) {
		return !filePath.endsWith("__init__.py")
	}

	// open a repeated PHP file in the mode that the copy before it ends in
	if (isPhpPath(filePath)) {
		const isPhpTagOpen = sourceText.lastIndexOf("<?") > sourceText.lastIndexOf("?>")
		return PHP_OPENING_TAG.test(sourceText) === isPhpTagOpen
	}

	// repeat Ruby code whole, because a file can open a class again
	if (isRubyPath(filePath)) {
		return !isGemManifest(filePath) && !RUBY_DATA_LINE.test(sourceText)
	}

	// repeat a Rust file that declares no module, and every Java, Kotlin and C# file below its header
	if (isRustPath(filePath)) {
		return !RUST_DECLARING_PATH.test(filePath) && !RUST_MODULE_DECLARATION.test(sourceText)
	}
	return isJvmSourcePath(filePath) || isCsharpPath(filePath)
}

// the file annotations, package and imports at the top of a Java or Kotlin file, with the comments between them. an
// annotation's list can close on a later line and an import can go on over indented lines
const JVM_FILE_HEADER =
	/^(?:(?:\s|\/\/.*\r?\n|\/\*(?:[^*]|\*(?!\/))*\*\/)*(?:@file:[^\r\n(]*(?:\([^)]*\))?|(?:package|import)\s.*(?:\r?\n[ \t]+\S.*)*).*\r?\n)*/

// the tag that opens a PHP file with code. an HTML page opens with text
const PHP_OPENING_TAG = /^(?:#!.*\r?\n)?<\?php/i
// the opening tag, `declare`, `namespace` and `use` at the top of a PHP file, with the comments between them. a `use`
// can name a group over several lines, and a `namespace` with a block belongs to the body
const PHP_FILE_HEADER =
	/^(?:#!.*\r?\n)?<\?php(?:(?:\s|\/\/.*\n|\/\*(?:[^*]|\*(?!\/))*\*\/)*(?:(?:declare|namespace)\b[^;{]*|use\b[^;{]*(?:\{[^}]*\}[ \t]*)?);[ \t]*\r?\n)*/i

// the usings and the file's namespace at the top of a C# file, with the comments and compiler directives between them. a
// `using` that opens a resource and a `namespace` with a block belong to the body
const CSHARP_FILE_HEADER =
	/^\uFEFF?(?:(?:\s|\/\/.*\n|#.*\n|\/\*(?:[^*]|\*(?!\/))*\*\/)*(?:extern\s+alias\s+\w+|(?:global\s+)?using\s+(?:static\s+)?[\w.:@]+(?:<[^;]*>)?\s*(?:=[^;]*)?|namespace\s+[\w.@]+\s*);.*\n)*/

// split a Java, Kotlin, PHP or C# file below its header, which a file holds once above its types. a Python, Rust or
// Ruby module and an HTML page repeat whole
function splitModule(path: string, sourceText: string): { fileHeader: string; fileBody: string } {
	const [, headerPattern] = FILE_HEADERS.find(([isLanguagePath]) => isLanguagePath(path)) ?? []
	const fileHeader = headerPattern?.exec(sourceText)?.[0] ?? ""
	return { fileHeader, fileBody: sourceText.slice(fileHeader.length) }
}

function vueTemplateRange(source: string): [number, number] {
	const templateTag = /<template(?:\s[^>]*)?>/i.exec(source)
	return [templateTag ? templateTag.index + templateTag[0].length : -1, source.lastIndexOf("</template>")]
}

// Keep Svelte scripts and styles outside the repeated markup.
function svelteMarkupRange(source: string): [number, number] {
	const scriptEndTag = source.lastIndexOf("</script>")
	const markupStart = scriptEndTag < 0 ? 0 : scriptEndTag + "</script>".length
	const styleStart = source.indexOf("<style", markupStart)
	return [source[markupStart] === "\n" ? markupStart + 1 : markupStart, styleStart < 0 ? source.length : styleStart]
}
// Repeat only the rendered region. Keep module and instance scripts, imports and styles once.
function scaleComponent(path: string, source: string): string {
	const isVueComponent = path.endsWith(".vue")
	const [markupStart, markupEnd] = isVueComponent ? vueTemplateRange(source) : svelteMarkupRange(source)
	if (markupStart < 0 || markupEnd <= markupStart) {
		return source
	}
	// Leave non-repeatable elements and uncommon block layouts intact.
	const markup = source.slice(markupStart, markupEnd)
	if (!markup.trim() || /<(?:script|style|svelte:(?:head|window|body|options|document))\b/i.test(markup)) {
		return source
	}
	// Fit extra copies inside the existing per-file limit.
	const bytesLeft = INSPECTABLE_FILE_SIZE_LIMIT_BYTES - Buffer.byteLength(source)
	const extraCopyCount = Math.min(15, Math.floor(bytesLeft / Buffer.byteLength(markup)))
	return extraCopyCount > 0
		? source.slice(0, markupEnd) + markup.repeat(extraCopyCount) + source.slice(markupEnd)
		: source
}

// the header that a file of each language holds once
const FILE_HEADERS: [isLanguagePath: (path: string) => boolean, headerPattern: RegExp][] = [
	[(path) => path.endsWith(".swift"), /^(?:import [^\n]+\n|\s*\n)*/],
	[isPhpPath, PHP_FILE_HEADER],
	[isJvmSourcePath, JVM_FILE_HEADER],
	[isCsharpPath, CSHARP_FILE_HEADER],
]

// Keep tiny Python, Rust, Java, Kotlin, PHP, C#, Ruby and Swift projects inside the archive's entry limit at 345 MB.
// Repeat complete module bodies within one file so the grammar still parses every operation.
function scaledModules(files: SnapshotFiles, targetBytes: number): SnapshotFiles {
	const { inspectableBytes } = measureSnapshotSize(files)
	const copies = Math.ceil(targetBytes / Math.max(1, inspectableBytes))
	if (copies * files.size <= INSPECTION_ARCHIVE_LIMITS.maxEntryCount) {
		return files
	}
	// Keep declarations and initializers once per project and preserve relative import paths.
	return new Map(
		[...files].map(([path, source]) => {
			if (/\.(vue|svelte)$/.test(path)) {
				return [path, scaleComponent(path, source)]
			}
			if (!source.trim() || !isRepeatableModule(path, source)) {
				// Keep a nonrepeatable module unchanged.
				return [path, source]
			}
			const { fileHeader, fileBody } = splitModule(path, source.endsWith("\n") ? source : `${source}\n`)
			const bodyRoomBytes = INSPECTABLE_FILE_SIZE_LIMIT_BYTES - Buffer.byteLength(fileHeader)
			// repeat at most 16 times and stay inside the size limit of one file
			const repetitionCount = Math.max(
				1,
				Math.min(16, Math.floor(bodyRoomBytes / Math.max(1, Buffer.byteLength(fileBody)))),
			)
			return [path, fileHeader + fileBody.repeat(repetitionCount)]
		}),
	)
}

type ScaledSourceFile = { path: string; sourceText: string; byteCount: number }

// find the files after the last copied file that sit in a crate or a workspace, the folder of a Cargo.toml.
// a tree with no Rust file has none, and so does a last copy that holds no file of a crate
function findUnfinishedCargoFiles(sourceFiles: ScaledSourceFile[], lastFileIndex: number): ScaledSourceFile[] {
	if (!sourceFiles.some((sourceFile) => isRustPath(sourceFile.path))) {
		return []
	}
	// list the folder of each Cargo.toml and check whether a file sits in one of the folders
	const manifestFolders = sourceFiles
		.filter((sourceFile) => isCargoManifest(sourceFile.path))
		.map((manifestFile) => manifestFile.path.slice(0, -"Cargo.toml".length))
	const isCargoFile = (sourceFile: ScaledSourceFile): boolean =>
		manifestFolders.some((manifestFolder) => sourceFile.path.startsWith(manifestFolder))
	// finish every crate if the last copy holds a file of one, because a crate may depend on another crate by path
	const hasCargoFile = sourceFiles.slice(0, lastFileIndex + 1).some(isCargoFile)
	return hasCargoFile ? sourceFiles.slice(lastFileIndex + 1).filter(isCargoFile) : []
}

// use complete files so a target never splits a character or a declaration
export function scaleSnapshot(snapshotFiles: SnapshotFiles, targetBytes: number, maxPaths = 1_000_000): SnapshotFiles {
	// reject a snapshot that cannot grow by repetition
	const sourceFiles: ScaledSourceFile[] = [...scaledModules(snapshotFiles, targetBytes)].map(
		([sourcePath, sourceText]) => ({ path: sourcePath, sourceText, byteCount: Buffer.byteLength(sourceText) }),
	)
	if (!sourceFiles.some((sourceFile) => sourceFile.byteCount)) {
		throw Error("Empty snapshot")
	}
	const scaledFiles: SnapshotFiles = new Map()

	// give each copied file its own path. bound parent allocation for pathological inputs like a single one-byte file
	function addCopiedFile(copyIndex: number, sourceFile: ScaledSourceFile): void {
		if (scaledFiles.size >= maxPaths) {
			throw new SyntheticPathLimitError("Too many synthetic paths")
		}
		scaledFiles.set(`copy-${copyIndex}/${sourceFile.path}`, sourceFile.sourceText)
	}

	// finish the last copy of a Maven, Gradle, Composer, .NET, Swift or Bundler project. a module can need the files of another
	// one
	const mustFinishLastCopy = sourceFiles.some(
		(sourceFile) =>
			[isJvmManifest, isComposerManifest, isDotnetProject, isGemManifest].some((isManifest) =>
				isManifest(sourceFile.path),
			) || /(?:\.swift|project\.(?:pbxproj|xcproj)|\.(?:vue|svelte))$/.test(sourceFile.path),
	)

	// add complete copies in input order until the target is reached
	let scaledBytes = 0
	for (let copyIndex = 0; scaledBytes < targetBytes; copyIndex++) {
		for (const sourceFile of sourceFiles) {
			// count each copied file's full size
			addCopiedFile(copyIndex, sourceFile)
			scaledBytes += sourceFile.byteCount

			// stop at the first complete file that reaches the target
			if (scaledBytes >= targetBytes && !mustFinishLastCopy) {
				break
			}
		}
	}

	// finish the crates of the last copy, so that the last copy resolves its own modules and path dependencies too.
	// each copy before the last one holds every source file
	const lastCopyIndex = Math.ceil(scaledFiles.size / sourceFiles.length) - 1
	const lastFileIndex = (scaledFiles.size - 1) % sourceFiles.length
	for (const sourceFile of findUnfinishedCargoFiles(sourceFiles, lastFileIndex)) {
		addCopiedFile(lastCopyIndex, sourceFile)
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
