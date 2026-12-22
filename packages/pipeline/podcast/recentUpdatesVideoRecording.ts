// record and mix the two spoken bookends, carrying each paid result through a failed encode or upload
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { PodcastEpisodeTurn } from "@carlnotes/contracts/payloads"
import type { RecentUpdatesVideoQuery } from "@carlnotes/contracts/recentUpdatesVideo"
import { MINUTE_MS } from "@carlnotes/contracts/time"
import type { TopicUpdatesWindow } from "@carlnotes/contracts/topicUpdates"
import { db } from "@carlnotes/db"
import {
	isDailySpendCutoffPassed,
	isUserPastDailySpendCutoff,
	loadDailySpendCutoffState,
} from "@carlnotes/db/dailySpendCutoffs"
import { isMonthlyBudgetCutoffPassed } from "@carlnotes/db/monthlyBudgetCutoffs"
import { loadRecentUpdatesVideo } from "@carlnotes/db/recentUpdatesVideo"
import { recentUpdatesVideoRecordings as recordings } from "@carlnotes/db/schema/podcast"
import { users } from "@carlnotes/db/schema/users"
import { recordSpend } from "@carlnotes/db/spends"
import { recordPendingObjectDeletions, uploadPodcastEpisodeFile } from "@carlnotes/db/store"
import { speechCost } from "@carlnotes/models/budget"
import { runFfmpeg } from "@carlnotes/models/ffmpeg"
import { loadUserOrPublicLiteLLMKey } from "@carlnotes/models/litellm"
import {
	maxSpokenAnswerDollars,
	recordSpeech,
	SPEECH_BYTES_PER_SECOND,
	WAV_HEADER_BYTES,
} from "@carlnotes/models/speech"
import { reserveUserSpend } from "@carlnotes/models/spendReservations"
import { runWithRetries } from "@carlnotes/server/retry"
import { and, eq, gt, inArray, lte } from "drizzle-orm"
import { loadThemeClips } from "./podcastEpisodeTheme"

export type RecentUpdatesVideoRecordingInput = { id: string; query: RecentUpdatesVideoQuery }

// Temporal can retain a known charge without retaining the reader's script or speech in its history.
type BookendCharge = {
	id: string
	kind: (typeof recordings.$inferSelect)["kind"]
	userId: string | null
	dollars: number
	costIncurredAt: string
}

/** Returns Carl and Vienna's short script for the selected window. */
export function toRecentUpdatesVideoTurns(
	window: TopicUpdatesWindow,
	topicNames: string[],
	kind: (typeof recordings.$inferSelect)["kind"],
): PodcastEpisodeTurn[] {
	if (kind === "recentUpdatesVideoOutro") {
		return [
			{ speaker: "cohost", text: "That’s your Brews News." },
			{ speaker: "host", text: "Thanks for watching. See you at the next brew." },
		]
	}
	const period = { hour: "this hour", day: "today", week: "this week" }[window]
	const list = new Intl.ListFormat("en", { style: "long", type: "conjunction" }).format(topicNames)
	return [
		{ speaker: "host", text: `Welcome to Brews News. Here’s what’s brewing ${period}.` },
		{ speaker: "cohost", text: `We’re checking in on ${list}. Let’s watch.` },
	]
}

/** Checks the applicable podcast cutoffs before spending on a new bookend. */
export async function isRecentUpdatesVideoSpeechAllowed(userId: string | null): Promise<boolean> {
	if (!userId) {
		return !isDailySpendCutoffPassed(await loadDailySpendCutoffState(), "podcastEpisodes")
	}
	const [daily, monthly] = await Promise.all([
		isUserPastDailySpendCutoff(userId, "podcastEpisodes"),
		isMonthlyBudgetCutoffPassed(userId, "podcastEpisodes"),
	])
	return !daily && !monthly
}

/** Makes one paid speech call per claimed row, then encodes and uploads its private audio. */
export async function recordRecentUpdatesVideoBookend(
	{ id, query }: RecentUpdatesVideoRecordingInput,
	signal?: AbortSignal,
): Promise<boolean | BookendCharge> {
	// read the current recording
	const [row] = await db
		.select()
		.from(recordings)
		.where(and(eq(recordings.id, id), gt(recordings.expiresAt, new Date())))
	// reject missing or unavailable rows
	if (!row || row.status === "failed" || row.status === "recording") {
		return false
	}
	// reuse a ready recording
	if (row.status === "ready") {
		return true
	}

	// Resume a paid recording without another speech call.
	const speech = row.speech ?? (await recordQueuedSpeech(row, query))
	return speech instanceof Uint8Array ? publishRecording(row, speech, signal) : (speech ?? false)
}

