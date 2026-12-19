// a test double of the source reader's binary. the double fails in the way that a file's name asks for
import { createHash } from "node:crypto"
import {
	SOURCE_READER_EXIT_CODES,
	SOURCE_READER_RULES_VERSION,
	type SourceReaderFile,
	type SourceReaderResult,
} from "@carlnotes/contracts/sourceReader"
import { readSnapshotStream } from "./snapshotStream"

// the exits that a file of the stream causes
const EXIT_CODES_BY_PATH: Record<string, number> = {
	"time.ts": SOURCE_READER_EXIT_CODES.timeLimit,
	"memory.ts": SOURCE_READER_EXIT_CODES.memoryLimit,
	"refused.ts": SOURCE_READER_EXIT_CODES.invalidRequest,
}

// read the files after the request's line. a stream with "crash.ts" kills this process
const standardInput = Buffer.from(await Bun.stdin.bytes())
const snapshotFrames = new Blob([standardInput.subarray(standardInput.indexOf("\n") + 1)]).stream()
const snapshotFiles = new Map(await Array.fromAsync(readSnapshotStream(snapshotFrames)))
if (snapshotFiles.has("crash.ts")) {
	process.kill(process.pid, "SIGKILL")
	await Bun.sleep(10_000)
}

// end with the exit code that a file's name asks for
for (const [filePath, exitCode] of Object.entries(EXIT_CODES_BY_PATH)) {
	if (snapshotFiles.has(filePath)) {
		console.error(JSON.stringify({ error: filePath }))
		process.exit(exitCode)
	}
}

// write the result. every file but "unread.ts" has an entry and the text of "unread.ts" names the unread paths.
// a stream with "missing.ts" has no entry at all
const unreadPaths = snapshotFiles.get("unread.ts")?.split(",") ?? []
const files = [...snapshotFiles].flatMap(([filePath, fileText]) =>
	filePath === "unread.ts" ? [] : [toSourceFile(filePath, fileText)],
)
const readerResult: SourceReaderResult = {
	version: 1,
	rulesVersion: SOURCE_READER_RULES_VERSION,
	files: snapshotFiles.has("missing.ts") ? [] : files,
	candidates: [],
	packageCallSites: [],
	incompletePackages: [],
	packageManifests: [],
	unreadPaths: unreadPaths.map((path) => ({ path, reason: "parseFailure" })),
	peakResidentBytes: 1,
}
process.stdout.write(JSON.stringify(readerResult))

// an entry with no syntax, and no hash for "incomplete.ts"
function toSourceFile(filePath: string, fileText: string): SourceReaderFile {
	return {
		path: filePath,
		hash: filePath === "incomplete.ts" ? "" : createHash("sha256").update(fileText).digest("hex"),
		bytes: Buffer.byteLength(fileText),
		lines: fileText.split("\n").length,
		language: "typescript",
		symbols: [],
		references: [],
		unresolved: [],
		calls: [],
		routes: [],
		jobs: [],
		queries: [],
	}
}
