import { createHash } from "node:crypto"
import { type DbTransaction, db } from "@carlnotes/db"
import { deleteRedisKeys, existingRedisKeys, readRedisJson, saveRedisJson } from "@carlnotes/db/redis"
import { inspectionSteps } from "@carlnotes/db/schema/inspections"
import { podcastEpisodes } from "@carlnotes/db/schema/podcast"
import { inspectionAttempt, isTransientDependency } from "@carlnotes/server/inspectionRetry"
import { reportError } from "@carlnotes/server/monitoring"
import { decryptPrivateText, encryptPrivateText } from "@carlnotes/server/privateText"
import { and, eq, gt, sql } from "drizzle-orm"
import { loadInspectionMediaBilledUserId } from "../inspections/inspectionMediaAccess"
import { readInspectionRevision } from "./inspectionRevision"

async function allowRevision(
	transaction: DbTransaction,
	status: string | undefined,
	inspectionId: string | null | undefined,
	podcastEpisodeId: string,
	objectKey?: string,
): Promise<boolean> {
	if (status === "recording") {
		return true
	}
	if (status !== "published" || (objectKey && !objectKey.includes("/resumed/"))) {
		return false
	}
	// Reject any clip after the draft was retired.
	return !!(await readInspectionRevision(inspectionId, podcastEpisodeId, transaction))
}
// Store only the dispatch reference while a provider response is pending.
type SpeechClaim = { inspectionId: string; stepKey: string; dispatchId: string; audioBytes?: Uint8Array }
type SpeechPayload = { dispatchId: string; isReserved?: boolean; audio?: string }
type SpeechRecording = { costDollars: number; audioBytes: Uint8Array }
const SPEECH_RECOVERY_TTL_MS = 60 * 60 * 1000

/** Reserve a single provider dispatch for a clip, or recover its paid audio after a failed upload. */
export async function claimInspectionSpeech(
	podcastEpisodeId: string,
	objectKey: string,
): Promise<SpeechClaim | "unconfirmed" | undefined> {
	if (!inspectionAttempt.getStore()) {
		return
	}
	// Keep the dispatch identity stable if the database acknowledgement is lost.
	const dispatchId = crypto.randomUUID()
	const clipId = createHash("sha256").update(objectKey).digest("hex")
	const stepKey = `episode:${podcastEpisodeId}:speech:${clipId}`
	const speechClaim: SpeechClaim | "unconfirmed" = await db.transaction(async (transaction) => {
		// Serialize attempts with recording cancellation and settlement.
		const [episode] = await transaction
			.select({
				inspectionId: podcastEpisodes.inspectionId,
				topicId: podcastEpisodes.topicId,
				status: podcastEpisodes.status,
			})
			.from(podcastEpisodes)
			.where(eq(podcastEpisodes.id, podcastEpisodeId))
			.for("update")
		// A dispatch for a replacement may read only its own staged audio.
		const allowed = await allowRevision(
			transaction,
			episode?.status,
			episode?.inspectionId,
			podcastEpisodeId,
			objectKey,
		)
		// Recheck access for every clip, including a resumed edition.
		if (
			!episode?.inspectionId ||
			!episode.topicId ||
			!allowed ||
			!(await loadInspectionMediaBilledUserId(episode.inspectionId, transaction))
		) {
			throw new Error("Inspection recording ended")
		}
		// look up the dispatch under the episode lock
		const { inspectionId, topicId } = episode
		const [speechStepRow] = await transaction
			.select({ payload: inspectionSteps.payload })
			.from(inspectionSteps)
			.where(speechStep({ inspectionId, stepKey }))
		// Never repeat a pending dispatch or a completed clip whose upload was acknowledged.
		if (speechStepRow) {
			const speechPayload = speechStepRow.payload as SpeechPayload | null
			if (speechPayload?.audio) {
				return {
					inspectionId,
					stepKey,
					dispatchId: speechPayload.dispatchId,
					audioBytes: new Uint8Array(Buffer.from(speechPayload.audio, "base64")),
				}
			}
			if (!speechPayload?.dispatchId) {
				return "unconfirmed"
			}
			return { inspectionId, stepKey, dispatchId: speechPayload.isReserved ? dispatchId : speechPayload.dispatchId }
		}
		// claim the clip before contacting the provider
		await transaction
			.insert(inspectionSteps)
			.values({ inspectionId, topicId, stepKey, revision: 0, payload: { dispatchId, isReserved: true } })
		return { inspectionId, stepKey, dispatchId }
	})
	// Recover paid audio left by a database outage without making another dispatch.
	if (speechClaim === "unconfirmed" || speechClaim.audioBytes) {
		return speechClaim
	}
	// recover an issued clip only from a matching response
	if (speechClaim.dispatchId !== dispatchId) {
		return (await recoverInspectionSpeech(podcastEpisodeId, speechClaim)) ?? "unconfirmed"
	}
	// authorize one caller before it leaves for the provider
	await authorizeSpeechDispatch(speechClaim, podcastEpisodeId)
	return speechClaim
}

