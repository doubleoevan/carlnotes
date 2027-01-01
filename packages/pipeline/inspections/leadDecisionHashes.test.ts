// the files that a verdict depends on, each only as far as the judge was shown it: a file whole, a guide up to its last
// shown line, and a file without a shown line by its name
import { expect, test } from "bun:test"
import { canCarryDecision } from "./dueInspectionLeads"
import { toFreshInspectionFindingPass } from "./inspectionCheckpoint"
import { evidenceDigest } from "./inspectionFileNotes"
import type { AnalysisEvidence, LocatedLead } from "./inspectionLeads"
import type { LineRange } from "./inspectionLeadVerdicts"
import { leadJudgmentMessage } from "./inspectionLeadWindow"
import { toTestSourceRead, toTestSourceReaderFile } from "./sourceReadTestFixtures"

// an order file with its prices, a short guide beside it, and long guides that don't all fit in one message. each long
// guide starts with a secret
const ORDER_PATH = "src/orders.ts"
const PRICE_PATH = "src/prices.ts"
const SHORT_GUIDE_PATH = "src/AGENTS.md"
const LONG_GUIDE_PATHS = Array.from({ length: 30 }, (_, i) => `.agents/skills/rules/references/rule${10 + i}.md`)
const LONG_GUIDE_LINES = Array.from({ length: 60 }, (_, i) =>
	i ? `Rule ${i}: ${"name the noun ".repeat(4)}` : "Token: abc123",
)
const SNAPSHOT_FILES = new Map([
	[ORDER_PATH, "export const orders = []"],
	[PRICE_PATH, "export const prices = []"],
	[SHORT_GUIDE_PATH, "# Orders\nKeep each order in one file."],
	...LONG_GUIDE_PATHS.map((guidePath) => [guidePath, LONG_GUIDE_LINES.join("\n")] as const),
])

// a verdict about a file, the last line of each file that its message showed, and the files that it only named
type JudgedFile = { evidence: AnalysisEvidence; lastShownLines: Map<string, number>; otherPaths: string[] }

// write the judge's message about one Code Quality lead, with the lines that an earlier answer asked for
function judgeFile(judgedPath: string, requestedLines?: LineRange[]): JudgedFile {
	const sourceRead = toTestSourceRead({
		files: [...SNAPSHOT_FILES].map(([path, text]) => toTestSourceReaderFile(path, { lines: text.split("\n").length })),
	})
	const lead: LocatedLead = {
		id: "primary",
		path: judgedPath,
		kind: "quality",
		subject: "structure",
		findingType: "mixedResponsibilities",
		line: 1,
		symbol: "<module>",
		reason: "Check the file",
		strength: "weak",
		priority: 0,
		context: [PRICE_PATH],
	}

	// let the judge see every file of the snapshot without its secrets
	const maskedFiles = toMaskedFiles(SNAPSHOT_FILES)
	const evidence: AnalysisEvidence = { seen: [], queries: [], hashes: {} }
	const judgment = {
		group: [lead],
		notes: new Map(),
		files: new Map(
			sourceRead.map.files.map((mapFile) => [mapFile.path, { ...mapFile, hash: toFileHash(mapFile.path) }]),
		),
		system: "",
		options: {
			pass: toFreshInspectionFindingPass(10),
			sourceRead,
			snapshotFiles: SNAPSHOT_FILES,
			modelFiles: maskedFiles,
			inspectionKind: "quality" as const,
			modulePaths: null,
			context: { pages: [], releases: [], costDollars: 0 },
			savePass: async () => {},
		},
	}

	// write the message, and parse its one line of JSON
	const message = leadJudgmentMessage(judgment, [[lead]], maskedFiles, evidence, requestedLines)
	const { neighbors, otherPaths } = JSON.parse(message.split("\n").find((line) => line.startsWith("{")) ?? "")

	// keep the files with a shown line
	const shownFiles = (neighbors as { path: string; source: [number, string][] }[]).filter(({ source }) => source.length)
	const lastShownLines = new Map(shownFiles.map(({ path, source }) => [path, source.at(-1)?.[0] ?? 0]))
	return { evidence, lastShownLines, otherPaths }
}

// hide the secret as the judge's files do
function toMaskedFiles(files: Map<string, string>): Map<string, string> {
	return new Map([...files].map(([path, text]) => [path, text.replace("abc123", "[REDACTED]")] as const))
}

// hash a file as the source reader does, from its text alone
function toFileHash(path: string, files = SNAPSHOT_FILES): string {
	return evidenceDigest(files.get(path) ?? null)
}

