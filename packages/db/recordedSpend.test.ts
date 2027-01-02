// recorded spend tests: the month's spend and its per-request read, a page of users' spend, the platform's own spend,
// and the user, plan, and film filters of each sum
import { Database } from "bun:sqlite"
import { expect, test } from "bun:test"
import { sql } from "drizzle-orm"
import { PLUS_USER_ACCESS_ROW, restoreConnectionPool, stubConnectionPool, toSqliteRows } from "./connectionPoolStub"
import { db } from "./index"
import { isMonthlyBudgetCutoffPassed } from "./monthlyBudgetCutoffs"
import { type SpendQueryRows, withSpendQueryRows } from "./quotaTestFixtures"
import { loadSpendSince, monthlySpendDollars, toSpendByUserQuery, toSpendCents } from "./recordedSpend"
import { runWithRequestMemo } from "./requestMemo"
import { saveTopicVideoWithSpend } from "./spends"

// execute the film and dated spend queries against rows on both sides of release and midnight UTC
test("owner film charges count once in the month and UTC day paid, including a rebuild of last month's film", async () => {
	using fixtures = new Database(":memory:")

	// the tables that the film writes and the sums read
	fixtures.exec(`
		create table users (id text, plan text, role text);
		create table inspections (id text, uses_free_public_inspection_allowance integer);
		create table episodes (id text, owner_id text, inspection_id text);
		create table topic_videos (id integer primary key, episode_id text, created_at text, updated_at text, cost numeric, cost_in_spend_rows numeric);
		create table spends (uses_free_public_inspection_allowance integer default 0,id text, kind text, user_id text, topic_id text, podcast_episode_id text, created_at text, cost numeric);
	`)

	// the users, their episodes, the films on both sides of release, and the dated charges
	fixtures.exec(`
		insert into users values ('owner', 'free', 'user'), ('paid', 'plus', 'user'), ('admin', 'free', 'admin');
		insert into episodes (id,owner_id) values ('october','owner'), ('untouched','owner'), ('release','owner'), ('new','owner');
		insert into topic_videos (episode_id,created_at,cost,cost_in_spend_rows) values
			('october','2026-10-20T12:00:00.000Z',4,0),
			('untouched','2026-11-11T12:00:00.000Z',3,0),
			('release','2026-11-12T10:00:00.000Z',5,1),
			('new','2026-11-13T00:00:00.000Z',0.5,0.5);
		insert into spends (kind,user_id,created_at,cost) values
			('topicVideoChapterImage','owner','2026-11-12T20:00:00.000Z',1),
			('topicVideoRender','owner','2026-11-13T00:01:00.000Z',0.5),
			('topicVideoAnimation','paid','2026-11-13T01:00:00.000Z',8),
			('topicVideoAnimationPlan','admin','2026-11-13T01:00:00.000Z',6),
			('topicVideoAnimation',null,'2026-11-13T01:00:00.000Z',0.75),
			('urlAttachmentFetch','owner','2026-11-13T01:00:00.000Z',0.25);
	`)

	// use the production SQL and its numbered bindings for the film writes and the two sums under test
	stubConnectionPool(({ text, values }) => {
		if (!text.includes('"topic_videos"') && !text.includes('"spends"')) {
			return [["0"]]
		}
		// SQLite requires the literal default in a VALUES list.
		return toSqliteRows(fixtures, { text: text.replace(", default,", ", 0,"), values })
	})
	try {
		// rebuild the old film, then charge its image a second later in the next UTC day
		const film = { billedUserId: "owner", podcastEpisodeId: "october" }
		await saveTopicVideoWithSpend({
			...film,
			kind: "topicVideoRender",
			dollars: 1,
			costIncurredAt: new Date("2026-11-12T23:59:59Z"),
		})
		await saveTopicVideoWithSpend({
			...film,
			kind: "topicVideoImage",
			dollars: 2,
			costIncurredAt: new Date("2026-11-13T00:00:00Z"),
		})
		expect(
			fixtures.query("select cost, cost_in_spend_rows from topic_videos where episode_id='october'").values(),
		).toEqual([[7, 3]])

		// check the pre-release October film cost, the ship month, and the two sides of midnight
		for (const [start, filmCostDollars] of [
			["2026-10-01", 15.5],
			["2026-11-01", 11.5],
			["2026-11-12", 8.5],
			["2026-11-13", 2.5],
		] as const) {
			const spend = await loadSpendSince({ since: new Date(start), userId: "owner" })
			expect(spend).toMatchObject({ podcastEpisodeDollars: filmCostDollars, otherDollars: 0.25, platformDollars: 0 })
		}

		// include the paid and admin film charges and the platform's animation only in the all-user read
		const spendSince = new Date("2026-11-13")
		const free = await loadSpendSince({ since: spendSince, billedPlan: "free" })
		expect(free).toMatchObject({ podcastEpisodeDollars: 2.5, otherDollars: 0.25, platformDollars: 0 })
		const all = await loadSpendSince({ since: spendSince })
		expect(all).toMatchObject({ podcastEpisodeDollars: 16.5, otherDollars: 0.25, platformDollars: 0.75 })
		expect(toSpendCents(all)).toBe(1750)

		// Two bookends can straddle midnight. Members pay for their own speech; visitor speech belongs to the platform.
		fixtures.exec(`insert into spends (kind,user_id,created_at,cost) values
			('recentUpdatesVideoIntro','owner','2026-11-13T23:59:59Z',0.12),
			('recentUpdatesVideoOutro','owner','2026-11-14T00:00:00Z',0.08),
			('recentUpdatesVideoIntro',null,'2026-11-14T00:00:01Z',0.17),
			('recentUpdatesVideoOutro','admin','2026-11-14T00:00:02Z',0.05)`)
		const nextDay = new Date("2026-11-14")
		expect(await loadSpendSince({ since: nextDay, billedPlan: "free" })).toMatchObject({
			podcastEpisodeDollars: 0.08,
			platformDollars: 0,
		})
		const nextDayAll = await loadSpendSince({ since: nextDay })
		expect(nextDayAll.podcastEpisodeDollars).toBeCloseTo(0.13)
		expect(nextDayAll.platformDollars).toBeCloseTo(0.17)
	} finally {
		restoreConnectionPool()
	}
})

