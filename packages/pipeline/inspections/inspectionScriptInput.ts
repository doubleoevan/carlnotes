import { db } from "@carlnotes/db"
import { inspectionFindings, inspectionSteps } from "@carlnotes/db/schema/inspections"
import { loadOrProvisionUserLiteLLMKey } from "@carlnotes/models/litellm"
import { and, eq, inArray } from "drizzle-orm"
import { type ScriptDraftAttempt, writeCheckedScriptDraft } from "../podcast/generatePodcastEpisodeScript"
import { RejectedScriptError } from "../podcast/podcastEpisodeScript"
import { readInspectionStep } from "./inspectionCost"
import { loadInspectionFieldNoteTexts } from "./inspectionFieldNotes"
import type { InspectionScriptInput, ScriptInspectionFinding } from "./inspectionPodcastEpisodeScript"
import { loadPinnedInspection, toPinnedCheckpointStore } from "./inspectionStages"
import {
	type InspectionPodcastEpisodePlan,
	inspectionChapterScope,
	readReportChapters,
} from "./planInspectionPodcastEpisode"
import { EMPTY_ARCHITECTURE } from "./readInspectionArchitecture"
import { scriptJournalBackground } from "./repositoryJournalReads"
import { toSpokenEvidence } from "./serverPlaceholders"

// what a script call needs: the Inspection, its podcast episode, the user the call bills, and the plan
export type InspectionScriptCallOptions = {
	replaceInterim?: boolean
	fromStoredReport?: boolean
	scriptRunId?: string
	recordingRunId?: string
	useFallback?: boolean
	inspectionId: string
	podcastEpisodeId: string
	billedUserId: string
	plan: InspectionPodcastEpisodePlan
}

// load what a script call reads: the kind, the repository, the architecture read on the checkpoint, the findings the
// plan names, the Topic's active field notes with the repository Journal's Takeaways, and the key to bill
export async function loadInspectionScriptInput({
	fromStoredReport,
	scriptRunId: scriptEdition,
	useFallback: shouldUseFallback,
	inspectionId,
	billedUserId,
	plan,
}: Omit<InspectionScriptCallOptions, "podcastEpisodeId">): Promise<InspectionScriptInput & { topicId: string }> {
	// Load the pinned evidence, field notes, journal and recording key together.
	const pinned = await loadPinnedInspection(inspectionId)
	const [checkpoint, inspectionFindings, fieldNotes, journal, litellmApiKey] = await Promise.all([
		toPinnedCheckpointStore(pinned, 0).read(),
		loadScriptInspectionFindings(pinned, plan, fromStoredReport),
		pinned.inspectionKind === "upgrades" ? [] : loadInspectionFieldNoteTexts(pinned.topicId),
		scriptJournalBackground(inspectionId, pinned.topicId, pinned.billedUserId),
		loadOrProvisionUserLiteLLMKey(billedUserId),
	])

	// the repository as owner/name, and an empty read if the pass stored none. a host says "your private package server",
	// never a placeholder
	const { githubOwner, githubName } = pinned.repository
	const scopeOnly = pinned.inspectionKind === "upgrades" && !inspectionFindings.length
	const evidence = toSpokenEvidence({
		inspectionKind: pinned.inspectionKind,
		repositoryName: `${githubOwner}/${githubName}`,
		inspectionUpdate: scopeOnly ? undefined : checkpoint?.inspectionUpdate,
		isPrivateRepository: pinned.repository.visibility !== "public",
		architecture: scopeOnly ? EMPTY_ARCHITECTURE : (checkpoint?.architecture?.read ?? EMPTY_ARCHITECTURE),
		plan,
		inspectionFindings,
		fieldNotes: [...fieldNotes, ...journal],
	})
	// Reuse paid drafts across recovery runs until the evidence or edition changes.
	const scriptEvidenceHash = scriptEdition
		? new Bun.CryptoHasher("sha256").update(scriptEdition).update(JSON.stringify(evidence)).digest("hex")
		: undefined
	return { ...evidence, scriptEvidenceHash, shouldUseFallback, litellmApiKey, topicId: pinned.topicId }
}

type DraftRange = { offset: number; rejectedThrough?: number; recordingRunId?: string }

/**
 * Gives only a rejected part fresh draft numbers on a later recording.
 * Retries and fallback within one recording share the same range of receipts.
 */