async function recordQueuedSpeech(
	row: typeof recordings.$inferSelect,
	query: RecentUpdatesVideoQuery,
): Promise<Uint8Array | BookendCharge | null> {
	const { id } = row
	// Recompute membership, held Topics, chapter access and names when the worker is ready to speak.
	const recentUpdatesVideo = await loadRecentUpdatesVideo(row.userId, query)
	if (!recentUpdatesVideo || id !== `${recentUpdatesVideo.key}-${row.kind}`) {
		return null
	}
	// build the dialogue and check spending cutoffs
	const turns = toRecentUpdatesVideoTurns(query.window, recentUpdatesVideo.names, row.kind)
	if (!(await isRecentUpdatesVideoSpeechAllowed(row.userId))) {
		await setQueuedRecordingCutoff(id)
		return null
	}
	// keep a visitor's recording on the budgeted public key even when the worker has a master key
	const litellmApiKey = await loadUserOrPublicLiteLLMKey(row.userId)
	if (!litellmApiKey) {
		await setQueuedRecordingCutoff(id)
		return null
	}

	// hold the signed-in reader's share of the monthly budget until the call settles
	const reservation = row.userId
		? await reserveUserSpend({
				userId: row.userId,
				kind: "recentUpdatesVideo",
				maxDollars: maxSpokenAnswerDollars(turns.map((turn) => turn.text).join(" ").length),
			})
		: null
	if (reservation === "rejected") {
		await setQueuedRecordingCutoff(id)
		return null
	}
	try {
		// keep the recording claimed across a worker interruption to prevent a second speech call
		const [claim] = await db
			.update(recordings)
			.set({ status: "recording" })
			.where(and(eq(recordings.id, id), eq(recordings.status, "queued"), gt(recordings.expiresAt, new Date())))
			.returning({ id: recordings.id })
		// stop unless the recording is still queued and unexpired
		if (!claim) {
			return null
		}
		// record speech and handle a failed result
		const result = await recordSpeech({ turns, speechTier: "standard", litellmApiKey })
		if (result.outcome !== "recorded") {
			await db.update(recordings).set({ status: "failed" }).where(eq(recordings.id, id))
			return null
		}

		// retry only the database transaction after the provider has returned billable speech
		const charge: BookendCharge = {
			id: crypto.randomUUID(),
			kind: row.kind,
			userId: row.userId,
			costIncurredAt: new Date().toISOString(),
			dollars: speechCost({ speechTier: "standard", inputTokens: result.inputTokens, audioTokens: result.audioTokens }),
		}
		try {
			await runWithRetries({
				attempts: 3,
				delayMs: 500,
				runAttempt: () =>
					db.transaction(async (transaction) => {
						// A late provider result can settle a claim that a replacement worker already closed.
						await transaction
							.update(recordings)
							.set({ status: "recorded", speech: result.audioBytes })
							.where(and(eq(recordings.id, id), inArray(recordings.status, ["recording", "failed"])))
						await recordSpend({ ...charge, costIncurredAt: new Date(charge.costIncurredAt) }, transaction)
					}),
			})
		} catch {
			// The activity result checkpoints the charge for a separate database-only retry.
			return charge
		}
		return result.audioBytes
	} finally {
		await reservation?.release()
	}
}

/** Closes an interrupted claim and settles any known charge, even after the recording expires. */
export async function settleInterruptedBookend(recordingId: string, charge?: BookendCharge): Promise<void> {
	await db.transaction(async (transaction) => {
		// A worker lost during the provider call leaves an unknown outcome. Keep clips available without calling again.
		await transaction
			.update(recordings)
			.set({ status: "failed" })
			.where(and(eq(recordings.id, recordingId), eq(recordings.status, "recording")))
		if (!charge) {
			return
		}

		// Deleted accounts have their spend removed by cascade. An expired recent updates video still owes its original
		// charge.
		if (charge.userId) {
			// verify the payer still exists
			const [payer] = await transaction.select({ id: users.id }).from(users).where(eq(users.id, charge.userId))
			if (!payer) {
				return
			}
		}
		// write the recording spend
		await recordSpend({ ...charge, costIncurredAt: new Date(charge.costIncurredAt) }, transaction)
	})
}