// podcast episode cost and topic image render cost count in the month's spend beside scans and chat
test("monthly spend sums scans, chat, episodes, and topic image renders", async () => {
	const spendQueryRows = {
		accessRow: PLUS_USER_ACCESS_ROW,
		spendDollars: ["2.50", "1.25", "0.41", "0.034"],
	}
	const monthlySpend = await withSpendQueryRows(spendQueryRows as SpendQueryRows, () => monthlySpendDollars("user-1"))
	expect(monthlySpend).toEqual({
		scanDollars: 2.5,
		chatDollars: 1.25,
		podcastEpisodeDollars: 0.41,
		personalSourcesDollars: 0,
		topicImageDollars: 0.034,
		inspectionDollars: 0,
		otherDollars: 0,
		platformDollars: 0,
	})
	expect(toSpendCents(monthlySpend)).toBe(419)
})

// an Inspection bills the Topic's owner, whoever started it, and its row keeps counting after the Topic is gone and its
// topic_id is cleared
test("an Inspection counts once for the Topic's owner, even after the Topic is gone", async () => {
	using fixtures = new Database(":memory:")
	fixtures.exec(`
		create table users (id text, plan text, role text);
		create table inspections (uses_free_public_inspection_allowance integer default 0,id text, topic_id text, owner_id text, started_by_user_id text, started_at text, cost numeric);
		insert into users values ('owner', 'enterprise', 'user'), ('member', 'free', 'user');
		insert into inspections(id,topic_id,owner_id,started_by_user_id,started_at,cost) values
			('kept', 'topic-1', 'owner', 'owner', '2026-11-05T10:00:00.000Z', 1),
			('cleared-topic', null, 'owner', 'member', '2026-11-06T10:00:00.000Z', 2.5),
			('october', 'topic-1', 'owner', null, '2026-10-30T10:00:00.000Z', 9);
	`)

	// run the production SQL of the sum against the rows, and read every other sum as zero
	stubConnectionPool((sentQuery) => {
		if (!sentQuery.text.startsWith('select coalesce(sum("cost"), 0) from "inspections"')) {
			return [["0"]]
		}
		return toSqliteRows(fixtures, sentQuery)
	})
	try {
		// the owner's November holds both Inspections, and the member who started one holds none
		const spendSince = new Date("2026-11-01T00:00:00Z")
		const ownerSpend = await loadSpendSince({ since: spendSince, userId: "owner" })
		expect(ownerSpend.inspectionDollars).toBeCloseTo(3.5)
		expect(toSpendCents(ownerSpend)).toBe(350)
		expect((await loadSpendSince({ since: spendSince, userId: "member" })).inspectionDollars).toBe(0)

		// the owner's plan and every user each count the cost once
		expect((await loadSpendSince({ since: spendSince, billedPlan: "enterprise" })).inspectionDollars).toBeCloseTo(3.5)
		expect((await loadSpendSince({ since: spendSince, billedPlan: "free" })).inspectionDollars).toBe(0)
		expect((await loadSpendSince({ since: spendSince })).inspectionDollars).toBeCloseTo(3.5)

		// the platform sponsors the Inspection whose Topic is gone
		fixtures.exec("update inspections set uses_free_public_inspection_allowance=1 where id='cleared-topic'")

		// the owner and the owner's plan count only the billed Inspection, and every user still counts both
		expect((await loadSpendSince({ since: spendSince, userId: "owner" })).inspectionDollars).toBe(1)
		expect((await loadSpendSince({ since: spendSince, billedPlan: "enterprise" })).inspectionDollars).toBe(1)
		expect((await loadSpendSince({ since: spendSince, billedPlan: "free" })).inspectionDollars).toBe(0)
		expect((await loadSpendSince({ since: spendSince })).inspectionDollars).toBe(3.5)
	} finally {
		restoreConnectionPool()
	}
})