// A retry can take over a reservation only until an attempt has permission to contact the provider.
async function authorizeSpeechDispatch(speechClaim: SpeechClaim, podcastEpisodeId: string): Promise<void> {
	await db.transaction(async (transaction) => {
		// Check cancellation between reservation and dispatch under the original episode lock.
		const [episode] = await transaction
			.select({ status: podcastEpisodes.status })
			.from(podcastEpisodes)
			.where(and(eq(podcastEpisodes.id, podcastEpisodeId), eq(podcastEpisodes.inspectionId, speechClaim.inspectionId)))
			.for("update")
		// Require the same edition to still be eligible for recording.
		if (!(await allowRevision(transaction, episode?.status, speechClaim.inspectionId, podcastEpisodeId))) {
			throw new Error("Inspection recording ended")
		}
		// Read the reservation after locking the episode.
		const [speechStepRow] = await transaction
			.select({ payload: inspectionSteps.payload })
			.from(inspectionSteps)
			.where(speechStep(speechClaim))
			.for("update")
		// allow an acknowledgement retry by the same caller
		const speechPayload = speechStepRow?.payload as SpeechPayload | null
		if (!speechPayload?.isReserved) {
			if (speechPayload?.dispatchId === speechClaim.dispatchId && !speechPayload.audio) {
				return
			}
			throw new Error("Inspection speech already dispatched")
		}
		// mark the dispatch as issued before the network call
		await transaction
			.update(inspectionSteps)
			.set({ payload: { dispatchId: speechClaim.dispatchId }, createdAt: sql`now()` })
			.where(speechStep(speechClaim))
	})
}

/** Settle paid clips even if cancellation or a lost acknowledgement ended recording before the next retry. */
export async function settleBufferedInspectionSpeech(signal: AbortSignal): Promise<void> {
	// Include the original dispatch time as well as the buffer's lifetime after the response.
	const since = new Date(Date.now() - 2 * SPEECH_RECOVERY_TTL_MS)
	let after: Pick<SpeechClaim, "inspectionId" | "stepKey"> | undefined
	const pageSize = 100
	// Seek by immutable identifiers even when settlement changes which rows qualify.
	while (true) {
		signal.throwIfAborted()
		const page = await loadSpeechPage(since, pageSize, after)
		await recoverSpeechPage(page, signal)
		// Stop after consuming the last page.
		if (page.length < pageSize) {
			return
		}
		after = page.at(-1)
	}
}