// check whether the next Inspection can keep a verdict after one file changed. a file without a text is deleted
function canKeepVerdict({ evidence }: JudgedFile, changedFile: { path: string; text?: string }): boolean {
	const changedFiles = new Map(SNAPSHOT_FILES)
	changedFiles.delete(changedFile.path)
	if (changedFile.text !== undefined) {
		changedFiles.set(changedFile.path, changedFile.text)
	}

	// compare the verdict with the changed files
	const changedHashes = new Map(changedFiles.keys().map((path) => [path, toFileHash(path, changedFiles)]))
	const maskedFiles = toMaskedFiles(changedFiles)
	return canCarryDecision({ outcome: "rejected", reason: "One concern", evidence }, maskedFiles, changedHashes)
}

// change one line of a long guide
function toChangedGuide(path: string, changedLine: number): { path: string; text: string } {
	return { path, text: LONG_GUIDE_LINES.with(changedLine - 1, "Name the verb.").join("\n") }
}

test("a changed guide asks for a new verdict only if the judge was shown the changed lines", () => {
	const judgedFile = judgeFile(ORDER_PATH)
	const shownPaths = [...judgedFile.lastShownLines.keys()]
	const shownGuidePath = shownPaths.find((path) => LONG_GUIDE_PATHS.includes(path)) ?? ""
	const omittedGuidePath = judgedFile.otherPaths.find((path) => LONG_GUIDE_PATHS.includes(path)) ?? ""
	const lastShownLine = judgedFile.lastShownLines.get(shownGuidePath) ?? 0
	expect(lastShownLine).toBeGreaterThan(20)
	expect(lastShownLine).toBeLessThan(LONG_GUIDE_LINES.length)

	// change a shown line, the next line, and a guide of which the judge got no line
	expect(canKeepVerdict(judgedFile, toChangedGuide(shownGuidePath, lastShownLine))).toBe(false)
	expect(canKeepVerdict(judgedFile, toChangedGuide(shownGuidePath, lastShownLine + 1))).toBe(true)
	expect(canKeepVerdict(judgedFile, toChangedGuide(omittedGuidePath, 1))).toBe(true)
})

test("a file that the judge got by name asks for a new verdict only once it is gone", () => {
	const judgedFile = judgeFile(ORDER_PATH)
	const shownPaths = [...judgedFile.lastShownLines.keys()]
	expect(judgedFile.otherPaths).toContain(PRICE_PATH)
	expect(Object.keys(judgedFile.evidence.hashes).sort()).toEqual([ORDER_PATH, PRICE_PATH, ...shownPaths].sort())

	// change the file that was named, delete it, and change the judged file
	expect(canKeepVerdict(judgedFile, { path: PRICE_PATH, text: "export const prices = [1]" })).toBe(true)
	expect(canKeepVerdict(judgedFile, { path: PRICE_PATH })).toBe(false)
	expect(canKeepVerdict(judgedFile, { path: ORDER_PATH, text: "export const orders = [1]" })).toBe(false)

	// count the file whole once the judge has asked for its lines
	const requestedLines = [{ path: PRICE_PATH, startLine: 1, endLine: 1 }]
	const changedPrices = { path: PRICE_PATH, text: "export const prices = [1]" }
	expect(canKeepVerdict(judgeFile(ORDER_PATH, requestedLines), changedPrices)).toBe(false)
})

test("a guide that the judge was shown whole asks for a new verdict after every change", () => {
	const judgedFile = judgeFile(ORDER_PATH)
	expect(judgedFile.evidence.hashes[SHORT_GUIDE_PATH]).toBe(toFileHash(SHORT_GUIDE_PATH))

	// add a line at the end
	const longerGuideText = `${SNAPSHOT_FILES.get(SHORT_GUIDE_PATH)}\nAdd a test.`
	expect(canKeepVerdict(judgedFile, { path: SHORT_GUIDE_PATH, text: longerGuideText })).toBe(false)
})

test("a guide that the judge asked for, and a judged guide, count as whole files", () => {
	const shownGuidePath = LONG_GUIDE_PATHS[0] ?? ""
	const requestedLines = [{ path: shownGuidePath, startLine: 40, endLine: 44 }]
	const changedGuide = toChangedGuide(shownGuidePath, 60)
	expect(canKeepVerdict(judgeFile(ORDER_PATH, requestedLines), changedGuide)).toBe(false)
	expect(canKeepVerdict(judgeFile(shownGuidePath), changedGuide)).toBe(false)
})

test("code that compares every stored hash with a file hash asks the lead again", () => {
	// a rollback runs such code. it finds no file hash in the form of a guide's first lines
	const decisionFileHashes = Object.values(judgeFile(ORDER_PATH).evidence.hashes)
	const firstLinesHashes = decisionFileHashes.filter((fileHash) => fileHash.includes(":"))
	expect(firstLinesHashes.length).toBeGreaterThan(0)
	expect(firstLinesHashes.every((fileHash) => !/^[a-f0-9]{64}$/.test(fileHash))).toBe(true)
})
