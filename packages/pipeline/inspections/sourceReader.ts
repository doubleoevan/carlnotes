// run the source reader, the Rust binary in crates/source-reader that reads source code as syntax.
// the module covers the snapshot stream that the binary reads, the binary's request and the meaning of its exit codes
import type { InspectionKind } from "@carlnotes/contracts/enums"
import {
	SOURCE_READER_EXIT_CODES,
	SOURCE_READER_RULES_VERSION,
	type SourceReaderRequest,
	type SourceReaderResult,
} from "@carlnotes/contracts/sourceReader"
import { sourceReaderPath } from "@carlnotes/server/inspectionSettings"
import { COMPONENT_PATH_PATTERN, COMPONENT_SETTINGS_PATTERN } from "./componentFiles"
import { listComposerLoadedFiles } from "./composerLoadedFiles"
import { isCsharpPath } from "./inspectionFileRules"
import { isGemManifest } from "./rubyFilePaths"

// the binary that cargo builds, at the same path in the repository and in the image
const BUILT_SOURCE_READER_URL = new URL("../../../crates/source-reader/target/release/source-reader", import.meta.url)

// how many files the binary parses at once
const SOURCE_READER_THREADS = 2

// the snapshot path that names the rest of standard input
const STANDARD_INPUT_PATH = "-"

// the files that imports and the names of packages resolve against, beside the files that declare gems. these files lead
// every stream. a bundler's settings hold import aliases
const RESOLVER_MANIFEST_PATTERN =
	/(?:^|\/)(?:Package(?:@swift-[^/]+)?\.swift|project\.(?:pbxproj|xcproj)|[Pp]ackages\.config|package\.json|pnpm-workspace\.yaml|tsconfig[^/]*\.json|go\.mod|go\.work|pyproject\.toml|__init__\.py|Cargo\.toml|composer\.json|pom\.xml|(?:settings|build)\.gradle(?:\.kts)?|[^/]+\.(?:csproj|props|targets|projitems|slnx?)|config\/application\.rb|config\/initializers\/[^/]*(?:zeitwerk|autoload)[^/]*\.rb)$/

// the files that can name a type of a C# file: C# code, and the pages and windows of .NET
const CSHARP_TYPE_USER_PATTERN = /\.(?:ascx|aspx|axaml|cs|cshtml|master|razor|xaml)$/i

// the share of each limit that the binary keeps, so that it stops on its own and the reader child reads its exit
const BINARY_LIMIT_SHARE = 0.9

// how long a reader child may run and how much memory its process tree may use before the child is stopped
export const READER_TIME_LIMIT_MS = 90_000
export const READER_MEMORY_LIMIT_BYTES = 768 * 1024 * 1024

// a run has the inspection kind whose rules the run uses, every selected path, the files of other batches that the run
// reads for their declared names alone, and the run's limits
type SourceReaderRun = {
	inspectionKind: InspectionKind
	hintKinds?: InspectionKind[]
	paths: string[]
	declarationPaths?: string[]
	timeLimitMs: number
	memoryLimitBytes: number
}

// Use a null exit code when the reader could not start.
export type SourceReaderReply = { exitCode: number | null; errorText: string }

/**
 * Describes a read that passed a limit, was killed or crashed. A smaller batch of files can still succeed.
 */
export class ReaderLimitError extends Error {
	constructor(readonly reason: "time" | "memory" | "output" | "killed" | "crash") {
		super(reason === "time" ? "Reader timed out" : "Reader stopped")
	}
}

/**
 * Describes a binary that is missing, rejects its request or cannot read a one-line file. Every batch would fail the
 * same way. Nothing is split.
 */
export class SourceReaderSetupError extends Error {}

/**
 * Returns the path of the source reader's binary.
 */
export function toSourceReaderPath(): string {
	return sourceReaderPath() ?? Bun.fileURLToPath(BUILT_SOURCE_READER_URL)
}

/**
 * Returns the request for one run. The run's imports resolve against every selected path.
 */
export function toSourceReaderRequest({
	inspectionKind,
	hintKinds,
	paths,
	declarationPaths = [],
	timeLimitMs,
	memoryLimitBytes,
}: SourceReaderRun): SourceReaderRequest {
	// the caller's limits, and the versions and the stream that every run has
	return {
		version: 1,
		rulesVersion: SOURCE_READER_RULES_VERSION,
		inspectionKind,
		...(hintKinds && { hintKinds }),
		snapshotPath: STANDARD_INPUT_PATH,
		paths,
		...(declarationPaths.length > 0 && { declarationPaths }),
		limits: {
			timeMs: Math.floor(timeLimitMs * BINARY_LIMIT_SHARE),
			memoryBytes: Math.floor(memoryLimitBytes * BINARY_LIMIT_SHARE),
			threads: SOURCE_READER_THREADS,
		},
	}
}

/**
 * Lists supporting files for resolving implicit calls after a split.
 */
