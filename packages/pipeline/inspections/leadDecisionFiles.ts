// the files that the lead decisions of a pass depend on, stored once for all of them. most decisions of a Code Quality
// Inspection depend on the same guides, and a saved position holds every decision made so far

import type { InspectionLeadDecision, LeadDecisions } from "./inspectionLeads"

// every file with its content hash once, and every distinct list of files once, as ranges of positions among the files
export type LeadDecisionFiles = {
	files: [path: string, hash: string][]
	fileLists: [firstFilePosition: number, lastFilePosition: number][][]
}

// a finding pass or a read's evidence. both hold their lead decisions under the same key
type PassOrReadEvidence = { leadDecisions?: LeadDecisions }
type PackedPassOrReadEvidence<UnpackedPassOrReadEvidence> = UnpackedPassOrReadEvidence & {
	leadDecisionFiles?: LeadDecisionFiles
}

/**
 * Returns a copy to store, in which each lead decision names its file list by number.
 */
export function packLeadDecisions<UnpackedPassOrReadEvidence extends PassOrReadEvidence>(
	passOrReadEvidence: UnpackedPassOrReadEvidence,
): PackedPassOrReadEvidence<UnpackedPassOrReadEvidence> {
	if (!passOrReadEvidence.leadDecisions) {
		return passOrReadEvidence
	}

	// name the file list of each decision that depends on a file
	const { leadDecisionFiles, toFileListNumber } = createFileListIndex()
	const packedLeadDecisions = Object.entries(passOrReadEvidence.leadDecisions).map(([leadId, leadDecision]) => {
		const fileHashes = leadDecision.evidence.hashes
		if (Object.keys(fileHashes).length === 0) {
			return [leadId, leadDecision] as const
		}
		// keep the number in place of the hashes
		const packedEvidence = { ...leadDecision.evidence, hashes: {}, fileListNumber: toFileListNumber(fileHashes) }
		return [leadId, { ...leadDecision, evidence: packedEvidence }] as const
	})
	return { ...passOrReadEvidence, leadDecisions: Object.fromEntries(packedLeadDecisions), leadDecisionFiles }
}

/**
 * Restores each lead decision's files. A decision stored with its own files keeps them. A decision whose file list is
 * missing keeps its outcome, and the next Inspection asks again.
 */
export function unpackLeadDecisions<UnpackedPassOrReadEvidence extends PassOrReadEvidence>({
	leadDecisionFiles,
	...passOrReadEvidence
}: PackedPassOrReadEvidence<UnpackedPassOrReadEvidence>): UnpackedPassOrReadEvidence {
	const { leadDecisions } = passOrReadEvidence as PassOrReadEvidence
	if (!leadDecisions) {
		return passOrReadEvidence as unknown as UnpackedPassOrReadEvidence
	}

	// build each list once. the decisions that depend on the same files share it
	const fileHashesByListNumber = leadDecisionFiles?.fileLists.map((filePositionRanges) =>
		Object.fromEntries(
			filePositionRanges.flatMap(([firstFilePosition, lastFilePosition]) =>
				leadDecisionFiles.files.slice(firstFilePosition, lastFilePosition + 1),
			),
		),
	)

	// put the hashes back in place of the number
	const restoredLeadDecisions = Object.entries(leadDecisions).map(([leadId, leadDecision]) => {
		const { fileListNumber, ...packedEvidence } = leadDecision.evidence
		if (fileListNumber === undefined) {
			return [leadId, leadDecision] as const
		}
		// leave the hashes empty if the list is missing
		const hashes = fileHashesByListNumber?.[fileListNumber] ?? {}
		return [leadId, { ...leadDecision, evidence: { ...packedEvidence, hashes } }] as const
	})
	return {
		...passOrReadEvidence,
		leadDecisions: Object.fromEntries(restoredLeadDecisions),
	} as unknown as UnpackedPassOrReadEvidence
}

type FileHashes = InspectionLeadDecision["evidence"]["hashes"]

// number each file and each distinct list in the order that they first appear
function createFileListIndex(): {
	leadDecisionFiles: LeadDecisionFiles
	toFileListNumber: (fileHashes: FileHashes) => number
} {
	const leadDecisionFiles: LeadDecisionFiles = { files: [], fileLists: [] }
	const filePositionsByPath = new Map<string, Map<string, number>>()
	const fileListNumbersByKey = new Map<string, number>()
	// skip the files of a list that several decisions share
	const fileListNumbersByHashes = new Map<FileHashes, number>()

	// find a file's position, or add the file
	function toFilePosition([path, hash]: [string, string]): number {
		const filePositionsByHash = filePositionsByPath.get(path) ?? new Map<string, number>()
		filePositionsByPath.set(path, filePositionsByHash)

		// give a content that is new for this path the next position
		const filePosition = filePositionsByHash.get(hash) ?? leadDecisionFiles.files.length
		if (filePosition === leadDecisionFiles.files.length) {
			leadDecisionFiles.files.push([path, hash])
			filePositionsByHash.set(hash, filePosition)
		}
		return filePosition
	}

	// find a list's number, or add the list
	function toFileListNumber(fileHashes: FileHashes): number {
		const sharedFileListNumber = fileListNumbersByHashes.get(fileHashes)
		if (sharedFileListNumber !== undefined) {
			return sharedFileListNumber
		}

		// compare the list by its positions
		const filePositionRanges = toFilePositionRanges(Object.entries(fileHashes).map(toFilePosition))
		const fileListKey = JSON.stringify(filePositionRanges)
		const fileListNumber = fileListNumbersByKey.get(fileListKey) ?? leadDecisionFiles.fileLists.length
		if (fileListNumber === leadDecisionFiles.fileLists.length) {
			leadDecisionFiles.fileLists.push(filePositionRanges)
			fileListNumbersByKey.set(fileListKey, fileListNumber)
		}

		// remember the number for the next decision that shares the list
		fileListNumbersByHashes.set(fileHashes, fileListNumber)
		return fileListNumber
	}
	return { leadDecisionFiles, toFileListNumber }
}

// join consecutive positions into ranges. the order of a decision's files has no meaning
function toFilePositionRanges(filePositions: number[]): [number, number][] {
	const filePositionRanges: [number, number][] = []
	const sortedFilePositions = filePositions.toSorted((leftPosition, rightPosition) => leftPosition - rightPosition)
	for (const filePosition of sortedFilePositions) {
		// extend the last range
		const lastFilePositionRange = filePositionRanges.at(-1)
		if (lastFilePositionRange && filePosition === lastFilePositionRange[1] + 1) {
			lastFilePositionRange[1] = filePosition
			continue
		}
		// start a new range after a gap
		filePositionRanges.push([filePosition, filePosition])
	}
	return filePositionRanges
}
