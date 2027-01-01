// the hashes of the files that a lead decision depends on. the next Inspection compares them with its own files, and asks
// the lead again if one of them changed
import { evidenceDigest } from "./inspectionFileNotes"
import type { AnalysisEvidence } from "./inspectionLeads"
import type { Judgment } from "./inspectionLeadWindow"
import { readInspectionRulebook } from "./inspectionRulebook"

// the lines of a file that the judge's message shows, each with its number
type FileExcerpt = { path: string; partial: boolean; source: (string | number | undefined)[][] }

type AddLinkedFileHashesOptions = {
	judgment: Pick<Judgment, "options" | "group" | "files">
	evidence: AnalysisEvidence
	// the judged file and every file that is linked to it
	linkedPaths: string[]
	fileExcerpts: FileExcerpt[]
	// each file's text as the judge can see it
	visibleFiles: Map<string, string>
}

/**
 * Adds the hash of every linked file, even if the message shows no line of it. A guide counts only as far as the message
 * shows it.
 */
export function addLinkedFileHashes(options: AddLinkedFileHashesOptions): void {
	const { judgment, evidence, linkedPaths, fileExcerpts, visibleFiles } = options
	const guidePaths = toGuidePaths(judgment)
	const fileExcerptsByPath = new Map(fileExcerpts.map((fileExcerpt) => [fileExcerpt.path, fileExcerpt]))
	for (const linkedPath of linkedPaths) {
		const fileHash = judgment.files.get(linkedPath)?.hash
		const dependencyHash = guidePaths.has(linkedPath)
			? toGuideHash({
					guideExcerpt: fileExcerptsByPath.get(linkedPath),
					guideText: visibleFiles.get(linkedPath) ?? "",
					fileHash,
				})
			: fileHash

		// keep the hash of the whole guide if the judge asked for its lines
		if (dependencyHash) {
			evidence.hashes[linkedPath] ??= dependencyHash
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
 * Checks whether a file that a decision depends on has changed. A guide that was shown in part counts up to its last
 * shown line.
 */
export function hasChangedFile({ decisionFileHashes, fileTexts, fileHashes }: HasChangedFileOptions): boolean {
	return Object.entries(decisionFileHashes).some(([filePath, decisionFileHash]) => {
		// hash the same number of first lines again, or read the hash of the whole file
		const [lineCount, linesDigest] = decisionFileHash.split(":")
		const currentFileHash = linesDigest
			? toFirstLinesHash(fileTexts.get(filePath) ?? "", Number(lineCount))
			: fileHashes.get(filePath)
		return currentFileHash !== decisionFileHash
	})
}

// hash the first lines of a guide, and write their count before the hash. no hash of a whole file has this form
function toFirstLinesHash(guideText: string, lineCount: number): string {
	return `${lineCount}:${evidenceDigest(guideText.split("\n", lineCount))}`
}