function loadSpeechPage(since: Date, pageSize: number, after?: Pick<SpeechClaim, "inspectionId" | "stepKey">) {
	const later = after
		? sql`(${inspectionSteps.inspectionId},${inspectionSteps.stepKey})>(${after.inspectionId},${after.stepKey})`
		: undefined
	return db
		.select({
			inspectionId: inspectionSteps.inspectionId,
			stepKey: inspectionSteps.stepKey,
			payload: inspectionSteps.payload,
			podcastEpisodeId: podcastEpisodes.id,
		})
		.from(inspectionSteps)
		.innerJoin(podcastEpisodes, eq(podcastEpisodes.inspectionId, inspectionSteps.inspectionId))
		.where(
			and(
				gt(inspectionSteps.createdAt, since),
				later,
				eq(inspectionSteps.cost, "0"),
				sql`starts_with(${inspectionSteps.stepKey}, 'episode:' || ${podcastEpisodes.id} || ':speech:')`,
			),
		)
		.orderBy(inspectionSteps.inspectionId, inspectionSteps.stepKey)
		.limit(pageSize)
}

async function recoverSpeechPage(
	candidates: Awaited<ReturnType<typeof loadSpeechPage>>,
	signal: AbortSignal,
): Promise<void> {
	const issued = []
	// Never issue new speech or reopen an episode during recovery.
	for (const { payload, podcastEpisodeId, inspectionId, stepKey } of candidates) {
		signal.throwIfAborted()
		const speechPayload = payload as SpeechPayload | null
		if (!speechPayload?.dispatchId || speechPayload.isReserved || speechPayload.audio) {
			continue
		}
		issued.push({ inspectionId, stepKey, dispatchId: speechPayload.dispatchId, podcastEpisodeId })
	}
	// Pipeline only the lookup. Load and settle each paid response individually.
	signal.throwIfAborted()
	const buffered = await existingRedisKeys(issued.map(speechRecoveryKey))
	if (!buffered) {
		reportError(new Error("Inspection speech buffer check failed"), "inspection", { step: "speech" })
		return
	}
	// Recover only confirmed buffers in the order they were read.
	for (const claim of issued) {
		signal.throwIfAborted()
		if (!buffered.has(speechRecoveryKey(claim))) {
			continue
		}
		// A failed buffer read leaves the dispatch fenced for the next sweep.
		try {
			await recoverInspectionSpeech(claim.podcastEpisodeId, claim)
		} catch {
			reportError(new Error("Inspection speech recovery failed"), "inspection", { step: "speech" })
		}
	}
}

async function recoverInspectionSpeech(
	podcastEpisodeId: string,
	speechClaim: SpeechClaim,
): Promise<SpeechClaim | undefined> {
	const key = speechRecoveryKey(speechClaim)
	const encrypted = await readRedisJson<string>(key)
	const recovered = encrypted && decryptPrivateText(encrypted)
	if (!recovered) {
		return
	}
	// Require the original dispatch and episode before settling the buffered response.
	const bufferedSpeech = JSON.parse(recovered) as {
		dispatchId: string
		stepKey: string
		audio: string
		costDollars: number
	}
	if (bufferedSpeech.dispatchId !== speechClaim.dispatchId || bufferedSpeech.stepKey !== speechClaim.stepKey) {
		throw new Error("Inspection speech identity changed")
	}
	// save the debit before removing the recovery copy
	const audioBytes = new Uint8Array(Buffer.from(bufferedSpeech.audio, "base64"))
	await commitInspectionSpeech(podcastEpisodeId, speechClaim, { audioBytes, costDollars: bufferedSpeech.costDollars })
	await deleteRedisKeys(key)
	return { ...speechClaim, audioBytes }
}

function speechRecoveryKey(speechClaim: SpeechClaim): string {
	return `inspection-speech:${speechClaim.inspectionId}:${speechClaim.dispatchId}`
}

