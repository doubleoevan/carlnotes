import { afterEach, expect, spyOn, test } from "bun:test"
import type { InspectionModelAttempt } from "@carlnotes/contracts/inspectionModelCalls"
import { db } from "@carlnotes/db"
import * as inspectionBillingPin from "@carlnotes/db/inspectionBillingPin"
import * as execution from "@carlnotes/db/inspectionExecution"
import * as modelCallRows from "@carlnotes/db/inspectionModelCalls"
import { saveInspectionAttempt, saveInspectionResult } from "@carlnotes/db/inspectionModelCalls"
import * as inspectionPlan from "@carlnotes/db/inspectionPlan"
import { restoreRedisClient, stubRedisClient } from "@carlnotes/db/redisClientStub"
import { inspectionRepositories } from "@carlnotes/db/schema/inspectionRepositories"
import { inspectionSteps, inspections } from "@carlnotes/db/schema/inspections"
import { podcastEpisodes } from "@carlnotes/db/schema/podcast"
import * as store from "@carlnotes/db/store"
import { customerGrant } from "@carlnotes/models/inspectionGrantTestFixtures"
import * as calls from "@carlnotes/models/inspectionModelCalls"
import { releaseLateScript } from "@carlnotes/models/inspectionModelResults"
import * as litellm from "@carlnotes/models/litellm"
import * as speech from "@carlnotes/models/speech"
import * as reservations from "@carlnotes/models/spendReservations"
import { inspectionAttempt } from "@carlnotes/server/inspectionRetry"
import { eq } from "drizzle-orm"
import { claimInspectionSpeech, settleInspectionSpeech } from "../podcast/inspectionSpeech"
import { recordPodcastEpisodeChapter } from "../podcast/podcastEpisodeAudio"
import * as conversion from "../podcast/podcastPersonalSourcesMigration"
import { addPodcastEpisodeCost } from "../podcast/writePodcastEpisodeScript"
import { generateInspectionPodcastEpisodeOutline } from "./inspectionPodcastEpisodeScript"
import {
	OUTLINE,
	SCRIPT_INPUT,
	sendStubbedScriptCall,
	sentChatRequestBodies,
} from "./inspectionPodcastEpisodeScriptTestFixtures"
import { maintainInspectionReports } from "./inspectionPublication"
import { isIsolatedInspectionDatabase } from "./inspectionRecoveryFixtures"
import {
	paidInspectionModelAttempt,
	pendingInspectionModelAttempt,
	setUpInspectionRecoveryTests,
	withInspectionFixture,
} from "./inspectionRecoveryTestFixtures"

setUpInspectionRecoveryTests()
afterEach(restoreRedisClient)
test.skipIf(!isIsolatedInspectionDatabase)(
	"independent chapters can reserve concurrently while the same draft stays fenced",
	async () => {
		await withInspectionFixture("performance", async ({ charge: { inspectionId } }) => {
			// run the requests under the published report’s recording hold
			await db
				.update(inspections)
				.set({ stage: "recording", status: "succeeded" })
				.where(eq(inspections.id, inspectionId))
			const chapterAttempt = (index: number): InspectionModelAttempt => ({
				...pendingInspectionModelAttempt(inspectionId, "platform", index),
				logicalCallId: `script:episode:chapter:${index}:1`,
				role: "chapter",
			})
			await Promise.all([0, 1].map((index) => saveInspectionAttempt(chapterAttempt(index))))
			await expect(saveInspectionAttempt(chapterAttempt(0))).rejects.toThrow("unconfirmed")
		})
	},
)

test.skipIf(!isIsolatedInspectionDatabase)(
	"an unresolved chapter blocks another route or edition but allows a different chapter",
	async () => {
		await withInspectionFixture("performance", async ({ charge: { inspectionId }, topicId }) => {
			// Reserve chapter attempts on the same active recording.
			await db
				.update(inspections)
				.set({ stage: "recording", status: "succeeded" })
				.where(eq(inspections.id, inspectionId))
			const attempt = (step: number, key: string): Promise<void> =>
				saveInspectionAttempt({
					...pendingInspectionModelAttempt(inspectionId, "platform", step),
					logicalCallId: `script:episode:${key}`,
					role: "chapter",
				})
			// Refuse any other dispatch for the unresolved chapter.
			await attempt(1, "final:primary:chapter:1:1")
			await expect(attempt(2, "final:fallback:chapter:1:1")).rejects.toThrow("unconfirmed")
			await expect(attempt(3, "final:primary:chapter:1:2")).rejects.toThrow("unconfirmed")
			await expect(attempt(4, "other:primary:chapter:2:1")).rejects.toThrow("unconfirmed")
			await attempt(5, "final:fallback:chapter:2:1")
			// Lose access between enqueue and dispatch.
			await db
				.update(inspectionRepositories)
				.set({ repositoryVisibility: "private" })
				.where(eq(inspectionRepositories.topicId, topicId))
			await expect(attempt(6, "final:primary:chapter:3:1")).rejects.toThrow("access changed")
		})
	},
)

