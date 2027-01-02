import { expect, spyOn, test } from "bun:test"
import { db } from "@carlnotes/db"
import { loadInspectionExecution } from "@carlnotes/db/inspectionExecution"
import { inspectionFindings, inspectionSteps, inspections } from "@carlnotes/db/schema/inspections"
import { podcastEpisodes, topicVideos } from "@carlnotes/db/schema/podcast"
import { withInspectionCalls } from "@carlnotes/models/inspectionModelCalls"
import { inspectionAttempt } from "@carlnotes/server/inspectionRetry"
import { eq } from "drizzle-orm"
import { readInspectionRevision } from "../podcast/inspectionRevision"
import * as mediaSettings from "../podcast/podcastMediaSettings"
import { savePodcastEpisodeAsPublished } from "../podcast/savePodcastEpisode"
import * as temporal from "../temporalClient"
import * as videoWorkflow from "../topicVideo/topicVideoWorkflowClient"
import * as mediaAccess from "./inspectionMediaAccess"
import {
	generateInspectionChapterDraft,
	generateInspectionPodcastEpisodeOutline,
} from "./inspectionPodcastEpisodeScript"
import {
	OUTLINE,
	SCRIPT_INPUT,
	sendStubbedScriptCall,
	sentChatRequestBodies,
} from "./inspectionPodcastEpisodeScriptTestFixtures"
import { commitInspectionProgress } from "./inspectionProgress"
import { publishRecoveredInspection } from "./inspectionPublication"
import { isIsolatedInspectionDatabase, toInspectionCheckpointFixture } from "./inspectionRecoveryFixtures"
import { setUpInspectionRecoveryTests, withInspectionFixture } from "./inspectionRecoveryTestFixtures"
import { resumeInspectionReportMedia } from "./inspectionReportMedia"
import { writeInspectionPart } from "./inspectionScriptInput"
import { narrateStoredInspection, saveInspectionPodcastEpisodeScript } from "./writeInspectionPodcastEpisodeScript"

setUpInspectionRecoveryTests()