export function listComponentSupportFiles(
	batchFiles: ReadonlyMap<string, string>,
	selectedFiles: ReadonlyMap<string, string>,
): Map<string, string> {
	const supportFiles = new Map<string, string>()
	// Skip whole reads and batches that contain metadata alone.
	if (
		batchFiles.size === selectedFiles.size ||
		!batchFiles.keys().some((path) => !isResolverManifestPath(path) && /\.(?:[cm]?[jt]sx?|vue|svelte)$/.test(path)) ||
		!selectedFiles.keys().some((path) => COMPONENT_PATH_PATTERN.test(path))
	) {
		return supportFiles
	}
	// Limit optional companions to keep a failed read recoverable.
	let remainingBytes = 2 * 1024 * 1024
	for (const [path, source] of selectedFiles) {
		if (batchFiles.has(path) || isResolverManifestPath(path)) {
			continue
		}
		// Use the same Rust resolver for star exports, registrations and requests behind a row.
		if (
			!COMPONENT_PATH_PATTERN.test(path) &&
			!(/\.[cm]?[jt]sx?$/.test(path) && /\bexport\b|\.component\s*\(/.test(source))
		) {
			continue
		}
		// Bound both source bytes and path count.
		remainingBytes -= Buffer.byteLength(source)
		if (remainingBytes < 0 || supportFiles.size >= 1024) {
			return new Map()
		}
		supportFiles.set(path, source)
	}
	return supportFiles
}

/**
 * Returns the files that one run reads. Every manifest of the selection leads. The files that Composer loads for every
 * request and the batch's other files follow.
 */
export function toStreamFiles(
	batchFiles: Map<string, string>,
	selectedFiles: Map<string, string>,
): Map<string, string> {
	const manifestFiles = [...selectedFiles].filter(([filePath]) => isResolverManifestPath(filePath))
	return new Map([...manifestFiles, ...listComposerLoadedFiles(selectedFiles), ...batchFiles])
}

/**
 * Returns the C# files of the other batches. C# code and a page name no file that they use, so the reader needs the
 * types that these files declare. It finds the types without a parse. A batch with neither needs none, and a read that
 * is not split has none.
 */
export function toDeclarationFiles(
	batchFiles: Map<string, string>,
	selectedFiles: Map<string, string>,
): Map<string, string> {
	// Send only declarations needed by languages in this batch.
	const needsCsharp = batchFiles.keys().some((path) => CSHARP_TYPE_USER_PATTERN.test(path))
	const needsSwift = batchFiles.keys().some((path) => path.endsWith(".swift"))
	if (!needsCsharp && !needsSwift) {
		return new Map()
	}
	// Include declarations from the other batches in this project.
	return new Map(
		[...selectedFiles].filter(
			([path]) =>
				!batchFiles.has(path) &&
				((needsCsharp && isCsharpPath(path)) ||
					(needsSwift && path.endsWith(".swift") && !isResolverManifestPath(path))),
		),
	)
}

/**
 * Checks whether imports resolve against the file. Every run streams such a file first.
 */
export function isResolverManifestPath(filePath: string): boolean {
	return (
		RESOLVER_MANIFEST_PATTERN.test(filePath) || COMPONENT_SETTINGS_PATTERN.test(filePath) || isGemManifest(filePath)
	)
}

/**
 * Returns the request as the first line of the binary's standard input.
 */
export function toRequestLine(readerRequest: SourceReaderRequest): Uint8Array {
	return Buffer.from(`${JSON.stringify(readerRequest)}\n`)
}

/**
 * Returns the result of a finished run or throws the error that the run's exit code stands for.
 */
export function toSourceReaderResult(
	{ exitCode, errorText }: SourceReaderReply,
	outputText: string,
): SourceReaderResult {
	if (exitCode === null || exitCode === SOURCE_READER_EXIT_CODES.invalidRequest) {
		throw new SourceReaderSetupError(`Source reader cannot run: ${errorText}`)
	}
	if (exitCode === SOURCE_READER_EXIT_CODES.timeLimit) {
		throw new ReaderLimitError("time")
	}

	// the memory limit's exit code is reported as memory. any other exit with no result is a crash
	if (exitCode !== 0) {
		throw new ReaderLimitError(exitCode === SOURCE_READER_EXIT_CODES.memoryLimit ? "memory" : "crash")
	}
	// Expand compressed Python calls after checking the reader exit.
	const result: SourceReaderResult = JSON.parse(outputText)
	if (result.packageCallSites?.some((site) => site.additionalLines?.length)) {
		restorePackageCalls(result)
	}
	return result
}

// Expand repeated calls only in the parent, after the bounded reader process has exited.
function restorePackageCalls(result: SourceReaderResult): void {
	const sites = result.packageCallSites
	const restored: typeof sites = []
	let path: string | undefined
	let start = 0
	let index = 0
	for (const site of sites) {
		// Preserve the original order, including nested calls on a single line.
		if (path !== site.filePath) {
			path = site.filePath
			start = restored.length
			index = start
		}
		// Advance past slots already occupied by repeated calls.
		while (restored[index]) {
			index++
		}
		if (!site.additionalLines) {
			restored[index++] = site
			continue
		}
		// Keep the public result identical to a reader that sent one row per use.
		const { additionalLines, ...first } = site
		restored[index++] = first
		for (const [offset, line] of additionalLines) {
			restored[start + offset] = { ...first, line }
		}
	}
	result.packageCallSites = restored
}

/**
 * Throws an error unless the binary starts and embeds the rules version that this code expects.
 */
export function checkSourceReader(): void {
	const { stdout } = Bun.spawnSync([toSourceReaderPath(), "--version"], { env: {} })
	const versionText = stdout.toString().trim()
	if (!versionText.endsWith(` rules ${SOURCE_READER_RULES_VERSION}`)) {
		throw new SourceReaderSetupError(
			`Source reader has rules version "${versionText}", not ${SOURCE_READER_RULES_VERSION}`,
		)
	}
}