test.skipIf(!isIsolatedInspectionDatabase)(
	"charge a late customer script against the remaining monthly allowance",
	async () => {
		await withInspectionFixture("performance", async ({ charge: { inspectionId, billedUserId: ownerId }, topicId }) => {
			// Close the original hold and retain the same verified customer account.
			await db
				.update(inspections)
				.set({ stage: "done", status: "succeeded", inspectionPayer: "customer", customerHoldCents: 0 })
				.where(eq(inspections.id, inspectionId))
			await db
				.insert(inspectionSteps)
				.values({ inspectionId, topicId, stepKey: "report-script-pending", revision: 0, payload: true })
			// Keep plan checks and monthly reservations active for the late script.
			spyOn(inspectionPlan, "hasInspectionPlan").mockResolvedValue(true)
			spyOn(inspectionBillingPin, "loadInspectionPayer").mockResolvedValue("customer")
			spyOn(execution, "inspectionGrant").mockResolvedValue({ ...customerGrant, ownerId, monthlyLimitCents: 100 })
			const reserve = (index: number, cents: number): Promise<void> =>
				saveInspectionAttempt(
					{
						...pendingInspectionModelAttempt(inspectionId, "customer", index),
						logicalCallId: `script:episode:final:primary:chapter:${index}:1`,
						role: "chapter",
					},
					cents,
				)
			// Count a sibling's pending charge against the remaining allowance.
			await reserve(1, 80)
			await expect(reserve(2, 21)).rejects.toThrow("limit reached")
		})
	},
)

test.skipIf(!isIsolatedInspectionDatabase)(
	"reuse a paid fallback after recovery and reserve only eligible new requests",
	async () => {
		await withInspectionFixture("performance", async ({ charge: { inspectionId, billedUserId }, topicId }) => {
			// Resume a completed report whose original recording hold has ended.
			const podcastEpisodeId = crypto.randomUUID()
			await db.update(inspections).set({ stage: "done", status: "succeeded" }).where(eq(inspections.id, inspectionId))
			await db
				.insert(inspectionSteps)
				.values({ inspectionId, topicId, stepKey: "report-script-pending", revision: 0, payload: true })
			await db
				.insert(podcastEpisodes)
				.values({ id: podcastEpisodeId, inspectionId, billedUserId, topicId, kind: "inspection" })
			// Check access before reserving a new charge.
			const plan = spyOn(inspectionPlan, "hasInspectionPlan").mockResolvedValue(false)
			const hold = spyOn(reservations, "replaceUserSpendReservation").mockResolvedValue(undefined)
			const release = spyOn(reservations, "releaseUserSpendReservation").mockResolvedValue(undefined)
			const draft = (
				scriptEvidenceHash: string,
				shouldUseFallback: boolean,
			): ReturnType<typeof generateInspectionPodcastEpisodeOutline> =>
				inspectionAttempt.run({ rates: {}, metrics: {}, deadline: Infinity }, () =>
					calls.withInspectionCalls(inspectionId, "outline", () =>
						generateInspectionPodcastEpisodeOutline({
							...SCRIPT_INPUT,
							podcastEpisodeId,
							draftNumber: 1,
							scriptEvidenceHash,
							shouldUseFallback,
						}),
					),
				)
			// Simulate separate activity attempts without any real provider access.
			sentChatRequestBodies.length = 0
			await sendStubbedScriptCall("code-inspection-model-fallback", OUTLINE, async () => {
				await expect(draft("final", true)).rejects.toThrow()
				expect(sentChatRequestBodies).toHaveLength(0)
				plan.mockResolvedValue(true)
				const saved = await draft("final", true)
				expect(await draft("final", false)).toEqual(saved)
				expect(sentChatRequestBodies).toHaveLength(1)
				// Require a fresh request for different evidence.
				await draft("changed", true)
				expect(sentChatRequestBodies).toHaveLength(2)
				expect(hold).toHaveBeenCalledTimes(2)
				expect(
					hold.mock.calls.every(([options]) => options.maxDollars > 0 && options.userId === billedUserId),
				).toBeTrue()
				expect(release).toHaveBeenCalledTimes(2)
				// Retain a paid dispatch's hold when its receipt cannot be committed.
				spyOn(modelCallRows, "saveInspectionResult").mockRejectedValueOnce(new Error("receipt failed"))
				await expect(draft("unconfirmed", true)).rejects.toThrow("receipt failed")
				expect(hold).toHaveBeenCalledTimes(3)
				expect(release).toHaveBeenCalledTimes(2)
			})
		})
	},
)

