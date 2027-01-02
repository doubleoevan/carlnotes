// Resume repairs on an episode only when the writer would receive the same inputs.
import { db } from "@carlnotes/db"
import { podcastEpisodes, podcastSegmentDrafts } from "@carlnotes/db/schema/podcast"
import { toStablePromptIdentity } from "@carlnotes/models/prompts/write"
import { and, eq, isNull } from "drizzle-orm"
import type { GeneratePodcastEpisodeSegmentOptions } from "./generatePodcastEpisodeScript"
import type { PodcastEpisodeSegment } from "./podcastEpisodeScript"
import { assertPodcastPersonalSourcesConverted } from "./podcastPersonalSourcesMigration"

type Chapter = PodcastEpisodeSegment["chapters"][number]
type SegmentDraft = {
	segment: PodcastEpisodeSegment
	earlierChapters: Chapter[]
	replacements: [string, Chapter | null][]
}
export type PodcastSegmentProgress = { draft?: SegmentDraft; save: (draft: SegmentDraft) => Promise<void> }

// Include the outline shown to the writer, the Findings, public Memories and shared comments. Exclude billing credentials.
function segmentInputHash(request: GeneratePodcastEpisodeSegmentOptions): string {
	const {
		topicName,
		topicPrompt,
		maxMinutes,
		outline,
		segmentIndex,
		podcastEpisodeFindings,
		sharedComments,
		topicMemoryPrompt,
	} = request
	const segmentInputs = [
		topicName,
		topicPrompt,
		maxMinutes,
		outline,
		segmentIndex,
		podcastEpisodeFindings,
		sharedComments,
		toStablePromptIdentity(topicMemoryPrompt ?? ""),
	]
	return new Bun.CryptoHasher("sha256").update(JSON.stringify(segmentInputs)).digest("hex")
}

export async function loadPodcastSegmentProgress(
	podcastEpisodeId: string,
	topicId: string,
	request: GeneratePodcastEpisodeSegmentOptions,
): Promise<PodcastSegmentProgress> {
	const { segmentIndex } = request
	const inputHash = segmentInputHash(request)
	const drafts = podcastSegmentDrafts
	// Read a draft only for matching inputs.
	const [savedSegmentDraft] = await db
		.select({ draft: drafts.draft })
		.from(drafts)
		.where(
			and(
				eq(drafts.podcastEpisodeId, podcastEpisodeId),
				eq(drafts.segmentIndex, segmentIndex),
				eq(drafts.inputHash, inputHash),
			),
		)
	// Check the current privacy state immediately before returning any prior text.
	if (savedSegmentDraft) {
		await assertPodcastPersonalSourcesConverted({ topicId })
	}
	return {
		draft: savedSegmentDraft?.draft as SegmentDraft | undefined,
		save: async (draft) => {
			// Serialize with final script storage so a late activity cannot restore deleted drafts.
			await db.transaction(async (tx) => {
				const [recording] = await tx
					.select({ id: podcastEpisodes.id })
					.from(podcastEpisodes)
					.where(and(eq(podcastEpisodes.id, podcastEpisodeId), isNull(podcastEpisodes.script)))
					.for("share")
				// Leave completed or deleted episodes untouched.
				if (!recording) {
					return
				}
				// Replace this segment's draft without touching the other writers.
				await tx
					.insert(drafts)
					.values({ podcastEpisodeId, segmentIndex, inputHash, draft })
					.onConflictDoUpdate({ target: [drafts.podcastEpisodeId, drafts.segmentIndex], set: { inputHash, draft } })
			})
		},
	}
}
