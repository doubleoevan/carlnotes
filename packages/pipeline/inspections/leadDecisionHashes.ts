// the hashes of the files that a lead decision depends on. the next Inspection compares them with its own files, and asks
// the lead again if one of them changed
import { evidenceDigest } from "./inspectionFileNotes"
import type { AnalysisEvidence } from "./inspectionLeads"
import type { LinkedFilesJudgment } from "./inspectionLeadWindow"
import { readInspectionRulebook } from "./inspectionRulebook"

// the lines of a file that the judge's message shows, each with its number
type FileExcerpt = { path: string; partial: boolean; source: (string | number | undefined)[][] }

type AddLinkedFileHashesOptions = {
	judgment: LinkedFilesJudgment
	evidence: AnalysisEvidence
	// every linked file that the message shows or names
	linkedPaths: string[]
	fileExcerpts: FileExcerpt[]
	// each file's text as the judge can see it
	visibleFiles: Map<string, string>
}

/**
 * Adds the hash of the judged file and of every linked file, each only as far as the message shows it. A file with a
 * shown line counts whole, a guide counts up to its last shown line, and a file without a shown line counts by its
 * name.
 */
export function addLinkedFileHashes(options: AddLinkedFileHashesOptions): void {
	const { judgment, evidence, linkedPaths, fileExcerpts, visibleFiles } = options
	const judgedPath = judgment.group[0]?.path ?? ""
	const guidePaths = toGuidePaths(judgment)
	const shownExcerpts = fileExcerpts.filter((fileExcerpt) => fileExcerpt.source.length)
	const shownExcerptsByPath = new Map(shownExcerpts.map((fileExcerpt) => [fileExcerpt.path, fileExcerpt]))

	// hash what the message shows of each file
	for (const linkedPath of [judgedPath, ...linkedPaths]) {
		const fileText = visibleFiles.get(linkedPath) ?? ""
		const fileHash = judgment.files.get(linkedPath)?.hash
		const shownExcerpt = shownExcerptsByPath.get(linkedPath)
		const isShown = linkedPath === judgedPath || shownExcerpt !== undefined
		const linkedFileHash = guidePaths.has(linkedPath)
			? toGuideHash({ guideExcerpt: shownExcerpt, guideText: fileText, fileHash })
			: fileHash && (isShown ? fileHash : toFirstLinesHash(fileText, 0))

		// keep the hash that covers more lines, such as the one of a whole guide whose lines the judge asked for
		const decisionFileHash = evidence.hashes[linkedPath]
		if (linkedFileHash && hasUnreadLines({ linkedFileHash, decisionFileHash, fileText })) {
			evidence.hashes[linkedPath] = linkedFileHash
		}
	}
}

// list the guides of the judged file. a judged guide counts as a whole file, like every file of another Inspection kind
function toGuidePaths({ options, group }: AddLinkedFileHashesOptions["judgment"]): Set<string> {
	if (options.inspectionKind !== "quality") {
		return new Set()
	}

	// leave the judged file out
	const judgedPath = group[0]?.path
	const guidePaths = new Set(readInspectionRulebook(options.snapshotFiles, judgedPath).map((guide) => guide.path))
	guidePaths.delete(judgedPath ?? "")
	return guidePaths
}

type ToGuideHashOptions = { guideExcerpt: FileExcerpt | undefined; guideText: string; fileHash: string | undefined }

// hash a guide up to the last line that the message shows. the judge never saw a later line. a guide without a shown
// line has no hash
function toGuideHash({ guideExcerpt, guideText, fileHash }: ToGuideHashOptions): string | undefined {
	const lastShownLine = Number(guideExcerpt?.source.at(-1)?.[0] ?? 0)
	if (!lastShownLine) {
		return undefined
	}

	// hash a guide that is shown whole as a file, because the message would show an added line too
	return guideExcerpt?.partial ? toFirstLinesHash(guideText, lastShownLine) : fileHash
}

type HasChangedFileOptions = {
	decisionFileHashes: AnalysisEvidence["hashes"]
	// the text and the hash of each file in the new snapshot
	fileTexts: Map<string, string>
	fileHashes: Map<string, string>
}

/**
 * Checks whether a file that a decision depends on has changed or is gone. A guide that was shown in part counts up to
 * its last shown line, and a file that was only named never changes.
 */
export function hasChangedFile({ decisionFileHashes, fileTexts, fileHashes }: HasChangedFileOptions): boolean {
	return Object.entries(decisionFileHashes).some(([filePath, decisionFileHash]) => {
		// hash the same number of first lines again, or read the hash of the whole file. a deleted file has neither
		const [lineCount, linesDigest] = decisionFileHash.split(":")
		const fileText = fileTexts.get(filePath)
		const currentFileHash =
			linesDigest && fileText !== undefined ? toFirstLinesHash(fileText, Number(lineCount)) : fileHashes.get(filePath)
		return currentFileHash !== decisionFileHash
	})
}

type HasUnreadLinesOptions = {
	// the hash of a file that a request would show now, and the hash that an earlier decision has for it
	linkedFileHash: string
	decisionFileHash: string | undefined
	fileText: string
}

/**
 * Checks whether a request would show more lines of a file than an earlier decision depends on.
 */
export function hasUnreadLines({ linkedFileHash, decisionFileHash, fileText }: HasUnreadLinesOptions): boolean {
	const toLineCount = (fileHash: string): number =>
		fileHash.includes(":") ? Number.parseInt(fileHash, 10) : fileText.split("\n").length
	return !decisionFileHash || toLineCount(linkedFileHash) > toLineCount(decisionFileHash)
}

// hash the first lines of a file, and write their count before the hash. no hash of a whole file has this form
function toFirstLinesHash(fileText: string, lineCount: number): string {
	return `${lineCount}:${evidenceDigest(fileText.split("\n", lineCount))}`
}