test.skipIf(!isIsolatedInspectionDatabase)(
	"a retried episode draft and speech debit charge only the episode once",
	async () => {
		await withInspectionFixture("performance", async ({ charge: { inspectionId, billedUserId }, topicId }) => {
			// simulate a recording activity losing the response after the provider was paid
			const podcastEpisodeId = crypto.randomUUID()
			await db
				.update(inspections)
				.set({ stage: "recording", status: "succeeded" })
				.where(eq(inspections.id, inspectionId))
			await db
				.insert(podcastEpisodes)
				.values({ id: podcastEpisodeId, inspectionId, billedUserId, topicId, kind: "inspection" })
			// count only the provider calls for this draft
			sentChatRequestBodies.length = 0
			const draft = (): ReturnType<typeof generateInspectionPodcastEpisodeOutline> =>
				inspectionAttempt.run({ rates: {}, metrics: {}, deadline: Infinity }, () =>
					calls.withInspectionCalls(inspectionId, "outline", () =>
						generateInspectionPodcastEpisodeOutline({ ...SCRIPT_INPUT, podcastEpisodeId, draftNumber: 1 }),
					),
				)
			await sendStubbedScriptCall("code-inspection-model", OUTLINE, async () => {
				const firstOutline = await draft()
				expect((await draft()).scriptDraft).toEqual(firstOutline.scriptDraft)
				expect(sentChatRequestBodies.length).toBe(1)
			})

			// replay the same speech charge after a lost commit acknowledgement
			for (let i = 0; i < 2; i++) {
				await inspectionAttempt.run({ rates: {}, metrics: {}, deadline: Infinity }, () =>
					addPodcastEpisodeCost(podcastEpisodeId, 0.25, "speech:clip1"),
				)
			}
			const [episode] = await db.select().from(podcastEpisodes).where(eq(podcastEpisodes.id, podcastEpisodeId))
			const [inspection] = await db.select().from(inspections).where(eq(inspections.id, inspectionId))
			expect(Number(episode?.cost)).toBeCloseTo(0.298, 6)
			expect(Number(inspection?.cost)).toBe(0)
		})
	},
)