test.skipIf(!isIsolatedInspectionDatabase)(
	"retry exhausted paid drafts only on a later recording with the same evidence",
	async () => {
		await withInspectionFixture("performance", async ({ charge: { inspectionId, billedUserId: ownerId }, topicId }) => {
			// Run both model routes under a recording hold with identical evidence.
			const podcastEpisodeId = crypto.randomUUID()
			const evidence = { topicId, scriptEvidenceHash: "unchanged" }
			await db
				.update(inspections)
				.set({ stage: "recording", status: "succeeded" })
				.where(eq(inspections.id, inspectionId))
			// Link each paid attempt to one episode.
			await db
				.insert(podcastEpisodes)
				.values({ id: podcastEpisodeId, inspectionId, billedUserId: ownerId, topicId, kind: "inspection" })
			// Stub one route at a time without changing the evidence.
			const outline = (
				recordingRunId: string,
				shouldUseFallback: boolean,
				reply: unknown,
			): ReturnType<typeof generateInspectionPodcastEpisodeOutline> =>
				sendStubbedScriptCall(
					shouldUseFallback ? "code-inspection-model-fallback" : "code-inspection-model",
					reply,
					() =>
						inspectionAttempt.run({ rates: {}, metrics: {}, deadline: Infinity }, () =>
							withInspectionCalls(inspectionId, "outline", () =>
								writeInspectionPart(
									{ inspectionId, podcastEpisodeId, recordingRunId },
									evidence,
									undefined,
									({ draftNumber }) =>
										generateInspectionPodcastEpisodeOutline({
											...SCRIPT_INPUT,
											podcastEpisodeId,
											scriptEvidenceHash: evidence.scriptEvidenceHash,
											draftNumber,
											shouldUseFallback,
										}),
								),
							),
						),
				)
			// Reuse a paid rejection on activity retry and exhaust the alternate independently.
			sentChatRequestBodies.length = 0
			await expect(outline("first", false, {})).rejects.toThrow("schema")
			await expect(outline("first", false, {})).rejects.toThrow("schema")
			expect(sentChatRequestBodies).toHaveLength(3)
			await expect(outline("first", true, {})).rejects.toThrow("schema")
			expect(sentChatRequestBodies).toHaveLength(6)
			// Retry the failed part once and keep its accepted result across later starts.
			const accepted = await outline("next", false, OUTLINE)
			expect(accepted.scriptDraft).toEqual(OUTLINE)
			expect(await outline("later", false, {})).toEqual(accepted)
			expect(sentChatRequestBodies).toHaveLength(7)
			// Write two chapters with the same evidence across recording attempts.
			const chapter = (
				recordingRunId: string,
				chapterIndex: number,
				reply: unknown,
			): ReturnType<typeof generateInspectionChapterDraft> =>
				sendStubbedScriptCall("code-inspection-model", reply, () =>
					inspectionAttempt.run({ rates: {}, metrics: {}, deadline: Infinity }, () =>
						withInspectionCalls(inspectionId, "chapter", () =>
							writeInspectionPart(
								{ inspectionId, podcastEpisodeId, recordingRunId },
								evidence,
								chapterIndex,
								({ draftNumber }) =>
									generateInspectionChapterDraft({
										...SCRIPT_INPUT,
										podcastEpisodeId,
										scriptEvidenceHash: evidence.scriptEvidenceHash,
										outline: OUTLINE,
										chapterIndex,
										draftNumber,
										shouldUseFallback: false,
									}),
							),
						),
					),
				)
			// Exhaust one chapter after paying for its sibling.
			const turn = { speaker: "host", text: "Orders load slowly.", componentNames: [], style: null }
			const reply = { coldOpen: null, parts: [{ turns: [turn] }], highlight: null, signOff: null, goodbye: null }
			sentChatRequestBodies.length = 0
			const sibling = await chapter("first", 1, reply)
			await expect(chapter("first", 0, {})).rejects.toThrow("schema")
			expect(sentChatRequestBodies).toHaveLength(4)
			// Recover the accepted chapter without another request or a second debit.
			const costs = (): Promise<{ cost: string }[]> =>
				db.select({ cost: podcastEpisodes.cost }).from(podcastEpisodes).where(eq(podcastEpisodes.id, podcastEpisodeId))
			const before = await costs()
			expect(Number(before[0]?.cost)).toBeGreaterThan(0)
			expect(await chapter("next", 1, {})).toEqual(sibling)
			expect(await costs()).toEqual(before)
			expect(sentChatRequestBodies).toHaveLength(4)
			// Generate only the previously rejected chapter on this recording.
			await chapter("next", 0, reply)
			expect(sentChatRequestBodies).toHaveLength(5)
		})
	},
)

