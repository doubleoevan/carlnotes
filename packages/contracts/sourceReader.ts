// the source reader's contract: the request, the result and the version of the static check rules.
// the crate in crates/source-reader writes the same shapes
import { z } from "zod"
import { inspectionKinds } from "./enums"
import { inspectionSubjects, performanceControlSubjects } from "./inspectionKinds"
import { packageEcosystems } from "./inspectionPackageChanges"
import { lineNumber, sourceReaderPackageManifest } from "./sourceReaderManifests"

// the version of the static check rules that the source reader embeds
export const SOURCE_READER_RULES_VERSION = 9

// the exit codes that say why the source reader ended with no result. any other exit is a crash
export const SOURCE_READER_EXIT_CODES = { invalidRequest: 2, timeLimit: 3, memoryLimit: 4 } as const

// what a declared symbol is in every language
const sourceReaderSymbolKinds = [
	"function",
	"method",
	"class",
	"module",
	"interface",
	"type",
	"enum",
	"variable",
	"struct",
	"trait",
	"impl",
] as const

// the languages that the source reader parses. any other language is named by its extension and read as lines
export const SYNTAX_LANGUAGES: readonly string[] = [
	"typescript",
	"tsx",
	"javascript",
	"go",
	"python",
	"rust",
	"java",
	"kotlin",
	"php",
	"csharp",
	"vue",
	"svelte",
	"ruby",
	"swift",
]

// why one file has no entry while the rest of the run continues
const sourceReaderUnreadReasons = ["parseTimeLimit", "parseFailure", "invalidText", "truncatedStream"] as const

// the files are read front to back from the snapshot path, where "-" is the rest of standard input after the request,
// and imports resolve against every selected path
export const sourceReaderRequest = z.strictObject({
	version: z.literal(1),
	rulesVersion: z.int().min(1),
	inspectionKind: z.enum(inspectionKinds),
	hintKinds: z.array(z.enum(inspectionKinds)).max(4).optional(),
	snapshotPath: z.string().min(1),
	paths: z.array(z.string()),
	// the C# files of the stream that the result does not name. the source reader takes only what they declare. a batch of
	// a split read sends them, and a whole read never does
	declarationPaths: z.array(z.string()).optional(),
	limits: z.strictObject({
		timeMs: z.int().min(1),
		memoryBytes: z.int().min(1),
		threads: z.int().min(1).max(16),
	}),
})
export type SourceReaderRequest = z.infer<typeof sourceReaderRequest>

// a declaration from startLine to endLine. startLine is absent if no comment or decorator leads the declaration
const sourceReaderSymbol = z.strictObject({
	name: z.string(),
	kind: z.enum(sourceReaderSymbolKinds),
	container: z.string().optional(),
	startLine: lineNumber.optional(),
	line: lineNumber,
	endLine: lineNumber,
	exported: z.boolean(),
})

// a call to a symbol that another selected file declares
const sourceReaderCall = z.strictObject({ name: z.string(), path: z.string(), line: lineNumber })

// Keep runtime script evidence separate from the ordinary repository map.
const scriptUses = z.strictObject({
	helpers: z.array(z.string()),
	handled: z.array(z.string()),
	receivers: z.array(z.tuple([z.string(), lineNumber, lineNumber])),
})
export type ScriptUses = z.infer<typeof scriptUses>

// one read file's repository map entry before its callers are known
const sourceReaderFile = z.strictObject({
	path: z.string(),
	hash: z.string().regex(/^[a-f0-9]{64}$/),
	bytes: z.int().min(0),
	lines: z.int().min(1),
	language: z.string().min(1),
	// what the file declares, imports and calls
	symbols: z.array(sourceReaderSymbol),
	references: z.array(z.string()),
	unresolved: z.array(z.string()),
	resolvedPackages: z.array(z.string()).optional(),
	swiftImports: z.array(z.string()).optional(),
	scriptUses: scriptUses.optional(),
	// a Rust file that names a crate which no declaration accounts for, or that includes build script output
	hasUnknownPackageUse: z.boolean().optional(),
	calls: z.array(sourceReaderCall),
	// Match producers and handlers in the current snapshot only.
	jobHandlers: z
		.array(z.strictObject({ path: z.string(), key: z.string().regex(/^[a-f0-9]{64}$/), exclusive: z.boolean() }))
		.optional(),
	submittedJobs: z.array(z.string().regex(/^[a-f0-9]{64}$/)).optional(),
	// the lines of the file's signals and what the file's settings control
	routes: z.array(lineNumber),
	jobs: z.array(lineNumber),
	queries: z.array(lineNumber),
	watchedQueues: z.array(z.string()).optional(),
	performanceControls: z.array(z.enum(performanceControlSubjects)).optional(),
})
export type SourceReaderFile = z.infer<typeof sourceReaderFile>

// a line that a rule found and what the rule saw
const sourceReaderCandidate = z.strictObject({
	subject: z.enum(inspectionSubjects),
	path: z.string(),
	line: lineNumber,
	checkName: z.string().min(1),
	checkObservation: z.string().optional(),
	// the first query of the method that a call in a loop runs
	queryPath: z.string().optional(),
	queryLine: lineNumber.optional(),
	// the value of a Security check comes straight from a request
	hasRequestData: z.boolean().optional(),
})
export type SourceReaderCandidate = z.infer<typeof sourceReaderCandidate>

// one use of an imported package and how many calls share the use's line
const sourceReaderPackageCallSite = z.strictObject({
	ecosystem: z.enum(packageEcosystems),
	// the package as the code imports it. a use in Java, Kotlin or PHP code has the full name of its class or function, and
	// a use in C# or Ruby code has every package that ships the used name, with a space between two. the packages of NuGet
	// are in lower case
	packageName: z.string().min(1),
	subpath: z.string().optional(),
	filePath: z.string(),
	symbolName: z.string(),
	line: lineNumber,
	api: z.string(),
	simpleFetch: z.boolean().optional(),
	callsOnLine: z.int().min(1),
	// Restore repeated calls at their original position within this file.
	additionalLines: z.array(z.tuple([z.int().nonnegative(), lineNumber])).optional(),
})
export type SourceReaderPackageCallSite = z.infer<typeof sourceReaderPackageCallSite>

// everything one run found
export const sourceReaderResult = z.strictObject({
	version: z.literal(1),
	rulesVersion: z.int().min(1),
	files: z.array(sourceReaderFile),
	candidates: z.array(sourceReaderCandidate),
	localHints: z.array(z.tuple([z.enum(inspectionKinds), sourceReaderCandidate])).optional(),
	packageCallSites: z.array(sourceReaderPackageCallSite),
	// a package that a file loads in a way that no call site can show
	incompletePackages: z.array(
		z.strictObject({ ecosystem: z.enum(packageEcosystems), packageName: z.string(), filePath: z.string() }),
	),
	packageManifests: z.array(sourceReaderPackageManifest),
	unreadPaths: z.array(z.strictObject({ path: z.string(), reason: z.enum(sourceReaderUnreadReasons) })),
	// the highest resident memory of the source reader's own process
	peakResidentBytes: z.int().min(0),
})
export type SourceReaderResult = z.infer<typeof sourceReaderResult>

/**
 * Checks whether the source reader reads a language as syntax. A file read as syntax has symbols with exact lines.
 */
export function isSyntaxLanguage(language: string): boolean {
	return SYNTAX_LANGUAGES.includes(language)
}