// a page of users' spend is each user's own spend since the time, to the cent, so a platform-sponsored Inspection,
// earlier scans and chat, and another user's spend never reach a user's row
test("each user's spend in a page of users matches the user's own spend", async () => {
	using spendDatabase = new Database(":memory:")
	spendDatabase.exec(`
		create table scans (owner_id text, started_at text, cost numeric);
		create table chat_turns (user_id text, created_at text, cost numeric);
		create table inspections (id text, uses_free_public_inspection_allowance integer default 0, owner_id text, started_at text, cost numeric);
		create table episodes (id text, owner_id text, inspection_id text, created_at text, cost numeric);
		create table topic_videos (episode_id text, created_at text, cost numeric, cost_in_spend_rows numeric);
	`)

	// the tables whose rows count as podcast episodes, Personal sources, topic images, and the rest
	spendDatabase.exec(`
		create table personal_source_distillation_spends (user_id text, created_at text, cost numeric);
		create table topic_image_renders (user_id text, created_at text, cost numeric);
		create table topic_post_discussions (user_id text, created_at text, cost numeric);
		create table spends (uses_free_public_inspection_allowance integer default 0, kind text, user_id text, created_at text, cost numeric);
	`)

	// November's and October's rows for the two users on the page, and November's rows for a user off the page
	spendDatabase.exec(`
		insert into scans values ('owner','2026-11-01T01:00:00.000Z',1.25), ('owner','2026-10-31T23:00:00.000Z',9),
			('member','2026-11-01T01:00:00.000Z',0.75), ('other-user','2026-11-01T01:00:00.000Z',7);
		insert into chat_turns values ('owner','2026-11-01T01:00:00.000Z',0.5), ('member','2026-11-01T01:00:00.000Z',0.25),
			('member','2026-11-01T01:00:00.000Z',0.25), ('member','2026-10-31T23:00:00.000Z',4),
			('other-user','2026-11-01T01:00:00.000Z',3);
		insert into inspections values ('billed',0,'owner','2026-11-01T01:00:00.000Z',1),
			('sponsored',1,'owner','2026-11-01T01:00:00.000Z',2.5), ('other',0,'other-user','2026-11-01T01:00:00.000Z',5);
	`)

	// four costs of 0.4 cents, a film and a film spend row that count as podcast episodes, and a film spend row that
	// bills no user
	spendDatabase.exec(`
		insert into episodes values ('billed','owner','billed','2026-11-02T00:00:00.000Z',0.004),
			('sponsored','owner','sponsored','2026-11-02T00:00:00.000Z',6);
		insert into topic_videos values ('billed','2026-11-02T00:00:00.000Z',3,1);
		insert into personal_source_distillation_spends values ('owner','2026-11-02T00:00:00.000Z',0.004);
		insert into topic_image_renders values ('owner','2026-11-02T00:00:00.000Z',0.004);
		insert into topic_post_discussions values ('member','2026-11-02T00:00:00.000Z',0.3);
		insert into spends (kind,user_id,created_at,cost) values ('topicVideoRender','owner','2026-11-02T00:00:00.000Z',1),
			('urlAttachmentFetch','owner','2026-11-02T00:00:00.000Z',0.004), ('topicVideoRender',null,'2026-11-02T00:00:00.000Z',8);
	`)

	// run the production SQL against the rows
	stubConnectionPool((sentQuery) => toSqliteRows(spendDatabase, sentQuery))
	try {
		const spendSince = new Date("2026-11-01T00:00:00Z")
		const spendRows = await db.select().from(toSpendByUserQuery(spendSince, ["owner", "member"]))
		expect(
			spendRows.toSorted((firstSpendRow, secondSpendRow) => firstSpendRow.userId.localeCompare(secondSpendRow.userId)),
		).toEqual([
			{ userId: "member", scanCents: 75, chatCents: 50, inspectionCents: 0, totalCents: 155 },
			{ userId: "owner", scanCents: 125, chatCents: 50, inspectionCents: 100, totalCents: 575 },
		])

		// each total is the user's own spend, rounded by kind as every budget comparison does
		for (const { userId, totalCents } of spendRows) {
			expect(totalCents).toBe(toSpendCents(await loadSpendSince({ since: spendSince, userId })))
		}
	} finally {
		restoreConnectionPool()
	}
})

