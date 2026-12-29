import { Database, type SQLQueryBindings } from "bun:sqlite"
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import type { DashboardSeries } from "@carlnotes/contracts/dashboards"
import type { PlatformDashboardSelection, PlatformDashboardSummary } from "@carlnotes/contracts/platformDashboard"
import { restoreConnectionPool, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import * as rows from "@carlnotes/db/platformDashboardSnapshots"
import { restoreRedisClient, stubRedisClient } from "@carlnotes/db/redisClientStub"
import * as aiSummary from "@carlnotes/pipeline/dashboardAiSummary"
import * as rebuild from "@carlnotes/pipeline/dashboardRebuild"
import * as writer from "@carlnotes/pipeline/platformDashboardAiSummary"
import { buildPlatformDashboardActivity, writePlatformDashboardAiSummaryActivity } from "./platformDashboard"

const day = "2026-11-10"
afterEach(() => {
	restoreConnectionPool()
	restoreRedisClient()
	mock.restore()
})

// Execute the real eligibility joins against public, teamless, privately owned and multiply held fixtures.
function fixture() {
	// create the in-memory database and shared place columns
	const db = new Database(":memory:")
	const place =
		"day text, place_key text, country text, region text, city text, postal_code text, metro_code text, latitude text, longitude text"
	// seed the dashboard with public and restricted content and traffic
	db.exec(`
 CREATE TABLE topics(id text primary key,name text, visibility text,team_id text);
 CREATE TABLE topic_repositories(topic_id text primary key,owner_id text,github_repository_id int,github_grant_id text,repository_visibility text,pause_reason text,access_change text);
 CREATE TABLE github_repository_grants(id text primary key,owner_id text,github_repository_id int,revoked_at text);
 CREATE TABLE teams(id text primary key,is_public int);
 CREATE TABLE team_topics(topic_id text,team_id text);
 CREATE TABLE findings(id text primary key,topic_id text,resource_id text);
 CREATE TABLE resources(id text primary key,title text);
 CREATE TABLE topic_posts(id text primary key,topic_id text,title text,published_at text);
 CREATE TABLE episodes(id text primary key,topic_id text,title text,status text,season int,number int);
 CREATE TABLE topic_videos(id text primary key,episode_id text,status text,film_key text);
 CREATE TABLE daily_view_counts(item_id text,item_kind text,view_count int,viewer_sketch blob,${place});
 CREATE TABLE daily_play_counts(podcast_episode_id text,format text,play_count int,listener_sketch blob,${place});
 INSERT INTO teams VALUES('public',1),('private',0);
 INSERT INTO topics VALUES('b','Coffee','public','public'),('a','Coffee','public',null),('secret','Hidden','public','private'),('invite','Invite','invite','public'),('private','Private','private',null);
 INSERT INTO topics VALUES('repo','Private repo','public',null),('revoked','Revoked repo','public',null);
 INSERT INTO topic_repositories VALUES('repo','owner',1,null,'private',null,null),('revoked','owner',2,'grant','public',null,null);
 INSERT INTO github_repository_grants VALUES('grant','owner',2,'2026-11-09');
 INSERT INTO team_topics VALUES('secret','public'),('a','public');
 INSERT INTO resources VALUES('r','A finding');
 INSERT INTO findings VALUES('f','b','r'),('hidden-f','secret','r');
 INSERT INTO topic_posts VALUES('p','b','A post','published'),('draft','b','Draft',null);
 INSERT INTO episodes VALUES('e','b','Episode','published',2026,1),('no-film','b','Audio only','published',2026,2),('draft','b','Draft','recording',2026,3),('secret','secret','Hidden','published',2026,4);
 INSERT INTO episodes VALUES('repo-episode','repo','Private inspection','published',2026,1);
 INSERT INTO topic_videos VALUES('v','e','ready','film.mp4'),('no','no-film','rendering','old.mp4'),('s','secret','ready','secret.mp4');
 INSERT INTO daily_view_counts(item_id,item_kind,day,place_key,view_count,viewer_sketch) SELECT id,'topic','2026-11-10','unknown',1,cast('["reader"]' as blob) FROM topics;
 INSERT INTO daily_view_counts(item_id,item_kind,day,place_key,view_count,viewer_sketch) SELECT id,'finding','2026-11-10','unknown',1,cast('["reader"]' as blob) FROM findings;
 INSERT INTO daily_view_counts(item_id,item_kind,day,place_key,view_count,viewer_sketch) SELECT id,'topicPost','2026-11-10','unknown',1,cast('["reader"]' as blob) FROM topic_posts;
 INSERT INTO daily_view_counts(item_id,item_kind,day,place_key,country,city,postal_code,view_count,viewer_sketch) VALUES('b','topic','2026-11-09','zip','US','Bend','97701',1,cast('["reader"]' as blob));
 INSERT INTO daily_play_counts(podcast_episode_id,format,day,place_key,play_count) SELECT id,'audio','2026-11-10','unknown',3 FROM episodes;
 INSERT INTO daily_play_counts(podcast_episode_id,format,day,place_key,play_count) SELECT id,'video','2026-11-10','unknown',2 FROM episodes;`)
	return db
}

function captureBuild(db: Database) {
	const writes: { series: Record<PlatformDashboardSelection, DashboardSeries>; summary: PlatformDashboardSummary }[] =
		[]
	let elapsed = 0
	stubRedisClient()
	spyOn(rebuild, "purgePlatformDashboardWindows").mockResolvedValue()
	const locks = spyOn(rows, "lockPlatformDashboardSnapshots").mockResolvedValue(
		(["day", "week"] as const).map((window) => ({
			window,
			generation: 1,
			day: null,
			contentHash: null,
			aiSummaryInputHash: null,
			aiSummary: null,
		})),
	)
	stubConnectionPool(({ text, values }) => {
		// capture serialized dashboard writes
		if (text.startsWith('update "platform_dashboard_snapshots"')) {
			const parts = values
				.filter((value) => typeof value === "string" && value.startsWith("{"))
				.map((value) => JSON.parse(String(value)))
			writes.push({ series: parts.find((body) => body.topic), summary: parts.find((body) => "visitorCount" in body) })
			return []
		}
		// translate query parameters to SQLite bindings
		const bindings: SQLQueryBindings[] = []
		const query = text.replace(/\$(\d+)/g, (_, index) => {
			const value = values[Number(index) - 1]
			bindings.push(typeof value === "boolean" ? Number(value) : String(value))
			return "?"
		})
		// measure the time spent running the query
		const start = performance.now()
		const result = db.query(query).values(...bindings)
		elapsed += performance.now() - start
		return result
	})
	return { locks, writes, queryTime: () => elapsed }
}

test("all five public selections use owning Team visibility, publication and playable film state", async () => {
	using db = fixture()
	const { writes } = captureBuild(db)
	const jobs = await buildPlatformDashboardActivity(day)
	expect(jobs.map((job) => job.window)).toEqual(["week", "day"])
	for (const { series, summary } of writes) {
		expect(summary).toEqual({ visitorCount: 1, filmPlayCount: 2, podcastPlayCount: 6 })
		expect(series.topic.bars.map((bar) => [bar.itemId, bar.count])).toEqual([
			["a", 1],
			["b", 1],
		])
		// check the finding, topic post and play series
		expect(series.finding.bars.map((bar) => bar.itemId)).toEqual(["f"])
		expect(series.topicPost.bars.map((bar) => bar.itemId)).toEqual(["p"])
		expect(series.video.bars.map((bar) => bar.itemId)).toEqual(["e"])
		expect(series.audio.bars).toHaveLength(2)
		expect(JSON.stringify(series)).not.toMatch(/Hidden|Draft|Invite|Private/)
	}
	// compare the two saved editions
	expect(writes[0]?.series.topic.pins).toMatchObject([{ postalCode: "97701", peopleCount: 1 }])
	expect(writes[1]?.series.topic.pins).toEqual([])
	expect(writes[0]?.series.topic.trends["7"]?.days).toHaveLength(7)
	expect(writes[1]?.series.topic.trends["1"]?.days).toEqual([day])
})

test.each(["withdrawal", "newer day"])("a %s overtaking a build prevents both writes", async (kind) => {
	using db = fixture()
	const { locks, writes } = captureBuild(db)
	const initial = (["day", "week"] as const).map((window) => ({
		window,
		day: null,
		generation: 1,
		contentHash: null,
		aiSummaryInputHash: null,
		aiSummary: null,
	}))
	locks.mockResolvedValueOnce(initial).mockResolvedValueOnce(
		initial.map((row) => ({
			...row,
			generation: kind === "withdrawal" ? 2 : 1,
			day: kind === "newer day" ? "2026-11-11" : null,
		})),
	)
	expect(await buildPlatformDashboardActivity(day)).toEqual([])
	expect(writes).toEqual([])
})

test("a nightly build retries a withdrawal that overtakes its reads without purging or writing stale rows", async () => {
	using database = fixture()
	const { locks, writes } = captureBuild(database)
	const rows = (["day", "week"] as const).map((window) => ({
		window,
		generation: 1,
		day: null,
		contentHash: null,
		aiSummaryInputHash: null,
		aiSummary: null,
	}))
	locks.mockResolvedValueOnce(rows).mockResolvedValueOnce(rows.map((row) => ({ ...row, generation: 2 })))
	await expect(buildPlatformDashboardActivity(day, true)).rejects.toThrow("inputs changed")
	expect(writes).toEqual([])
	expect(rebuild.purgePlatformDashboardWindows).not.toHaveBeenCalled()
})

test("platform notes share the daily budget, skip subject limits and require a matching generation", async () => {
	const job = {
		window: "week" as const,
		day,
		generation: 4,
		aiSummaryInputHash: "hash",
		facts: {
			numbers: ["1 visitor"],
			charts: [{ selection: "topic" as const, rankedItems: [], places: [], hasActivity: false }],
		},
		prompt: await writer.loadPlatformDashboardPrompt(),
	}
	// watch purges, allowances and summary writes
	const purge = spyOn(rebuild, "purgePlatformDashboardWindows").mockResolvedValue()
	const takePlatformAllowance = spyOn(aiSummary, "takePlatformAiSummaryAllowance")
		.mockResolvedValueOnce(async () => {})
		.mockResolvedValue(null)
	const takeSubjectAllowance = spyOn(aiSummary, "takeDashboardAiSummaryAllowance").mockResolvedValue(
		"sharedBudgetUnavailable",
	)
	const writePlatformSummaries = spyOn(writer, "writePlatformDashboardAiSummaries").mockImplementation(
		async (_window, _facts, _prompt, takeAttemptAllowance) =>
			(await takeAttemptAllowance?.()) ? { topic: "The public total." } : null,
	)
	const queries = stubConnectionPool(({ text }) => (text.startsWith("select") ? [["week"]] : []))
	// run the summary job and check the writer
	await writePlatformDashboardAiSummaryActivity(job)
	expect(writePlatformSummaries).toHaveBeenCalledTimes(1)
	expect(takeSubjectAllowance).not.toHaveBeenCalled()
	// deny the next request after the shared allowance runs out
	expect(takePlatformAllowance).toHaveBeenCalledTimes(1)
	await writePlatformDashboardAiSummaryActivity(job)
	expect(takePlatformAllowance).toHaveBeenCalledTimes(2)
	expect(queries.filter((query) => query.text.startsWith("update"))).toHaveLength(1)
	// inspect the recorded attempt
	const attempt = queries.find((query) => query.text.startsWith("update"))
	expect(attempt?.values).toContain(4)
	expect(attempt?.values).toContain("hash")
	expect(attempt?.values).toContain(day)
	expect(purge).not.toHaveBeenCalled()
})

test("a rebuild repairs a missing note and replaces one only when the public facts change", async () => {
	// capture the inputs from the initial publication
	using database = fixture()
	const { locks } = captureBuild(database)
	const jobs = await buildPlatformDashboardActivity(day, true)
	const published = jobs.map(({ window, generation, aiSummaryInputHash }) => ({
		window,
		generation,
		day,
		contentHash: "published",
		aiSummaryInputHash,
		aiSummary: window === "week" ? "Weekly note" : null,
	}))

	// restore the missing daily note without requesting another weekly note
	locks.mockResolvedValue(published)
	expect((await buildPlatformDashboardActivity(day)).map((job) => job.window)).toEqual(["day"])

	// keep both notes through a publication with unchanged facts
	locks.mockResolvedValue(published.map((row) => ({ ...row, aiSummary: "Complete note" })))
	expect(await buildPlatformDashboardActivity(day)).toEqual([])

	// a new prompt alone refreshes both notes
	const prompt = await writer.loadPlatformDashboardPrompt()
	const loadPrompt = spyOn(writer, "loadPlatformDashboardPrompt").mockResolvedValue({ ...prompt, hash: "new wording" })
	expect((await buildPlatformDashboardActivity(day, true)).map((job) => job.window)).toEqual(["week", "day"])
	loadPrompt.mockRestore()

	// a changed public title needs a new note in each window
	database.exec("UPDATE topics SET name = 'New title' WHERE name = 'Coffee'")
	expect((await buildPlatformDashboardActivity(day)).map((job) => job.window)).toEqual(["week", "day"])
})

test("a successful rebuild attaches its note and purges only that edition", async () => {
	stubRedisClient()
	// publish the current weekly note
	const job = {
		window: "week" as const,
		day,
		generation: 2,
		aiSummaryInputHash: "current",
		facts: {
			numbers: ["1 visitor"],
			charts: [
				{ selection: "topic" as const, rankedItems: [], places: [], hasActivity: false },
				{ selection: "audio" as const, rankedItems: [], places: [], hasActivity: true },
			],
		},
		prompt: await writer.loadPlatformDashboardPrompt(),
	}
	const purge = spyOn(rebuild, "purgePlatformDashboardWindows").mockResolvedValue()
	spyOn(writer, "writePlatformDashboardAiSummaries").mockResolvedValue({ topic: "I saw one visitor." })
	const queries = stubConnectionPool(() => [["week"]])
	await writePlatformDashboardAiSummaryActivity(job)

	// purge only after the conditional write succeeded
	expect(JSON.parse(String(queries.at(-1)?.values[0]))).toMatchObject({
		topic: "I saw one visitor.",
		pendingSelections: [],
	})
	expect(purge).toHaveBeenCalledWith(["week"])
})

test("a platform-wide week projects one selection per response", async () => {
	using db = fixture()
	// A hundred Topics and seven days of traffic per Topic alongside the privacy fixtures.
	db.exec(`WITH RECURSIVE ids(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM ids WHERE n<100)
 INSERT INTO topics SELECT 'story-'||n,'Public topic '||n,'public',null FROM ids;
 WITH RECURSIVE offsets(n) AS (VALUES(0) UNION ALL SELECT n+1 FROM offsets WHERE n<7)
 INSERT INTO daily_view_counts(item_id,item_kind,day,place_key,view_count,viewer_sketch)
 SELECT topics.id,'topic',date('2026-11-10','-'||n||' days'),'unknown',1,cast('["'||topics.id||'"]' as blob)
 FROM topics CROSS JOIN offsets WHERE topics.id LIKE 'story-%';`)
	// capture writes and time the dashboard build
	const { writes, queryTime } = captureBuild(db)
	const start = performance.now()
	await buildPlatformDashboardActivity(day)
	// verify the top ten topics and total visitors, then measure each selection
	const series = writes[0]?.series
	expect(series?.topic.bars.length).toBe(10)
	expect(writes[0]?.summary.visitorCount).toBe(101)
	const sizes = Object.values(series ?? {}).map((value) =>
		Buffer.byteLength(JSON.stringify({ version: "f".repeat(64), series: value })),
	)
	if (Bun.env.PLATFORM_DASHBOARD_BENCHMARK === "1") {
		console.info({
			queryMs: queryTime(),
			buildMs: performance.now() - start,
			largestSelectionBytes: Math.max(...sizes),
		})
	}
})

test("existing notes skip generation and a timeout leaves the edition eligible for a later build", async () => {
	stubRedisClient()
	const job = {
		window: "day" as const,
		day,
		generation: 1,
		aiSummaryInputHash: "same",
		facts: {
			numbers: ["1 visitor"],
			charts: [{ selection: "topic" as const, rankedItems: [], places: [], hasActivity: false }],
		},
		prompt: await writer.loadPlatformDashboardPrompt(),
	}
	// simulate an edition with an existing summary
	const write = spyOn(writer, "writePlatformDashboardAiSummaries").mockRejectedValue(new Error("model timeout"))
	let hasAiSummary = true
	const queries = stubConnectionPool(({ text }) => (text.startsWith("select") && !hasAiSummary ? [["day"]] : []))
	await writePlatformDashboardAiSummaryActivity(job)
	expect(write).not.toHaveBeenCalled()
	// remove the summary and check the next write
	hasAiSummary = false
	await expect(writePlatformDashboardAiSummaryActivity(job)).rejects.toThrow("model timeout")
	expect(write).toHaveBeenCalledTimes(1)
	expect(queries.some(({ text }) => text.startsWith("update"))).toBe(false)
})