test.skipIf(!isIsolatedInspectionDatabase)(
	"swap the interim titles and script only with their matching recording and queue its film",
	async () => {
		await withInspectionFixture("performance", async (checkpoint) => {
			// Keep both editions on the same episode and report.
			const {
				topicId,
				charge: { inspectionId, billedUserId: ownerId },
			} = checkpoint
			const podcastEpisodeId = crypto.randomUUID()
			// Publish one finding without using a provider.
			await commitInspectionProgress({
				options: checkpoint,
				previous: 0,
				checkpoint: toInspectionCheckpointFixture("performance", 1),
				dollars: 0,
			})
			await publishRecoveredInspection({ inspectionId, withoutComparison: true })
			await db.update(inspections).set({ stage: "done", status: "succeeded" }).where(eq(inspections.id, inspectionId))
			// Keep all 70 chapter characters when the episode needs a shorter title.
			const findingTitle = "Orders load without a limit when a reader opens their purchase history"
			// Enrich the title after publishing the report.
			const [finding] = await db
				.update(inspectionFindings)
				.set({ title: findingTitle })
				.where(eq(inspectionFindings.topicId, topicId))
				.returning({ id: inspectionFindings.id })
			if (!finding) {
				throw Error("Expected finding")
			}
			// Save the temporary edition under the permanent identity.
			await db
				.insert(podcastEpisodes)
				.values({ id: podcastEpisodeId, inspectionId, billedUserId: ownerId, topicId, kind: "inspection" })
			// Request narration from the published finding.
			const chapter = { chapterKind: "finding" as const, inspectionFindingId: finding.id, minutes: 3 }
			const plan = { ...SCRIPT_INPUT.plan, chapters: [chapter], dismissedMentionFindingIds: [] }
			const options = { inspectionId, podcastEpisodeId, plan, billedUserId: ownerId }
			const temporary = await narrateStoredInspection(options)
			expect(temporary.chapterTitles).toEqual([findingTitle])
			expect(temporary.pendingScript).toBeTrue()
			// Allow the queued script but leave the existing audio playable.
			await loadInspectionExecution(inspectionId)
			const interim = { audioKey: "original.mp3", season: 2026, episodeNumber: 17 }
			const [original] = await db
				.update(podcastEpisodes)
				.set({ ...interim, status: "published" })
				.where(eq(podcastEpisodes.id, podcastEpisodeId))
				.returning()
			// Ensure another outage cannot republish the interim.
			expect(original?.title).not.toBe("Performance Inspection")
			expect(original?.title?.length).toBeLessThanOrEqual(60)
			expect((await narrateStoredInspection({ ...options, replaceInterim: true })).keepInterim).toBeTrue()
			// Stage the new script under a fresh recording key.
			const outline = {
				title: "The checkout bottleneck",
				description: "Carl and Vienna review the query.",
				chapterTitles: ["An expensive lookup"],
			}
			const title = "An expensive lookup"
			await saveInspectionPodcastEpisodeScript({
				podcastEpisodeId,
				plan,
				revision: { inspectionId, outline },
				writtenChapters: [
					{
						chapter: {
							...chapter,
							findingId: null,
							title,
							turns: [{ speaker: "host", text: "The cart slows down at checkout." }],
						},
						coldOpen: [],
						signOff: [],
						goodbye: [],
						highlight: null,
					},
				],
			})
			const revision = await readInspectionRevision(inspectionId, podcastEpisodeId)
			if (!revision?.recordingId) {
				throw Error("Missing written edition")
			}
			expect(revision.script.segments[0]?.chapters[0]?.title).toBe(title)
			// Confirm old metadata until the replacement commits.
			const read = async (): Promise<typeof podcastEpisodes.$inferSelect | undefined> =>
				(await db.select().from(podcastEpisodes).where(eq(podcastEpisodes.id, podcastEpisodeId)))[0]
			expect((await read())?.title).toBe(original?.title)
			const audioKey = `episodes/${podcastEpisodeId}/resumed/${revision.recordingId}/audio.mp3`
			await savePodcastEpisodeAsPublished({
				stagedScriptInspectionId: inspectionId,
				interim,
				topicId,
				podcastEpisodeId,
				podcastEpisodeScript: revision.script,
				plannedFindings: [],
				encodedPodcastEpisode: {
					audioKey,
					audioByteSize: 3456,
					durationSeconds: 30,
					chapterTimes: [{ startSeconds: 0, endSeconds: 30 }],
				},
				publishedAt: new Date(),
				isShort: false,
				recordedChapterKeys: [],
				inspectionChapterSources: { findingUrls: {} },
			})
			// Close script dispatch and keep the old film eligible for replacement.
			expect(await read()).toMatchObject({
				title: outline.title,
				description: outline.description,
				audioKey,
				episodeNumber: 17,
			})
			await expect(loadInspectionExecution(inspectionId)).rejects.toThrow()
			// Verify the durable handoff to film recovery.
			const keys = await db
				.select({ key: inspectionSteps.stepKey })
				.from(inspectionSteps)
				.where(eq(inspectionSteps.inspectionId, inspectionId))
			expect(keys).toContainEqual({ key: "report-film-pending" })
			expect(keys).not.toContainEqual({ key: "report-script-pending" })
		})
	},
)