test.skipIf(!isIsolatedInspectionDatabase)(
	"a failed upload reuses paid speech without a second synthesis",
	async () => {
		await withInspectionFixture("performance", async ({ charge: { inspectionId, billedUserId }, topicId }) => {
			const podcastEpisodeId = crypto.randomUUID()
			const chapter = { findingId: null, title: "An example", turns: [{ speaker: "host" as const, text: "Hello." }] }
			// Create one recording and a missing storage object.
			await db
				.update(inspections)
				.set({ stage: "recording", status: "succeeded" })
				.where(eq(inspections.id, inspectionId))
			await db.insert(podcastEpisodes).values({
				id: podcastEpisodeId,
				inspectionId,
				billedUserId,
				topicId,
				kind: "inspection",
				script: { coldOpen: [], segments: [{ transition: [], chapters: [chapter] }], signOff: [] },
			})
			spyOn(store, "loadStoredObjectByteSize").mockResolvedValue(null)
			spyOn(litellm, "loadOrProvisionUserLiteLLMKey").mockResolvedValue("fixture")
			spyOn(conversion, "assertPodcastPersonalSourcesConverted").mockResolvedValue(undefined)
			// Lose the first upload after a paid speech response.
			const audioBytes = new Uint8Array([4, 5, 6])
			stubRedisClient()
			const record = spyOn(speech, "recordSpeech").mockImplementation(async () => {
				// Exhaust the transaction window after synthesis, before saving the charge.
				spyOn(db, "transaction").mockRejectedValueOnce(
					Object.assign(new Error("database offline"), { code: "ECONNRESET" }),
				)
				return {
					outcome: "recorded",
					audioBytes,
					inputTokens: 100,
					audioTokens: 1000,
				}
			})
			const upload = spyOn(store, "uploadAttachment")
				.mockRejectedValueOnce(new Error("offline"))
				.mockResolvedValue(undefined)
			const run = (): ReturnType<typeof recordPodcastEpisodeChapter> =>
				inspectionAttempt.run({ rates: {}, metrics: {}, deadline: Infinity }, () =>
					recordPodcastEpisodeChapter({
						podcastEpisodeId,
						billedUserId,
						position: 0,
						speechTier: "standard",
					}),
				)
			// Lose the claim acknowledgement before the provider ever receives a request.
			const transact = db.transaction.bind(db)
			spyOn(db, "transaction").mockImplementationOnce(async (save, config) => {
				await transact(save, config)
				throw Object.assign(new Error("claim lost"), { code: "ECONNRESET" })
			})
			// recover only the reservation that never reached the provider
			await expect(run()).rejects.toThrow("claim lost")
			expect(record).not.toHaveBeenCalled()
			// Let the next activity retry an explicit rate limit.
			record.mockResolvedValueOnce({ outcome: "retryable", httpStatus: 429, reason: "rate limited" })
			await expect(run()).rejects.toThrow("rate limited")
			await expect(run()).rejects.toThrow("database offline")
			await expect(run()).rejects.toThrow("offline")
			// Retry on a fresh activity with no local audio or object.
			const [paid] = await db.select().from(podcastEpisodes).where(eq(podcastEpisodes.id, podcastEpisodeId))
			expect(Number(paid?.cost)).toBeGreaterThan(0)
			expect((await run()).byteSize).toBe(audioBytes.length)
			expect(record).toHaveBeenCalledTimes(2)
			expect(upload).toHaveBeenCalledTimes(2)
			expect(upload.mock.calls[1]?.[1]).toEqual(audioBytes)
			// verify that the upload retry left the original charge intact
			const [done] = await db.select().from(podcastEpisodes).where(eq(podcastEpisodes.id, podcastEpisodeId))
			expect(done?.cost).toBe(paid?.cost)
			// Simulate an unknown invoice for a different clip and retry the activity.
			await db
				.update(podcastEpisodes)
				.set({ script: { coldOpen: [], segments: [{ transition: [], chapters: [chapter, chapter] }], signOff: [] } })
				.where(eq(podcastEpisodes.id, podcastEpisodeId))
			record.mockResolvedValue({ outcome: "retryable", httpStatus: 503, reason: "upstream unavailable" })
			const retry = (): ReturnType<typeof recordPodcastEpisodeChapter> =>
				inspectionAttempt.run({ rates: {}, metrics: {}, deadline: Infinity }, () =>
					recordPodcastEpisodeChapter({ podcastEpisodeId, billedUserId, position: 1, speechTier: "standard" }),
				)
			await expect(retry()).rejects.toThrow()
			await expect(retry()).rejects.toMatchObject({ isRetryable: false })
			expect(record).toHaveBeenCalledTimes(3)
			// Lose the authorization acknowledgement for a new clip after the database retry window.
			const claimNext = (): ReturnType<typeof claimInspectionSpeech> =>
				inspectionAttempt.run({ rates: {}, metrics: {}, deadline: Infinity }, () =>
					claimInspectionSpeech(podcastEpisodeId, "unknown-dispatch"),
				)
			spyOn(db, "transaction")
				.mockImplementationOnce(transact)
				.mockImplementationOnce(async (save, config) => {
					await transact(save, config)
					throw Object.assign(new Error("authorization lost"), { code: "ECONNRESET" })
				})
			// Keep permission fenced even if the first caller never sees it.
			await expect(claimNext()).rejects.toThrow("authorization lost")
			expect(await claimNext()).toBe("unconfirmed")
			expect(record).toHaveBeenCalledTimes(3)
		})
	},
)