// the platform's own cost must reach the day's total, and never a user's budget or a plan's cutoff
test("the platform's spend counts for every user together, and for no one user and no plan", async () => {
	// the spends table holds twenty cents that bill users and thirty cents with no user
	const spendSince = new Date("2026-10-01T00:00:00Z")
	const sentQueries = stubConnectionPool(({ text }) => (text.includes('from "spends"') ? [["0.2", "0.3"]] : [["0"]]))
	const toSpendsQuery = (): string =>
		sentQueries.findLast((sentQuery) => sentQuery.text.includes('from "spends"'))?.text ?? ""
	try {
		// the sum across every user has both, and filters by no user
		const everyUserSpend = await loadSpendSince({ since: spendSince })
		expect([everyUserSpend.otherDollars, everyUserSpend.platformDollars]).toEqual([0.2, 0.3])
		expect(toSpendCents(everyUserSpend)).toBe(50)
		expect(toSpendsQuery()).not.toContain('"spends"."user_id" =')

		// one user's sum and a plan's sum each keep a row only if its user matches, which a row with no user never does
		await loadSpendSince({ since: spendSince, userId: "user-1" })
		expect(toSpendsQuery()).toContain('"spends"."user_id" = $')
		await loadSpendSince({ since: spendSince, billedPlan: "free" })
		expect(toSpendsQuery()).toContain('"spends"."user_id" in (select')
	} finally {
		restoreConnectionPool()
	}
})