test.skipIf(!isIsolatedInspectionDatabase)(
	"recover a final recording even when its interim film is ready",
	async () => {
		await withInspectionFixture("quality", async ({ charge: { inspectionId, billedUserId: ownerId }, topicId }) => {
			// Simulate an interrupted final publication with a playable earlier edition.
			const podcastEpisodeId = crypto.randomUUID()
			await db.insert(podcastEpisodes).values({
				id: podcastEpisodeId,
				inspectionId,
				billedUserId: ownerId,
				topicId,
				kind: "inspection",
				status: "published",
				audioKey: "prior/audio",
			})
			await db.insert(topicVideos).values({ podcastEpisodeId, status: "ready" })
			await db.insert(inspectionSteps).values({
				topicId,
				inspectionId,
				stepKey: "interrupted-report",
				revision: 0,
				payload: { replaceInterim: true },
			})
			// Keep the replacement pending while the first workflow owns the recording identity.
			spyOn(mediaAccess, "loadInspectionMediaBilledUserId").mockResolvedValue(ownerId)
			spyOn(mediaSettings, "isInspectionRecordingPaused").mockResolvedValue(false)
			spyOn(temporal, "readWorkflowStatus").mockResolvedValueOnce("RUNNING").mockResolvedValue("COMPLETED")
			const submit = spyOn(temporal, "startWorkflowOnce").mockResolvedValue(undefined)
			await resumeInspectionReportMedia(inspectionId)
			expect(submit).not.toHaveBeenCalled()
			// Start the stored edition when the original finishes.
			await resumeInspectionReportMedia(inspectionId)
			await resumeInspectionReportMedia(inspectionId)
			expect(submit).toHaveBeenCalledTimes(1)
			expect(submit).toHaveBeenCalledWith(
				expect.objectContaining({
					args: [{ inspectionId, fromStoredReport: true, replaceInterim: true }],
					workflowIdReusePolicy: undefined,
				}),
			)
		})
	},
)

test.skipIf(!isIsolatedInspectionDatabase)(
	"retain a replacement request until the film matches the resumed audio",
	async () => {
		await withInspectionFixture("quality", async ({ charge: { inspectionId, billedUserId: ownerId }, topicId }) => {
			// Leave the old film playable after the replacement recording commits.
			const podcastEpisodeId = crypto.randomUUID()
			await db.insert(podcastEpisodes).values({
				id: podcastEpisodeId,
				inspectionId,
				billedUserId: ownerId,
				topicId,
				kind: "inspection",
				status: "published",
				audioKey: "episode/resumed/audio.mp3",
			})
			await db.insert(topicVideos).values({ podcastEpisodeId, status: "ready", filmKey: "interim.mp4" })
			await db
				.insert(inspectionSteps)
				.values({ inspectionId, topicId, stepKey: "report-film-pending", revision: 0, payload: true })
			// Simulate a workflow collision that cannot confirm the replacement was rendered.
			spyOn(mediaAccess, "loadInspectionMediaBilledUserId").mockResolvedValue(ownerId)
			spyOn(mediaSettings, "selectNewTopicVideoRenderVersion").mockResolvedValue(4)
			const start = spyOn(videoWorkflow, "startTopicVideoRenderWorkflow").mockResolvedValue(undefined)
			await resumeInspectionReportMedia(inspectionId)
			expect(start).toHaveBeenCalledTimes(1)
			// Retire the request only when the new film is ready.
			const readPendingMedia = async (): Promise<{ key: string }[]> =>
				db
					.select({ key: inspectionSteps.stepKey })
					.from(inspectionSteps)
					.where(eq(inspectionSteps.inspectionId, inspectionId))
			expect(await readPendingMedia()).toHaveLength(1)
			// Finish rendering the new edition and retry the sweep.
			await db
				.update(topicVideos)
				.set({ filmKey: "film-resumed-version.mp4" })
				.where(eq(topicVideos.podcastEpisodeId, podcastEpisodeId))
			await resumeInspectionReportMedia(inspectionId)
			expect(start).toHaveBeenCalledTimes(1)
			expect(await readPendingMedia()).toHaveLength(0)
		})
	},
)
