import { afterEach, expect, mock, setSystemTime, spyOn, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { MINUTE_MS } from "@carlnotes/contracts/time"
import { restoreConnectionPool, stubConnectionPool, toTableRow, toTableUpdates } from "@carlnotes/db/connectionPoolStub"
import * as daily from "@carlnotes/db/dailySpendCutoffs"
import * as monthly from "@carlnotes/db/monthlyBudgetCutoffs"
import * as playlist from "@carlnotes/db/recentUpdatesVideo"
import { RECENT_UPDATES_VIDEO_RECORDING_KINDS, recentUpdatesVideoRecordings } from "@carlnotes/db/schema/podcast"
import * as spend from "@carlnotes/db/spends"
import * as store from "@carlnotes/db/store"
import { probeDurationSeconds, runFfmpeg } from "@carlnotes/models/ffmpeg"
import * as litellm from "@carlnotes/models/litellm"
import * as speech from "@carlnotes/models/speech"
import { SPEECH_BYTES_PER_SECOND, toWavBytes } from "@carlnotes/models/speech"
import * as reservations from "@carlnotes/models/spendReservations"
import { saveEnvSettings } from "@carlnotes/server/savedEnvSettings"
import * as podcastEpisodeTheme from "./podcastEpisodeTheme"
import {
	mixRecentUpdatesVideoBookend,
	recordRecentUpdatesVideoBookend,
	settleInterruptedBookend,
	toRecentUpdatesVideoAudioKey,
	toRecentUpdatesVideoTurns,
} from "./recentUpdatesVideoRecording"

const restoreKeys = saveEnvSettings(["LITELLM_MASTER_KEY", "LITELLM_PUBLIC_KEY"])
const INTRO_RECORDING = { id: "key-recentUpdatesVideoIntro", kind: "recentUpdatesVideoIntro" } as const

afterEach(() => {
	// restore the recording worker's credentials, database and model
	restoreKeys()
	setSystemTime()
	restoreConnectionPool()
	mock.restore()
})

test("a visitor with no public speech key gets clips even when the worker has a master key", async () => {
	// authorize the public recent updates video below its cutoff and leave only the worker credential configured
	Bun.env.LITELLM_MASTER_KEY = "test-worker-key"
	delete Bun.env.LITELLM_PUBLIC_KEY
	spyOn(daily, "loadDailySpendCutoffState").mockResolvedValue({
		status: "loaded",
		freePlanSpendCents: 0,
		settings: daily.toSpendControlSettings(daily.NO_SPEND_CONTROL_OVERRIDES),
	})
	spyOn(playlist, "loadRecentUpdatesVideo").mockResolvedValue({
		key: "key",
		names: ["Coffee"],
		chapters: [],
		readerUserId: null,
	})
	const record = spyOn(speech, "recordSpeech").mockRejectedValue(new Error("unexpected speech call"))

	// the unclaimed visitor recording can be tried again once its public key is available
	const { id } = INTRO_RECORDING
	const row = toTableRow(recentUpdatesVideoRecordings, {
		...INTRO_RECORDING,
		status: "queued",
		expiresAt: new Date(Date.now() + 60000).toISOString(),
	})
	const queries = stubConnectionPool(({ text }) => (text.startsWith("select") ? [row] : [[id]]))
	const query = { place: "team", targetId: "team", audience: "visitor", window: "day", anchor: "window" } as const
	expect(await recordRecentUpdatesVideoBookend({ id, query })).toBe(false)
	expect(record).not.toHaveBeenCalled()
	expect(toTableUpdates(queries, "recent_updates_video_recordings").map(({ values }) => values[0])).toEqual(["cutoff"])
})

test("an initially live recent updates video that expires during authorization cannot claim a paid speech call", async () => {
	const now = Date.now()
	const expiresAt = new Date(now + MINUTE_MS)
	setSystemTime(now)
	const { id } = INTRO_RECORDING
	const row = toTableRow(recentUpdatesVideoRecordings, {
		...INTRO_RECORDING,
		status: "queued",
		expiresAt: expiresAt.toISOString(),
	})
	// simulate recording reads and time checks
	const queries = stubConnectionPool(({ text, values }) => {
		if (text.startsWith("select")) {
			return [row]
		}
		expect(text).toMatch(/"expires_at" > \$4/)
		return Date.parse(String(values[3])) < expiresAt.getTime() ? [[id]] : []
	})
	// advance the clock during access verification
	spyOn(playlist, "loadRecentUpdatesVideo").mockImplementation(async () => {
		setSystemTime(expiresAt)
		return { key: "key", names: ["Coffee"], chapters: [], readerUserId: null }
	})
	spyOn(daily, "loadDailySpendCutoffState").mockResolvedValue({
		status: "loaded",
		freePlanSpendCents: 0,
		settings: daily.toSpendControlSettings(daily.NO_SPEND_CONTROL_OVERRIDES),
	})
	spyOn(litellm, "loadUserOrPublicLiteLLMKey").mockResolvedValue("public")
	const record = spyOn(speech, "recordSpeech").mockRejectedValue(new Error("unexpected paid speech"))

	// The claim uses a new clock reading after authorization and the budget checks complete.
	const query = { place: "team", targetId: "team", audience: "visitor", window: "day", anchor: "window" } as const
	expect(await recordRecentUpdatesVideoBookend({ id, query })).toBe(false)
	expect(toTableUpdates(queries, "recent_updates_video_recordings")[0]?.values).toEqual([
		"recording",
		id,
		"queued",
		expiresAt.toISOString(),
	])
	expect(record).not.toHaveBeenCalled()
})

test("the two recent updates video bookends use the window and named Topics, and finish on the speech clock", async () => {
	const directory = await mkdtemp(join(tmpdir(), "recent-updates-video-audio-test-"))
	try {
		const speechPath = join(directory, "speech.wav")
		const themePath = join(directory, "theme.wav")
		await runFfmpeg({
			ffmpegArguments: ["-f", "lavfi", "-i", "sine=frequency=440:duration=1", speechPath],
			timeoutMs: 10000,
		})
		await runFfmpeg({
			ffmpegArguments: ["-f", "lavfi", "-i", "sine=frequency=220:duration=2", themePath],
			timeoutMs: 10000,
		})
		// generate dialogue for each recording kind
		for (const kind of RECENT_UPDATES_VIDEO_RECORDING_KINDS) {
			const turns = toRecentUpdatesVideoTurns("day", ["Coffee", "Tea"], kind)
			expect(new Set(turns.map((turn) => turn.speaker)).size).toBe(2)
			// check the selected dialogue order
			if (kind === "recentUpdatesVideoIntro") {
				expect(turns.map((turn) => turn.text).join(" ")).toContain("Coffee and Tea")
			}
			// mix the audio into the test directory
			const output = join(directory, `${kind}.mp3`)
			await mixRecentUpdatesVideoBookend({
				speechPath,
				audioPath: output,
				themePath,
				durationSeconds: 1,
			})
			expect(await probeDurationSeconds(output)).toBeCloseTo(1, 1)
		}
	} finally {
		await rm(directory, { recursive: true, force: true })
	}
})

test("two workers claim one paid bookend and recover its upload without another speech call", async () => {
	const bytes = toWavBytes(new Uint8Array(SPEECH_BYTES_PER_SECOND))
	let status = "queued"
	let saves = 0
	// Simulate the row's guarded updates on the same state for both activity attempts.
	stubConnectionPool(({ text, values }) => {
		if (text.startsWith("select")) {
			return [
				toTableRow(recentUpdatesVideoRecordings, {
					...INTRO_RECORDING,
					userId: "payer",
					status,
					speech: status === "recorded" ? Buffer.from(bytes) : null,
					expiresAt: new Date(Date.now() + 60000).toISOString(),
				}),
			]
		}
		const next = values[0]
		if (next === "recording") {
			// Derive both guards from the SQL actually emitted for the paid claim.
			expect(text).toMatch(/"status" = \$3/)
			expect(values[2]).toBe("queued")
			expect(text).toMatch(/"expires_at" > \$4/)
		}
		if (next === "recording" && status !== values[2]) {
			return []
		}
		if (next === "recorded") {
			// one failed database write must retry the paid result before encoding
			saves++
			if (saves === 1) {
				throw new Error("database unavailable")
			}
		}
		// save the status on retry
		status = String(next)
		return [["id"]]
	})
	// prepare the spending checks
	spyOn(monthly, "isMonthlyBudgetCutoffPassed").mockResolvedValue(false)
	spyOn(daily, "isUserPastDailySpendCutoff").mockResolvedValue(false)
	spyOn(litellm, "loadUserOrPublicLiteLLMKey").mockResolvedValue("stub-key")
	spyOn(reservations, "reserveUserSpend").mockResolvedValue({ release: async () => {} })
	// observe speech recording
	const recorded = spyOn(speech, "recordSpeech").mockResolvedValue({
		outcome: "recorded",
		audioBytes: bytes,
		inputTokens: 5,
		audioTokens: 15,
	})
	// track spending and object storage
	const charge = spyOn(spend, "recordSpend").mockResolvedValue(undefined)
	spyOn(store, "recordPendingObjectDeletions").mockResolvedValue(undefined)
	spyOn(podcastEpisodeTheme, "loadThemeClips").mockResolvedValue({ intro: null, outro: null })
	// fail the first upload before succeeding
	const upload = spyOn(store, "uploadPodcastEpisodeFile")
		.mockRejectedValueOnce(new Error("upload interrupted"))
		.mockResolvedValue(undefined)
	// set up playlist access
	const access = spyOn(playlist, "loadRecentUpdatesVideo").mockResolvedValue(null)
	const request = {
		id: INTRO_RECORDING.id,
		query: { place: "home", targetId: "payer", window: "week", audience: "user", anchor: "window" } as const,
	}
	// A membership or share revoked while the job waited cannot result in a paid call.
	expect(await recordRecentUpdatesVideoBookend(request)).toBe(false)
	expect(recorded).not.toHaveBeenCalled()
	access.mockResolvedValue({ key: "key", readerUserId: "payer", names: ["Coffee"], chapters: [] })
	const attempts = await Promise.allSettled([
		recordRecentUpdatesVideoBookend(request),
		recordRecentUpdatesVideoBookend(request),
	])
	// check retries and the original charge
	expect(attempts.some((result) => result.status === "rejected")).toBe(true)
	expect(saves).toBe(2)
	expect(recorded).toHaveBeenCalledTimes(1)
	expect(charge).toHaveBeenCalledTimes(1)
	expect(charge.mock.calls[0]?.[0]).toMatchObject({ kind: "recentUpdatesVideoIntro", userId: "payer" })
	// repeat the recording request
	expect(await recordRecentUpdatesVideoBookend(request)).toBe(true)
	expect(await recordRecentUpdatesVideoBookend(request)).toBe(true)
	// verify upload and billing totals
	expect(upload).toHaveBeenCalledTimes(2)
	expect(recorded).toHaveBeenCalledTimes(1)
	expect(charge).toHaveBeenCalledTimes(1)
})

test.each(["expired", "deleted", "ready"])(
	"an upload racing a recording marked %s reports only live audio and retains cleanup",
	async (outcome) => {
		const { id } = INTRO_RECORDING
		const expiresAt = new Date(Date.now() + MINUTE_MS)
		const row = toTableRow(recentUpdatesVideoRecordings, {
			...INTRO_RECORDING,
			status: "recorded",
			expiresAt: expiresAt.toISOString(),
			speech: Buffer.from(toWavBytes(new Uint8Array(SPEECH_BYTES_PER_SECOND))),
		})
		const queries = stubConnectionPool(({ text, values }) => {
			if (text.startsWith("select") && !values.includes("ready")) {
				return [row]
			}
			expect(text).toMatch(/"expires_at" > \$\d+/)
			if (text.startsWith("update")) {
				expect(text).toContain('returning "id"')
				// An expired row is still recorded. A stale update clock would publish it and incorrectly report success.
				if (outcome === "expired") {
					const updateClock = values.at(-1)
					expect(updateClock).toBe(expiresAt.toISOString())
					return Date.parse(String(updateClock)) < expiresAt.getTime() ? [[id]] : []
				}
				return []
			}
			// check the write outcome
			expect(values).toContain("ready")
			return outcome === "ready" && Date.parse(String(values.at(-1))) < expiresAt.getTime() ? [[id]] : []
		})
		// track objects awaiting cleanup
		const pending = new Set<string>()
		const cleanup = spyOn(store, "recordPendingObjectDeletions").mockImplementation(
			async ({ objectKeys, nextTryAt }) => {
				// verify the retry time and remember the keys
				expect(nextTryAt?.getTime()).toBeGreaterThan(expiresAt.getTime())
				for (const key of objectKeys) {
					pending.add(key)
				}
			},
		)
		spyOn(podcastEpisodeTheme, "loadThemeClips").mockResolvedValue({ intro: null, outro: null })
		// observe the upload and pending object
		spyOn(store, "uploadPodcastEpisodeFile").mockImplementation(async ({ key }) => {
			expect(pending.has(key)).toBe(true)
			pending.delete(key)
			// advance the clock for the expired case
			if (outcome === "expired") {
				setSystemTime(expiresAt)
			}
		})

		// The second registration covers a deletion cleared while the upload was outstanding.
		const query = { place: "team", targetId: "team", audience: "visitor", window: "day", anchor: "window" } as const
		expect(await recordRecentUpdatesVideoBookend({ id, query })).toBe(outcome === "ready")
		expect(queries.at(-1)?.values).toContain("ready")
		expect(cleanup).toHaveBeenCalledTimes(2)
		expect([...pending]).toEqual([toRecentUpdatesVideoAudioKey(id)])
	},
)

test.each(["expired", "deleted"])(
	"a paid bookend charge settles once on its original date when its recording is %s",
	async (outcome) => {
		// set the charge time and expiry
		const { id } = INTRO_RECORDING
		const paidAt = new Date("2026-10-31T23:59:00.000Z")
		const expiresAt = new Date(paidAt.getTime() + MINUTE_MS)
		setSystemTime(paidAt)
		// prepare the team request and track spending by charge id
		const query = { place: "team", targetId: "team", audience: "visitor", window: "day", anchor: "window" } as const
		let status: string | null = "queued"
		const ledger = new Map<string, unknown[]>()
		const queries = stubConnectionPool(({ text, values }) => {
			// simulate a live recording lookup
			if (text.startsWith("select")) {
				const isExpired = text.includes('"expires_at" >') && expiresAt.getTime() <= Date.now()
				return status && !isExpired
					? [
							toTableRow(recentUpdatesVideoRecordings, {
								...INTRO_RECORDING,
								status,
								expiresAt: expiresAt.toISOString(),
							}),
						]
					: []
			}
			if (values[0] === "recorded") {
				throw new Error("Cannot store speech")
			}
			if (text.startsWith('insert into "spends"')) {
				// The unique spend ID makes repeated receipts a single ledger entry.
				expect(text).toContain('on conflict ("id") do nothing')
				ledger.set(String(values[0]), values)
				return []
			}
			// Claim and settlement updates each require their current recorded status.
			if (status !== values[2]) {
				return []
			}
			status = String(values[0])
			return [[id]]
		})
		spyOn(playlist, "loadRecentUpdatesVideo").mockResolvedValue({
			key: "key",
			names: ["Coffee"],
			chapters: [],
			readerUserId: null,
		})
		spyOn(daily, "loadDailySpendCutoffState").mockResolvedValue({
			status: "loaded",
			freePlanSpendCents: 0,
			settings: daily.toSpendControlSettings(daily.NO_SPEND_CONTROL_OVERRIDES),
		})
		spyOn(litellm, "loadUserOrPublicLiteLLMKey").mockResolvedValue("public")
		const speechCall = spyOn(speech, "recordSpeech").mockResolvedValue({
			outcome: "recorded",
			audioBytes: new Uint8Array(32),
			inputTokens: 45,
			audioTokens: 30,
		})

		// The activity returns only its receipt to Temporal when the database cannot keep the speech.
		const charge = await recordRecentUpdatesVideoBookend({ id, query })
		if (typeof charge === "boolean") {
			throw new Error("Expected a paid bookend receipt")
		}
		// check the returned amount, time and charge kind
		expect(Object.keys(charge).sort()).toEqual(["costIncurredAt", "dollars", "id", "kind", "userId"])
		expect(charge.dollars).toBeGreaterThan(0)
		expect(charge.costIncurredAt).toBe(paidAt.toISOString())
		expect(charge.kind).toBe(INTRO_RECORDING.kind)
		expect(queries.filter(({ values }) => values[0] === "recorded")).toHaveLength(3)

		// A worker lost before a result arrived is closed without inventing a charge or repeating speech.
		expect(await recordRecentUpdatesVideoBookend({ id, query })).toBe(false)
		await settleInterruptedBookend(id)
		expect(status).toBe("failed")
		expect(ledger.size).toBe(0)
		expect(await recordRecentUpdatesVideoBookend({ id, query })).toBe(false)
		expect(speechCall).toHaveBeenCalledTimes(1)

		// The spend belongs to October whether the November sweep has already deleted the expired row or still owes it.
		setSystemTime(expiresAt)
		if (outcome === "deleted") {
			status = null
		}
		// settle the interrupted recording twice
		await settleInterruptedBookend(id, charge)
		await settleInterruptedBookend(id, charge)
		// require a single spend row
		expect(ledger.size).toBe(1)
		expect(ledger.get(charge.id)).toContain(paidAt.toISOString())
		expect(ledger.get(charge.id)).toContain(charge.dollars)
	},
)