export async function writeInspectionPart<T>(
	{
		inspectionId,
		podcastEpisodeId,
		recordingRunId,
	}: Pick<InspectionScriptCallOptions, "inspectionId" | "podcastEpisodeId" | "recordingRunId">,
	{ topicId, scriptEvidenceHash }: { topicId: string; scriptEvidenceHash?: string },
	chapterIndex: number | undefined,
	write: (attempt: ScriptDraftAttempt & { draftNumber: number }) => Promise<T>,
): Promise<T> {
	// Keep accepted siblings and the other edition on their own draft numbers.
	const stepKey = `script-drafts:${podcastEpisodeId}:${scriptEvidenceHash}:${chapterIndex ?? "outline"}`
	const canResume = !!recordingRunId && !!scriptEvidenceHash
	const range = canResume ? await readInspectionStep<DraftRange>(inspectionId, stepKey) : undefined
	// Advance only after the workflow that exhausted the drafts has ended.
	const offset =
		range?.rejectedThrough !== undefined && range.recordingRunId !== recordingRunId
			? range.rejectedThrough
			: (range?.offset ?? 0)
	let draftNumber = offset
	// Store only the retry position. Keep every paid receipt intact.
	const saveRange = async (payload: DraftRange): Promise<void> => {
		await db
			.insert(inspectionSteps)
			.values({ inspectionId, topicId, stepKey, revision: 0, payload })
			.onConflictDoUpdate({ target: [inspectionSteps.inspectionId, inspectionSteps.stepKey], set: { payload } })
	}
	try {
		const result = await writeCheckedScriptDraft((attempt) => write({ ...attempt, draftNumber: ++draftNumber }))
		// A successful fallback fixes the range for all later recovery workflows.
		if (range?.rejectedThrough !== undefined) {
			await saveRange({ offset })
		}
		return result
	} catch (error) {
		// Preserve paid attempts on timeouts, cancellations and transport failures.
		if (canResume && error instanceof RejectedScriptError) {
			await saveRange({ offset, rejectedThrough: draftNumber, recordingRunId })
		}
		throw error
	}
}

// the Inspection Findings the plan names: each finding chapter's, and each dismissed one it mentions
export async function loadScriptInspectionFindings(
	{ inspectionId, topicId, inspectionKind }: Awaited<ReturnType<typeof loadPinnedInspection>>,
	plan: InspectionPodcastEpisodePlan,
	fromStoredReport = false,
): Promise<ScriptInspectionFinding[]> {
	// Skip the lookup when the plan names no findings.
	const chapterFindingIds = plan.chapters.flatMap((chapter) =>
		chapter.chapterKind === "finding" ? [chapter.inspectionFindingId] : [],
	)
	const inspectionFindingIds = [...chapterFindingIds, ...plan.dismissedMentionFindingIds]
	if (inspectionFindingIds.length === 0) {
		return []
	}

	// the rows, with whether this Inspection found each first
	const receipt = fromStoredReport ? await readReportChapters(inspectionId) : undefined
	const findingRows = await db
		.select({
			inspectionFindingId: inspectionFindings.id,
			title: inspectionFindings.title,
			severityRank: inspectionFindings.severityRank,
			lastSeenInspectionId: inspectionFindings.lastSeenInspectionId,
			findingType: inspectionFindings.findingType,
			filePath: inspectionFindings.filePath,
			symbolName: inspectionFindings.symbolName,
			mechanism: inspectionFindings.mechanism,
			fix: inspectionFindings.fix,
			impact: inspectionFindings.impact,
			status: inspectionFindings.status,
			note: inspectionFindings.note,
			firstInspectionId: inspectionFindings.firstInspectionId,
		})
		.from(inspectionFindings)
		.where(
			and(
				eq(inspectionFindings.topicId, topicId),
				inArray(inspectionFindings.id, inspectionFindingIds),
				await inspectionChapterScope(inspectionId, topicId, inspectionKind, fromStoredReport, receipt),
			),
		)
		.orderBy(inspectionFindings.id)
	if (findingRows.length !== new Set(inspectionFindingIds).size) {
		throw new Error("Inspection chapter evidence changed")
	}
	// Preserve the report's original evidence even when a newer run changed the finding.
	const savedById = new Map(receipt?.map((finding) => [finding.inspectionFindingId, finding]))
	return findingRows.map(({ firstInspectionId, lastSeenInspectionId, ...findingRow }) => {
		const saved = savedById.get(findingRow.inspectionFindingId)
		const changed = saved && lastSeenInspectionId !== saved.lastSeenInspectionId
		return {
			...findingRow,
			...(saved?.mechanism &&
				saved.fix && { mechanism: saved.mechanism, fix: saved.fix, status: saved.status, impact: saved.impact }),
			...(saved && { severityRank: saved.severityRank, title: saved.title ?? (changed ? null : findingRow.title) }),
			note: inspectionKind === "upgrades" ? null : findingRow.note,
			isNew: firstInspectionId === inspectionId,
		}
	})
}