for (const status of ["recording", "failed"] as const) {
	test.skipIf(!isIsolatedInspectionDatabase)(
		`a ${status} episode retains buffered paid speech after activity cancellation`,
		async () => {
			await withInspectionFixture("performance", async ({ charge: { inspectionId, billedUserId }, topicId }) => {
				// Issue a clip while Postgres cannot accept the paid response.
				stubRedisClient()
				const podcastEpisodeId = crypto.randomUUID()
				await db
					.update(inspections)
					.set({ stage: "recording", status: "succeeded" })
					.where(eq(inspections.id, inspectionId))
				// create a recording before the first dispatch
				await db
					.insert(podcastEpisodes)
					.values({ id: podcastEpisodeId, inspectionId, billedUserId, topicId, kind: "inspection" })
				const speechClaim = await inspectionAttempt.run({ rates: {}, metrics: {}, deadline: Infinity }, () =>
					claimInspectionSpeech(podcastEpisodeId, "cancelled-clip"),
				)
				// Lose settlement on either side of the episode closing.
				if (!speechClaim || speechClaim === "unconfirmed") {
					throw new Error("Missing speech claim")
				}
				await db.update(podcastEpisodes).set({ status }).where(eq(podcastEpisodes.id, podcastEpisodeId))
				spyOn(db, "transaction").mockRejectedValueOnce(Object.assign(new Error("offline"), { code: "ECONNRESET" }))
				const speechResult = { costDollars: 0.125, audioBytes: new Uint8Array([4, 5]) }
				await expect(settleInspectionSpeech(podcastEpisodeId, speechClaim, speechResult)).rejects.toThrow("offline")
				// A sweep can settle the response without reopening the episode or dispatching again.
				await maintainInspectionReports(new AbortController().signal)
				await maintainInspectionReports(new AbortController().signal)
				const [episode] = await db.select().from(podcastEpisodes).where(eq(podcastEpisodes.id, podcastEpisodeId))
				expect(episode?.status).toBe(status)
				expect(Number(episode?.cost)).toBe(0.125)
			})
		},
	)
}

test.skipIf(!isIsolatedInspectionDatabase)("late script usage credits the owning episode exactly once", async () => {
	await withInspectionFixture("performance", async ({ charge: { inspectionId, billedUserId }, topicId }) => {
		// Save a draft with pending usage.
		const podcastEpisodeId = crypto.randomUUID()
		await db
			.update(inspections)
			.set({ stage: "recording", status: "succeeded" })
			.where(eq(inspections.id, inspectionId))
		// give the draft its own episode to charge
		await db
			.insert(podcastEpisodes)
			.values({ id: podcastEpisodeId, topicId, billedUserId, inspectionId, kind: "inspection" })
		const attempt = {
			...pendingInspectionModelAttempt(inspectionId, "platform", 1),
			role: "chapter" as const,
			logicalCallId: `script:${podcastEpisodeId}:chapter:1:1`,
		}
		await saveInspectionAttempt(attempt)
		await saveInspectionResult({ ...attempt, durationMs: 99 }, { scriptDraft: "fixture" }, podcastEpisodeId)
		// Keep the reservation while the stored charge is unknown.
		const scope = { scriptReservationOwnerId: billedUserId, resultKey: attempt.logicalCallId }
		const release = spyOn(reservations, "releaseUserSpendReservation").mockResolvedValue(undefined)
		await releaseLateScript(scope, attempt)
		expect(release).not.toHaveBeenCalled()
		// Reconcile twice after the original transaction.
		const receipt = paidInspectionModelAttempt(attempt)
		await Promise.all([saveInspectionAttempt(receipt), saveInspectionAttempt(receipt)])
		// Release from the committed receipt even when the original caller still sees an unknown cost.
		await releaseLateScript(scope, attempt)
		expect(release.mock.calls).toEqual([[{ userId: billedUserId, reservationId: attempt.id }]])
		const [episode] = await db.select().from(podcastEpisodes).where(eq(podcastEpisodes.id, podcastEpisodeId))
		const [inspectionRow] = await db.select().from(inspections).where(eq(inspections.id, inspectionId))
		expect(Number(episode?.cost)).toBe(1)
		expect(Number(inspectionRow?.cost)).toBe(0)
	})
})