// the spend checks in one request share one set of month sums, and a write between them, such as a chat turn's spend
// row, makes the next read sum again
test("the month's spend is summed once per request until a write", async () => {
	// a sum returns no spend, and any other read returns the access row
	const sentQueries = stubConnectionPool(({ text }) => (text.includes("sum(") ? [["0"]] : [PLUS_USER_ACCESS_ROW]))
	const countSpendSums = (): number => sentQueries.filter((sentQuery) => sentQuery.text.includes("sum(")).length

	// read the spend through two cutoff checks and directly, then write and read again, all inside one request
	try {
		await runWithRequestMemo(async () => {
			await Promise.all([isMonthlyBudgetCutoffPassed("user-1", "spokenQuestions"), monthlySpendDollars("user-1")])
			await isMonthlyBudgetCutoffPassed("user-1", "manualScans")
			expect(countSpendSums()).toBe(9)

			// a spend row's insert clears the memo, so the next read sums every spend table again
			await db.execute(sql`insert into chat_turns default values`)
			await monthlySpendDollars("user-1")
			expect(countSpendSums()).toBe(18)
		})
	} finally {
		restoreConnectionPool()
	}
})

// an empty user id still filters each sum by that id, so it never sums every user's spend
test("the spend for an empty user id is filtered by that id", async () => {
	// send each sum with an empty user id, then put the connection pool's own query back
	const sentQueries = stubConnectionPool(() => [["0"]])
	try {
		await loadSpendSince({ since: new Date("2026-10-01T00:00:00Z"), userId: "" })
	} finally {
		restoreConnectionPool()
	}

	// every sum is bound to the empty user id
	expect(sentQueries).toHaveLength(9)
	for (const sentQuery of sentQueries) {
		expect(sentQuery.values).toContain("")
	}
})

// a plan's spend sums only the users on that plan who are not admins, so a paid user's and an admin's spend stay out
test("the spend for a plan is filtered to that plan's users who are not admins", async () => {
	// send each sum for the free plan, then put the connection pool's own query back
	const sentQueries = stubConnectionPool(() => [["0"]])
	try {
		await loadSpendSince({ since: new Date("2026-10-01T00:00:00Z"), billedPlan: "free" })
	} finally {
		restoreConnectionPool()
	}

	// every sum keeps the billed users on the free plan and leaves out the admins
	expect(sentQueries).toHaveLength(9)
	for (const sentQuery of sentQueries) {
		expect(sentQuery.text).toContain('"users"."plan" = $')
		expect(sentQuery.text).toContain(`"users"."role" <> 'admin'`)
		expect(sentQuery.values).toContain("free")
	}
})

// a podcast episode film's cost adds to the podcast episode spend of its podcast episode's billed user
test("the films' cost counts as podcast episode spend", async () => {
	// the podcast episode sum and the film sum each return a cost, and every other sum returns none
	const sentQueries = stubConnectionPool(({ text }) => {
		if (text.includes('from "topic_videos"')) {
			return [["0.25"]]
		}
		return [[text.includes('from "episodes"') ? "1.5" : "0"]]
	})

	// sum the month's spend for the owner
	try {
		const recordedSpend = await loadSpendSince({ since: new Date("2026-10-01T00:00:00Z"), userId: "user-1" })
		expect(recordedSpend.podcastEpisodeDollars).toBe(1.75)
	} finally {
		restoreConnectionPool()
	}

	// the film sum filters by the podcast episode's billed user
	const filmSumQuery = sentQueries.find((sentQuery) => sentQuery.text.includes('from "topic_videos"'))
	expect(filmSumQuery?.text).toContain('"episodes"."owner_id"')
	expect(filmSumQuery?.values).toContain("user-1")
})