/** Keep the encrypted clip and episode debit atomic until the object store acknowledges the audio. */
export async function settleInspectionSpeech(
	podcastEpisodeId: string,
	speechClaim: SpeechClaim,
	recording?: SpeechRecording,
): Promise<void> {
	try {
		await commitInspectionSpeech(podcastEpisodeId, speechClaim, recording)
	} catch (error) {
		if (!recording || !(isTransientDependency(error, "postgres") || inspectionAttempt.getStore()?.signal?.aborted)) {
			throw error
		}
		// Buffer the paid response only if the Postgres retry window has expired.
		const { dispatchId, stepKey } = speechClaim
		const key = speechRecoveryKey(speechClaim)
		const audio = Buffer.from(recording.audioBytes).toString("base64")
		const value = encryptPrivateText(JSON.stringify({ dispatchId, stepKey, costDollars: recording.costDollars, audio }))
		await saveRedisJson({ key, value, ttlMs: SPEECH_RECOVERY_TTL_MS })
		// Redis writes are best effort. Drain directly if no recovery copy was saved.
		if ((await readRedisJson(key)) !== value) {
			await commitInspectionSpeech(podcastEpisodeId, speechClaim, recording)
			return
		}
		throw error
	}
}

async function commitInspectionSpeech(
	podcastEpisodeId: string,
	speechClaim: SpeechClaim,
	recording?: SpeechRecording,
): Promise<void> {
	await db.transaction(async (transaction) => {
		// Bound the lock wait inside Postgres as well as at the caller.
		const remainingMs = Math.max(1, Math.floor((inspectionAttempt.getStore()?.deadline ?? Infinity) - Date.now()))
		const lockLimitMs = Math.min(remainingMs, 5000)
		await transaction.execute(sql`select set_config('lock_timeout',${String(lockLimitMs)},true)`)
		// Lock in the same order as a dispatch and check ownership before undoing a rejected request.
		const [episode] = await transaction
			.select({ id: podcastEpisodes.id, status: podcastEpisodes.status })
			.from(podcastEpisodes)
			.where(and(eq(podcastEpisodes.id, podcastEpisodeId), eq(podcastEpisodes.inspectionId, speechClaim.inspectionId)))
			.for("update")
		if (!episode) {
			throw new Error("Inspection recording removed")
		}
		// check this exact clip and its caller before settlement
		const [step] = await transaction
			.select({ payload: inspectionSteps.payload })
			.from(inspectionSteps)
			.where(speechStep(speechClaim))
			.for("update")
		// ignore a replayed debit or a superseded dispatch
		const speechPayload = step?.payload as SpeechPayload | null
		if (!speechPayload || speechPayload.dispatchId !== speechClaim.dispatchId || speechPayload.audio) {
			return
		}
		// Release a known rejection so the next activity may try again.
		if (!recording) {
			await transaction.delete(inspectionSteps).where(speechStep(speechClaim))
			return
		}
		// save the clip with the amount that paid for it
		const cost = recording.costDollars.toFixed(6)
		const audio = Buffer.from(recording.audioBytes).toString("base64")
		await transaction
			.update(inspectionSteps)
			.set({
				cost,
				payload:
					episode.status === "recording" ||
					(episode.status === "published" &&
						(await readInspectionRevision(speechClaim.inspectionId, podcastEpisodeId, transaction)))
						? { dispatchId: speechClaim.dispatchId, audio }
						: true,
			})
			.where(speechStep(speechClaim))
		// charge the episode in the same transaction
		await transaction
			.update(podcastEpisodes)
			.set({ cost: sql`${podcastEpisodes.cost}+${cost}` })
			.where(eq(podcastEpisodes.id, podcastEpisodeId))
	})
}

/** Discard the temporary audio after upload, retaining the debit as a fence. */
export async function clearInspectionSpeech(speechClaim: SpeechClaim): Promise<void> {
	await db.update(inspectionSteps).set({ payload: true }).where(speechStep(speechClaim))
}

function speechStep({ inspectionId, stepKey }: Pick<SpeechClaim, "inspectionId" | "stepKey">): ReturnType<typeof and> {
	return and(eq(inspectionSteps.inspectionId, inspectionId), eq(inspectionSteps.stepKey, stepKey))
}