// Resume here after a paid speech call, even if the earlier encode or upload failed.
async function publishRecording(
	row: typeof recordings.$inferSelect,
	speech: Uint8Array,
	signal?: AbortSignal,
): Promise<boolean> {
	// prepare the audio key and temporary directory
	const id = row.id
	const audioKey = toRecentUpdatesVideoAudioKey(id)
	const durationSeconds = (speech.byteLength - WAV_HEADER_BYTES) / SPEECH_BYTES_PER_SECOND
	const directory = await mkdtemp(join(tmpdir(), "brews-news-"))
	try {
		// write the recorded speech
		const speechPath = join(directory, "speech.wav")
		const audioPath = join(directory, "bookend.mp3")
		await Bun.write(speechPath, speech)
		// choose the theme and mix the audio
		const themes = await loadThemeClips()
		const theme = row.kind === "recentUpdatesVideoIntro" ? themes.intro : themes.outro
		await mixRecentUpdatesVideoBookend({ speechPath, audioPath, themePath: theme?.path, durationSeconds, signal })

		// A live upload has at most a minute. Its deletion waits past that last possible write, even if the worker dies.
		const deadline = AbortSignal.timeout(MINUTE_MS)
		const uploadSignal = signal ? AbortSignal.any([signal, deadline]) : deadline
		const cleanup = { handle: db, objectKeys: [audioKey], nextTryAt: new Date(row.expiresAt.getTime() + 2 * MINUTE_MS) }
		await recordPendingObjectDeletions(cleanup)
		// check expiry before uploading
		if (row.expiresAt.getTime() <= Date.now()) {
			return false
		}
		try {
			// send the audio with the bounded signal
			await uploadPodcastEpisodeFile({
				key: audioKey,
				filePath: audioPath,
				contentType: "audio/mpeg",
				signal: uploadSignal,
			})
		} finally {
			// A storage write can succeed even if the final acknowledgement fails. Restore cleanup if a sweep cleared it.
			await recordPendingObjectDeletions(cleanup)
		}

		// A sweep or another publisher may have won while this worker mixed or uploaded the audio.
		const [published] = await db
			.update(recordings)
			.set({ status: "ready", speech: null, durationSeconds })
			.where(and(eq(recordings.id, id), eq(recordings.status, "recorded"), gt(recordings.expiresAt, new Date())))
			.returning({ id: recordings.id })
		// accept a successful publication
		if (published) {
			return true
		}
		// check for concurrent publication
		const [ready] = await db
			.select({ id: recordings.id })
			.from(recordings)
			.where(and(eq(recordings.id, id), eq(recordings.status, "ready"), gt(recordings.expiresAt, new Date())))
		return Boolean(ready)
	} finally {
		// remove temporary audio files
		await rm(directory, { recursive: true, force: true })
	}
}

// a cutoff releases an unclaimed bookend for a later press
async function setQueuedRecordingCutoff(id: string): Promise<void> {
	await db
		.update(recordings)
		.set({ status: "cutoff" })
		.where(and(eq(recordings.id, id), eq(recordings.status, "queued")))
}

/** Mixes the theme quietly beneath the speech, ending at the last word. */
export async function mixRecentUpdatesVideoBookend({
	speechPath,
	audioPath,
	themePath,
	durationSeconds,
	signal,
}: {
	speechPath: string
	audioPath: string
	// configure theme duration and cancellation
	themePath?: string
	durationSeconds: number
	signal?: AbortSignal
}): Promise<void> {
	// build the audio inputs
	const args = ["-y", "-i", speechPath]
	if (themePath) {
		// bound the theme fade
		const fade = Math.min(1, durationSeconds / 2)
		args.push(
			"-i",
			themePath,
			"-filter_complex",
			`[1:a]atrim=duration=${durationSeconds},volume=-18dB,afade=t=in:d=${fade},afade=t=out:st=${durationSeconds - fade}:d=${fade}[music];[0:a][music]amix=inputs=2:duration=first:normalize=0,loudnorm=I=-16:TP=-1.5:LRA=11[mixed]`,
			"-map",
			"[mixed]",
		)
	}
	await runFfmpeg({
		ffmpegArguments: [...args, "-ac", "1", "-ar", "44100", "-c:a", "libmp3lame", "-b:a", "64k", audioPath],
		timeoutMs: 60000,
		signal,
	})
}

/** Names the private object of a single recording. */
export function toRecentUpdatesVideoAudioKey(id: string): string {
	return `recent-updates-video/${id}.mp3`
}

/** Clears expired recordings and any recoverable speech after the last window that could use them. */
export async function deleteExpiredRecentUpdatesVideoRecordings(): Promise<void> {
	await db.delete(recordings).where(lte(recordings.expiresAt, new Date()))
}
