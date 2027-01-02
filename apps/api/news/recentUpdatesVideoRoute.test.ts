// A stubbed recording job exercises the same authorized API reads as a phone or browser.
import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test"
import type { RecentUpdatesVideoQuery } from "@carlnotes/contracts/recentUpdatesVideo"
import { restoreConnectionPool, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import { loadRecentUpdatesVideoChapter } from "@carlnotes/db/recentUpdatesVideo"
import * as eligible from "@carlnotes/db/recentUpdatesVideoChapters"
import { toRecentUpdatesVideoAnchor } from "@carlnotes/db/recentUpdatesVideoWindow"
import { restoreRedisClient, stubRedisClient } from "@carlnotes/db/redisClientStub"
import * as scope from "@carlnotes/db/topicUpdatesScope"
import * as recording from "@carlnotes/pipeline/podcast/recentUpdatesVideoRecording"
import * as temporal from "@carlnotes/pipeline/temporalClient"
import { sql } from "drizzle-orm"
import * as rate from "../rateLimit"
import { toSignedInApp } from "../testSession"
import * as topicOwners from "../topic/topicOwners"
import { recentUpdatesVideoRoute } from "./recentUpdatesVideoRoute"

const secret = Bun.env.BETTER_AUTH_SECRET
// set up signing and Redis for each test
beforeEach(() => {
	Bun.env.BETTER_AUTH_SECRET = "test-only-window-anchor"
	stubRedisClient()
})
// restore the previous signing secret
afterEach(() => {
	if (secret === undefined) {
		delete Bun.env.BETTER_AUTH_SECRET
	} else {
		Bun.env.BETTER_AUTH_SECRET = secret
	}
	// release the test doubles
	restoreRedisClient()
	restoreConnectionPool()
	mock.restore()
})

function teamWindow(userId: string | null, teamId = "team", until = Date.now()): RecentUpdatesVideoQuery {
	return {
		place: "team",
		targetId: teamId,
		audience: "user",
		window: "day",
		anchor: toRecentUpdatesVideoAnchor({ target: { teamId }, userId, window: "day", until }),
	}
}
const row = {
	chapterId: "chapter",
	topicId: "coffee",
	topicName: "Coffee",
	findingId: "finding",
	podcastEpisodeId: "episode",
	title: "Harvest",
	episodeTitle: "The harvest report",
	sourceUrl: "https://example.com/harvest",
	season: 1,
	episodeNumber: 5,
	position: 0,
	publishedAt: new Date(),
	filmRevision: new Date(),
	startSeconds: 40,
	endSeconds: 65,
}
function stubRecentUpdatesVideo() {
	// Every paid action is replaced. The recording rows are written by the simulated worker.
	const rows = new Map<string, string>()
	stubConnectionPool(({ text, values }) =>
		text.includes('from "recent_updates_video_recordings"')
			? values.flatMap((value) => (rows.has(String(value)) ? [[value, rows.get(String(value)), 4]] : []))
			: [],
	)
	const access = spyOn(scope, "loadTopicUpdatesScope").mockResolvedValue({
		topicIds: { team: sql`select 'coffee' as id`, own: null, subscribed: null },
		readerUserId: null,
		profileReadAccess: "public",
	})
	// control eligibility and workflow availability
	const chapters = spyOn(eligible, "loadRecentUpdatesVideoChapters").mockResolvedValue([row])
	const allowed = spyOn(recording, "isRecentUpdatesVideoSpeechAllowed").mockResolvedValue(true)
	const limit = spyOn(rate, "countSpeechRateLimitHit").mockResolvedValue(true)
	spyOn(temporal, "isWorkflowRunning").mockResolvedValue(false)
	// capture job ids
	const jobs: string[] = []
	const start = spyOn(temporal, "startWorkflowOnce").mockImplementation(async (job) => {
		jobs.push(job.workflowId)
		// mark each requested item ready
		for (const item of (job.args?.[0] ?? []) as recording.RecentUpdatesVideoRecordingInput[]) {
			rows.set(item.id, "ready")
		}
	})
	return { jobs, start, access, chapters, allowed, limit }
}
// send a request as a visitor or signed-in user
function press(userId: string | null, window: RecentUpdatesVideoQuery) {
	const app = userId ? toSignedInApp(recentUpdatesVideoRoute, userId) : recentUpdatesVideoRoute
	return app.request("/recent-updates-video", {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(window),
	})
}

test("the recent updates video delivers the episode title and the recording credit visible to this reader", async () => {
	const fixture = stubRecentUpdatesVideo()
	fixture.allowed.mockResolvedValue(false)
	const owner = { userId: "owner", username: "Roaster", avatarVersion: null, avatarSource: null }
	const team = { teamId: "crew", name: "Coffee Crew", avatarVersion: null }
	const owners = spyOn(topicOwners, "loadTopicOwners").mockImplementation(
		async (ids, reader) => new Map(ids.map((id) => [id, { owner, team: reader === "owner" ? team : null }])),
	)

	// A visitor and a member watching the same film receive the episode page's respective credits.
	for (const reader of [null, "owner"]) {
		const result = await (await press(reader, teamWindow(reader))).json()
		expect(result).toMatchObject({
			chapters: [{ title: "Harvest", episodeTitle: "The harvest report", owner, teamLink: reader ? team : null }],
		})
		expect(owners).toHaveBeenCalledWith(["coffee"], reader)
	}
})

test("a pending response skips chapters and credits, and ready and clips-only responses hydrate only their cut", async () => {
	const fixture = stubRecentUpdatesVideo()
	const owners = spyOn(topicOwners, "loadTopicOwners").mockResolvedValue(new Map())
	const window = teamWindow("owner")
	const later = { ...row, topicId: "tea", chapterId: "later", findingId: "later", publishedAt: new Date(0) }
	fixture.chapters.mockResolvedValue([
		{ ...row, startSeconds: 0, endSeconds: 590 },
		{ ...later, startSeconds: 0, endSeconds: 5 },
	])
	const app = toSignedInApp(recentUpdatesVideoRoute, "owner")
	const status = () => app.request("/recent-updates-video?" + new URLSearchParams(window))

	// Speech is still running, so neither the press nor the next poll needs chapter credits.
	spyOn(temporal, "isWorkflowRunning").mockResolvedValue(true)
	expect(await (await status()).json()).toMatchObject({ status: "pending", chapters: [] })
	expect(await (await press("owner", window)).json()).toMatchObject({ status: "pending", chapters: [] })
	expect(owners).not.toHaveBeenCalled()

	// Two four-second bookends leave room for the first chapter only.
	const ready = await (await status()).json()
	expect(ready.status).toBe("ready")
	expect(ready.chapters.map((chapter: { chapterId: string }) => chapter.chapterId)).toEqual(["chapter"])
	expect(owners).toHaveBeenLastCalledWith(["coffee"], "owner")

	// Without bookends the second whole clip fits.
	const otherWindow = teamWindow("owner", "another-team")
	fixture.allowed.mockResolvedValue(false)
	const clips = await (await press("owner", otherWindow)).json()
	expect(clips.status).toBe("clipsOnly")
	expect(clips.chapters).toHaveLength(2)
	expect(owners).toHaveBeenLastCalledWith(["coffee", "tea"], "owner")
})

test("chapter media rechecks the Finding's newest eligible narration within the signed window", async () => {
	const fixture = stubRecentUpdatesVideo()
	const window = teamWindow("owner")
	const older = { ...row, chapterId: "earlier", publishedAt: new Date(0) }
	fixture.chapters.mockResolvedValue([older, row])

	// Both requests narrow the query to the requested chapter's Finding. Its older narration cannot play.
	expect(await loadRecentUpdatesVideoChapter("owner", window, older.chapterId)).toBeNull()
	expect(await loadRecentUpdatesVideoChapter("owner", window, row.chapterId)).toMatchObject({
		chapterId: row.chapterId,
	})
	expect(fixture.chapters.mock.calls.map(([, chapterId]) => chapterId)).toEqual(["earlier", "chapter"])
})

test("two devices reuse a paid pair even at cutoff; a revised range or Topic name gets its own key", async () => {
	const fixture = stubRecentUpdatesVideo()
	const window = teamWindow("owner")
	expect(await (await press("owner", window)).json()).toMatchObject({ status: "pending" })
	fixture.allowed.mockResolvedValue(false)
	expect(await (await press("owner", teamWindow("owner"))).json()).toMatchObject({
		status: "ready",
		intro: { durationSeconds: 4 },
	})
	expect(fixture.limit).toHaveBeenCalledTimes(1)
	expect(fixture.start).toHaveBeenCalledTimes(1)
	// vary the available chapters and recording permission
	fixture.chapters.mockResolvedValue([{ ...row, endSeconds: 62 }])
	expect(await (await press("owner", window)).json()).toMatchObject({ status: "clipsOnly" })
	fixture.allowed.mockResolvedValue(true)
	await press("owner", window)
	fixture.chapters.mockResolvedValue([{ ...row, topicName: "Harvest news", endSeconds: 62 }])
	await press("owner", window)
	// compare the workflow ids
	expect(new Set(fixture.jobs).size).toBe(3)
})
test("visitor, reader, and public page have separate recordings; revoked and expired windows cannot return media", async () => {
	// prepare a team window for the access checks
	const fixture = stubRecentUpdatesVideo()
	const window = teamWindow(null)
	await press(null, window)
	// both audience selections for a signed-out visitor reuse the same public pair
	expect(await (await press(null, { ...window, audience: "visitor" })).json()).toMatchObject({ status: "ready" })
	await press(null, teamWindow(null, "other-team"))
	await press("reader", teamWindow("reader"))
	expect(new Set(fixture.jobs).size).toBe(3)
	expect(fixture.allowed.mock.calls.map((args) => args[0])).toEqual([null, null, "reader"])
	const response = (await (await press(null, window)).json()) as { intro: { url: string } }
	// Granted access cannot rescue an expired anchor or an anchor issued to a different reader.
	fixture.access.mockClear()
	expect((await press(null, teamWindow(null, "team", Date.now() - 2 * 86400000))).status).toBe(404)
	expect((await press(null, teamWindow("member"))).status).toBe(404)
	expect(fixture.access).not.toHaveBeenCalled()

	// A valid anchor still requires current access to each media request.
	fixture.access.mockResolvedValue(null)
	for (const path of [
		response.intro.url,
		"/api/recent-updates-video/media/chapter/captions?" + new URLSearchParams(window),
		"/api/recent-updates-video/media/chapter/film?" + new URLSearchParams(window),
	]) {
		expect((await recentUpdatesVideoRoute.request(path.replace(/^\/api/, ""))).status).toBe(404)
	}
	expect(fixture.start).toHaveBeenCalledTimes(3)
})
