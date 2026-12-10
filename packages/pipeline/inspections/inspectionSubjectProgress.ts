import type { InspectionSubject } from "@carlnotes/contracts/inspections"
import { type Anthropic, INSPECTION_OUTPUT_TOKENS } from "@carlnotes/models/models"
import type { InspectionFindingPassCheckpoint } from "./inspectionCheckpoint"

function finishSubjects(
	pass: InspectionFindingPassCheckpoint,
	ending: NonNullable<InspectionFindingPassCheckpoint["ending"]>,
	subjectIndex: number,
	isCombinedSubjectRead: boolean,
	inspectionSubjects: readonly InspectionSubject[],
): InspectionFindingPassCheckpoint {
	// A combined session completes every subject together. An isolated session advances by one.
	const risks = [...(pass.completedRisks ?? []), ...ending.riskPlaces]
	// A completed subject is not a complete inspection when the budget ran out between subjects.
	const nextSubjectIndex = ending.status === "finished" ? subjectIndex + 1 : subjectIndex
	const remainingSubjects =
		isCombinedSubjectRead && ending.status === "finished" ? [] : inspectionSubjects.slice(nextSubjectIndex)
	const unfinishedSubjects = [...(pass.unfinishedSubjects ?? []), ...remainingSubjects]
	let status = ending.status
	if (status === "finished" && (unfinishedSubjects.length || pass.isStaticAnalysisIncomplete)) {
		status = remainingSubjects.length ? "stoppedAtBudget" : "partial"
	}
	return { ...pass, unfinishedSubjects, ending: { ...ending, status, riskPlaces: risks } }
}

/** Start a fresh subject history while retaining verified findings and cumulative spend. */
export function advanceInspectionSubject(
	pass: InspectionFindingPassCheckpoint,
	message: Anthropic.Beta.BetaMessage | null,
	resultBytes: number,
	isCombinedSubjectRead: boolean,
	inspectionSubjects: readonly InspectionSubject[],
): InspectionFindingPassCheckpoint {
	const { subjectIndex, ending } = pass
	// A single-session checkpoint has no next subject.
	if (subjectIndex === undefined) {
		return pass.isStaticAnalysisIncomplete && ending?.status === "finished"
			? { ...pass, ending: { ...ending, status: "partial" } }
			: pass
	}
	if (ending) {
		if (
			isCombinedSubjectRead ||
			subjectIndex + 1 >= inspectionSubjects.length ||
			pass.spentDollars >= pass.budgetDollars
		) {
			return finishSubjects(pass, ending, subjectIndex, isCombinedSubjectRead, inspectionSubjects)
		}
		// start the next independent subject with a clean history and retain any gap across retries
		const subject = inspectionSubjects[subjectIndex]
		const unfinishedSubjects =
			ending.status !== "finished" && subject ? [...(pass.unfinishedSubjects ?? []), subject] : pass.unfinishedSubjects
		return {
			...pass,
			unfinishedSubjects,
			isRetryingTruncatedTurn: false,
			subjectIndex: subjectIndex + 1,
			partition: 0,
			coveredPaths: [],
			indexLookups: [],
			completedRisks: [...(pass.completedRisks ?? []), ...ending.riskPlaces],
			messages: [],
			ending: null,
		}
	}

	return message ? nextPartition(pass, message, resultBytes) : pass
}
function trackEvidence(
	pass: InspectionFindingPassCheckpoint,
	message: Anthropic.Beta.BetaMessage,
): InspectionFindingPassCheckpoint {
	const covered = new Set(pass.coveredPaths)
	const lookups = new Set(pass.indexLookups)
	for (const block of message.content) {
		if (block.type === "tool_use" && block.name === "readMap") {
			const lookup = block.input as { prefix?: string; start?: number }
			if (lookup.prefix) {
				lookups.add(`${lookup.prefix}#${lookup.start ?? 0}`)
			}
		}
		if (block.type !== "tool_use" || block.name !== "readFile") {
			continue
		}
		const file = (block.input as { path?: unknown })?.path
		if (typeof file === "string") {
			covered.add(file)
		}
	}
	// Bound the lookup history sent to the next partition.
	return { ...pass, coveredPaths: [...covered], indexLookups: [...lookups].slice(-60) }
}

function nextPartition(
	pass: InspectionFindingPassCheckpoint,
	message: Anthropic.Beta.BetaMessage,
	resultBytes: number,
): InspectionFindingPassCheckpoint {
	// Reported input already includes the cached prefix. Count each new tool byte as at most one token.
	const usage = message.usage
	const used =
		usage.input_tokens +
		(usage.cache_creation_input_tokens ?? 0) +
		(usage.cache_read_input_tokens ?? 0) +
		usage.output_tokens
	const next = trackEvidence(pass, message)
	if (used + resultBytes + INSPECTION_OUTPUT_TOKENS + 4096 < 240000) {
		return next
	}
	return { ...next, partition: (pass.partition ?? 0) + 1, messages: [] }
}
