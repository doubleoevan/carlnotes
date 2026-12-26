// the Security static checks. the source reader finds the calls to known sinks with a value that is not constant.
// the checks add the secret-shaped values in any file. each call and value is an InspectionFindingCandidate
import type { InspectionSubject } from "@carlnotes/contracts/inspections"
import type { SourceReaderCandidate } from "@carlnotes/contracts/sourceReader"
import { isInspectionSupportPath } from "./inspectionFilePriority"
import {
	type InspectionFindingCandidate,
	MAX_PROMPT_CANDIDATES,
	MAX_SUBJECT_CANDIDATES,
	takeCandidatesInTurns,
	toFileCheckName,
} from "./inspectionStaticChecks"
import { findSecretValues, toRedactedSecret } from "./secretValues"
import type { SnapshotFileSource } from "./snapshotStream"

type SecurityInspectionFindingCandidate = InspectionFindingCandidate<"security">

// past this many secret-shaped values the checks pick the ones to keep and read on
const MAX_SECRET_CANDIDATES = 2 * MAX_SUBJECT_CANDIDATES

// beside the pinned files the Security checks take the sink calls that the source reader found in those files
export type SecurityStaticChecksRequest = { sourceCandidates: SourceReaderCandidate[] }

/**
 * Returns the Security candidates of the pinned files by subject: sink calls with a value that is not constant, and
 * secret-shaped values.
 */
export async function runSecurityStaticChecks(
	{ sourceCandidates }: SecurityStaticChecksRequest,
	files: SnapshotFileSource,
): Promise<SecurityInspectionFindingCandidate[]> {
	const sinkCallsByPath = Map.groupBy(sourceCandidates, (sourceCandidate) => sourceCandidate.path)
	const candidatesBySubject = new Map<InspectionSubject, SecurityInspectionFindingCandidate[]>()
	for await (const [filePath, fileText] of files) {
		// one file's sink calls and secret-shaped values in line order
		const fileCandidates = [
			...((sinkCallsByPath.get(filePath) ?? []) as SecurityInspectionFindingCandidate[]),
			...findSecretShapedValues(filePath, fileText),
		].sort((firstCandidate, secondCandidate) => firstCandidate.line - secondCandidate.line)

		// add each one to its subject's list
		for (const fileCandidate of fileCandidates) {
			const subjectCandidates = candidatesBySubject.get(fileCandidate.subject) ?? []
			subjectCandidates.push(fileCandidate)
			candidatesBySubject.set(fileCandidate.subject, subjectCandidates)
		}

		// limit the secret-shaped values, because each file can add more. the sink calls are in memory already
		const secretCandidates = candidatesBySubject.get("secrets") ?? []
		if (secretCandidates.length > MAX_SECRET_CANDIDATES) {
			candidatesBySubject.set("secrets", pickSubjectCandidates(secretCandidates))
		}
	}
	return [...candidatesBySubject.values()].flatMap(pickSubjectCandidates)
}

// the candidates of a subject that the checks keep. all of them keep the order of the files unless there are more than
// a prompt holds. then the ones that matter most come first
function pickSubjectCandidates(
	subjectCandidates: SecurityInspectionFindingCandidate[],
): SecurityInspectionFindingCandidate[] {
	if (subjectCandidates.length <= MAX_PROMPT_CANDIDATES) {
		return subjectCandidates
	}

	// put production code before tests, fixtures and examples, then a value straight from a request, and then the first
	// candidate of each file
	const rankedCandidates = takeCandidatesInTurns(subjectCandidates, toFileCheckName).sort(
		(firstCandidate, secondCandidate) =>
			Number(isInspectionSupportPath(firstCandidate.path)) - Number(isInspectionSupportPath(secondCandidate.path)) ||
			Number(!firstCandidate.hasRequestData) - Number(!secondCandidate.hasRequestData),
	)

	// let the checks take turns, so that a frequent check such as raw HTML does not fill the prompt alone
	return takeCandidatesInTurns(rankedCandidates, ({ checkName }) => checkName).slice(0, MAX_SUBJECT_CANDIDATES)
}

// Preserve repeated locations without emitting any unmasked value.
function findSecretShapedValues(filePath: string, fileText: string): SecurityInspectionFindingCandidate[] {
	const toLineNumber = toLineNumberReader(fileText)
	const secretHits: SecurityInspectionFindingCandidate[] = []
	for (const secretValue of findSecretValues(fileText, filePath)) {
		const redactedValue = toRedactedSecret(secretValue)
		// Bound work even for many occurrences of one repeated credential.
		for (
			let matchIndex = fileText.indexOf(secretValue);
			matchIndex !== -1;
			matchIndex = fileText.indexOf(secretValue, matchIndex + secretValue.length)
		) {
			secretHits.push({
				subject: "secrets",
				path: filePath,
				line: toLineNumber(matchIndex),
				checkName: "secretShapedValue",
				checkObservation: `a secret-shaped value ${redactedValue}`,
			})
			if (secretHits.length === MAX_SUBJECT_CANDIDATES) {
				return secretHits
			}
		}
	}
	return secretHits
}

// the line number of an offset in a text, from one pass over its line breaks and a binary search of their offsets
function toLineNumberReader(fileText: string): (offset: number) => number {
	// the offset each line starts at
	const lineStarts = [0]
	for (
		let lineBreakIndex = fileText.indexOf("\n");
		lineBreakIndex !== -1;
		lineBreakIndex = fileText.indexOf("\n", lineBreakIndex + 1)
	) {
		lineStarts.push(lineBreakIndex + 1)
	}

	// a reader of an offset's line
	return (textOffset) => {
		// the last line start at or before the offset
		let lowLineIndex = 0
		let highLineIndex = lineStarts.length - 1
		while (lowLineIndex < highLineIndex) {
			// keep the half that holds the offset's line start
			const middleLineIndex = Math.ceil((lowLineIndex + highLineIndex) / 2)
			if ((lineStarts[middleLineIndex] ?? 0) <= textOffset) {
				lowLineIndex = middleLineIndex
			} else {
				highLineIndex = middleLineIndex - 1
			}
		}

		// line numbers count from 1
		return lowLineIndex + 1
	}
}
