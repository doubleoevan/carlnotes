import type { PodcastEpisodeScript } from "@carlnotes/contracts/podcast"
import { type DbHandle, type DbTransaction, db } from "@carlnotes/db"
import { PENDING_INSPECTION_SCRIPT_STEP_KEY } from "@carlnotes/db/inspectionExecution"
import { inspectionSteps } from "@carlnotes/db/schema/inspections"
import { podcastEpisodes } from "@carlnotes/db/schema/podcast"
import { toPodcastEpisodeAudioKey } from "@carlnotes/db/storedObjectKeys"
import { and, eq } from "drizzle-orm"

/**
 * Returns the storage prefix for the replacement recording’s clips.
 */
export function toResumedPodcastEpisodeStoragePrefix(podcastEpisodeId: string, recordingId?: string): string {
	return recordingId ? `${podcastEpisodeId}/resumed/${recordingId}` : `${podcastEpisodeId}/resumed`
}

// Read the exact storage folder that produced a chapter or finished episode.
export function toRecordedStoragePrefix(podcastEpisodeId: string, objectKey: string): string {
	const folder = objectKey.match(/^episodes\/([^/]+)\/resumed\/(?:([a-f0-9-]{36})\/)?(?:chapters\/|audio\.mp3$)/)
	return folder?.[1] === podcastEpisodeId
		? toResumedPodcastEpisodeStoragePrefix(podcastEpisodeId, folder[2])
		: podcastEpisodeId
}

type RevisionTitles = {
	title: string
	description: string | null
	privateInspectionTitle?: string
	privateInspectionDescription?: string
}
type InspectionRevision = { script: PodcastEpisodeScript; recordingId?: string; titles?: RevisionTitles }

function revisionStep(inspectionId: string, podcastEpisodeId: string): ReturnType<typeof and> {
	return and(
		eq(inspectionSteps.inspectionId, inspectionId),
		eq(inspectionSteps.stepKey, `episode:${podcastEpisodeId}:revision`),
	)
}

/**
 * Keeps the replacement script encrypted until its recording is ready.
 */
export async function stageInspectionRevision(
	inspectionId: string,
	podcastEpisodeId: string,
	script: PodcastEpisodeScript,
	titles?: RevisionTitles,
): Promise<PodcastEpisodeScript | null> {
	return db.transaction(async (transaction) => {
		const [episode] = await transaction
			.select({ status: podcastEpisodes.status, topicId: podcastEpisodes.topicId, audioKey: podcastEpisodes.audioKey })
			.from(podcastEpisodes)
			.where(and(eq(podcastEpisodes.id, podcastEpisodeId), eq(podcastEpisodes.inspectionId, inspectionId)))
			.for("update")
		// Leave owner removals and a completed replacement intact.
		if (!episode?.topicId || episode.status === "removed" || episode.audioKey?.includes("/resumed/")) {
			return null
		}
		// Restore only an interrupted attempt on the same Inspection.
		if (episode.status === "failed") {
			await transaction
				.update(podcastEpisodes)
				.set({ status: "recording" })
				.where(eq(podcastEpisodes.id, podcastEpisodeId))
		}
		// Reuse the first draft on an acknowledgement retry.
		await transaction
			.insert(inspectionSteps)
			.values({
				inspectionId,
				topicId: episode.topicId,
				stepKey: `episode:${podcastEpisodeId}:revision`,
				revision: 0,
				payload: { script, titles, recordingId: crypto.randomUUID() },
			})
			.onConflictDoNothing()
		return (await readInspectionRevision(inspectionId, podcastEpisodeId, transaction))?.script ?? null
	})
}

/** Reads a draft only for audio encoded from that edition. */
export async function readRecordedInspectionRevision(
	inspectionId: string | null | undefined,
	podcastEpisodeId: string,
	audioKey: string,
): Promise<PodcastEpisodeScript | null> {
	if (!audioKey.includes("/resumed/")) {
		return null
	}
	// Refuse a late upload for a draft that another attempt replaced.
	const revision = await readInspectionRevision(inspectionId, podcastEpisodeId)
	if (revision) {
		assertRevisionAudio(revision, podcastEpisodeId, audioKey)
	}
	return revision?.script ?? null
}

function assertRevisionAudio(revision: InspectionRevision, podcastEpisodeId: string, audioKey: string): void {
	const prefix = toResumedPodcastEpisodeStoragePrefix(podcastEpisodeId, revision.recordingId)
	if (audioKey !== toPodcastEpisodeAudioKey(prefix)) {
		throw new Error("Recorded audio belongs to a discarded Inspection script")
	}
}

// Read drafts written before recordings had separate storage folders.
function toInspectionRevision(payload: unknown): InspectionRevision | null {
	if (!payload || typeof payload !== "object") {
		return null
	}
	return "script" in payload ? (payload as InspectionRevision) : { script: payload as PodcastEpisodeScript }
}

/**
 * Returns the staged script for the specified Inspection and podcast episode.
 */
export async function readInspectionRevision(
	inspectionId: string | null | undefined,
	podcastEpisodeId: string,
	handle: DbHandle = db,
): Promise<InspectionRevision | null> {
	if (!inspectionId) {
		return null
	}
	// Match the staged script to this episode.
	const [revisionStepRow] = await handle
		.select({ script: inspectionSteps.payload })
		.from(inspectionSteps)
		.where(revisionStep(inspectionId, podcastEpisodeId))
	return toInspectionRevision(revisionStepRow?.script)
}

/**
 * Removes the staged script after publication or cleanup.
 */
export async function retireInspectionRevision(
	transaction: DbTransaction,
	inspectionId: string,
	podcastEpisodeId: string,
	audioKey?: string,
): Promise<void> {
	const retired = await transaction
		.delete(inspectionSteps)
		.where(revisionStep(inspectionId, podcastEpisodeId))
		.returning({ payload: inspectionSteps.payload })
	// Reject a competing swap before replacing chapters.
	const draft = toInspectionRevision(retired[0]?.payload)
	if (!draft) {
		throw new Error("Inspection edition has already been published")
	}
	// Reject a restage between loading the recording and the publication transaction.
	if (audioKey) {
		assertRevisionAudio(draft, podcastEpisodeId, audioKey)
		// Clear the request only after a written replacement wins the publication transaction.
		if (draft.titles) {
			await transaction
				.delete(inspectionSteps)
				.where(
					and(
						eq(inspectionSteps.inspectionId, inspectionId),
						eq(inspectionSteps.stepKey, PENDING_INSPECTION_SCRIPT_STEP_KEY),
					),
				)
		}
	}
}
