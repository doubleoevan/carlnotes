// inspection estimate tests over SQLite fixtures that run the production SQL: the estimate's totals hold each
// Inspection's podcast episode and topic video and leave a failed Inspection out, the size each Inspection read scales
// them to the pick, and the reserve skips a paused Topic
import { Database } from "bun:sqlite"
import { afterEach, beforeEach, expect, test } from "bun:test"
import { restoreConnectionPool, stubConnectionPool } from "./connectionPoolStub"
import { loadInspectionEstimateCents, loadScheduledInspectionCentsLeft } from "./inspectionEstimates"

// the fixture database each test reads
let fixtures: Database

// the tables the estimate reads, and the production SQL run against them
beforeEach(() => {
	fixtures = new Database(":memory:")
	fixtures.exec(`
		create table users (id text,plan text,role text default 'user');
create table billing_subscriptions(user_id text,inspection_payer text);
 insert into users(id,plan) values ('owner','enterprise');
 create table topic_repositories (topic_id text, owner_id text, inspection_kind text, inspectable_bytes integer,
			paused_at text, inspection_model text default 'anthropicPremium', scheduled_frequency text, scheduled_week_of_month text,github_grant_id text, github_repository_id integer default 1, repository_priority integer);
		create table topics (id text, scheduled_time text, scheduled_day_of_week text);
		create table inspections (id text, topic_id text, trigger text, status text, started_at text, cost numeric,
			inspectable_bytes integer,read_mode text default 'full',inspection_kind text default 'performance',customer_model_cents integer default 0);
		create table episodes (id text, inspection_id text, cost numeric);
		create table topic_videos (id text, episode_id text, cost numeric);
	`)

	// bind each value as text, as the connection pool sends it
	stubConnectionPool(({ text, values }) => {
		const bindings = Object.fromEntries(
			values.map((value, index) => [`$${index + 1}`, value === null ? null : String(value)]),
		)
		return fixtures.query(text).values(bindings) ?? []
	})
})

// close the fixtures and put the connection pool back
afterEach(() => {
	fixtures.close()
	restoreConnectionPool()
})

test("the estimate is the mean of the last three succeeded totals with their media, and leaves a failure out", async () => {
	// four succeeded Inspections and a failed one, the latest three totals $22.10, $23.40, and $25.00 with their media
	fixtures.exec(`
		insert into topic_repositories(topic_id,owner_id,inspection_kind,inspectable_bytes,paused_at,scheduled_week_of_month) values ('topic-1', 'owner', 'performance', 2900000, null, 'first');
		insert into inspections(id,topic_id,trigger,status,started_at,cost,inspectable_bytes) values
			('oldest', 'topic-1', 'creation', 'succeeded', '2026-08-01 00:00:00+00', 30, 2900000),
			('first', 'topic-1', 'scheduled', 'succeeded', '2026-09-01 00:00:00+00', 20, 2900000),
			('second', 'topic-1', 'scheduled', 'succeeded', '2026-10-01 00:00:00+00', 23.4, 2900000),
			('third', 'topic-1', 'scheduled', 'succeeded', '2026-11-01 00:00:00+00', 24, 2900000),
			('failed', 'topic-1', 'scheduled', 'failed', '2026-12-01 00:00:00+00', 9, 2900000);
		insert into episodes values ('first-episode', 'first', 1.5), ('third-episode', 'third', 0.6);
		insert into topic_videos values ('first-video', 'first-episode', 0.6), ('third-video', 'third-episode', 0.4);
	`)
	expect(await loadInspectionEstimateCents("topic-1")).toBe(2350)
	// A cheap incremental success cannot depress a later full estimate.
	fixtures.exec("update inspections set read_mode='incremental' where id='third'")
	expect(await loadInspectionEstimateCents("topic-1")).toBe(2517)
	fixtures.exec("update inspections set customer_model_cents=300 where id='first'")
	expect(await loadInspectionEstimateCents("topic-1")).toBe(2617)
})

test("a pick smaller than what the last Inspection read scales the estimate down", async () => {
	// $90.80 for 14,800,000 bytes is half the default for that size, and half the default for the pick's 2,900,000
	fixtures.exec(`
		insert into topic_repositories(topic_id,owner_id,inspection_kind,inspectable_bytes,paused_at,scheduled_week_of_month) values ('topic-1', 'owner', 'performance', 2900000, null, 'first');
		insert into inspections(id,topic_id,trigger,status,started_at,cost,inspectable_bytes) values
			('whole', 'topic-1', 'creation', 'succeeded', '2026-11-01 00:00:00+00', 90.8, 14800000);
	`)
	expect(await loadInspectionEstimateCents("topic-1")).toBe(2132)
})

test("a Topic with no succeeded Inspection is estimated from its measured size, and another Topic has none", async () => {
	fixtures.exec(`
		insert into topic_repositories(topic_id,owner_id,inspection_kind,inspectable_bytes,paused_at,scheduled_week_of_month) values ('topic-1', 'owner', 'performance', 2900000, null, 'first');
		insert into inspections(id,topic_id,trigger,status,started_at,cost,inspectable_bytes) values ('failed', 'topic-1', 'creation', 'failed', '2026-11-01 00:00:00+00', 9, 2900000);
	`)
	expect(await loadInspectionEstimateCents("topic-1")).toBe(4380)
	expect(await loadInspectionEstimateCents("topic-2")).toBeNull()

	// The same 2.9 MB selection starts at $17.70 with Sol.
	fixtures.exec("update topic_repositories set inspection_model = 'openaiStandard' where topic_id = 'topic-1'")
	expect(await loadInspectionEstimateCents("topic-1")).toBe(1770)
})

test("Tech Stack averages full and incremental charges without scaling by source size", async () => {
	// changing the size of the selection does not change the cost of a local import search
	fixtures.exec(`
		insert into topic_repositories(topic_id,owner_id,inspection_kind,inspectable_bytes)
			values ('stack','owner','upgrades',24398890);
	`)
	expect(await loadInspectionEstimateCents("stack")).toBe(900)

	// the most recent dependency checks cost $8 and $6, despite very different snapshot sizes
	fixtures.exec(`
		insert into inspections(id,topic_id,inspection_kind,read_mode,status,cost,inspectable_bytes) values
			('a','stack','upgrades','full','succeeded',8,100000),
			('b','stack','upgrades','incremental','succeeded',6,50000000);
	`)
	expect(await loadInspectionEstimateCents("stack")).toBe(700)
})

test("the reserve uses the stored schedule for Tech Stack", async () => {
	// the same estimate covers one monthly start or four Monday starts
	fixtures.exec(`
		insert into topics values ('stack','09:00:00','monday');
		insert into topic_repositories(topic_id,owner_id,inspection_kind,inspectable_bytes,scheduled_frequency,scheduled_week_of_month)
			values ('stack','owner','upgrades',1000000,'monthly','first');
		insert into inspections(id,topic_id,trigger,status,started_at,cost,inspectable_bytes)
			values ('initial','stack','creation','succeeded','2026-11-30 12:00:00+00',21,1000000);
	`)
	const now = new Date("2026-12-01")
	expect(await loadScheduledInspectionCentsLeft("owner", now)).toBe(2100)
	fixtures.exec("update topic_repositories set scheduled_frequency='weekly'")
	expect(await loadScheduledInspectionCentsLeft("owner", now)).toBe(8400)
})

test("the reserve sums each Topic left to schedule this month, and a paused Topic adds nothing", async () => {
	// one Topic due December 7, the month's first Monday, at 2430 cents, one paused, and one whose scheduled Inspection
	// of the month is under way
	fixtures.exec(`
		insert into topics values
			('due', '09:00:00', 'monday'),
			('paused', '09:00:00', 'monday'),
			('running', '09:00:00', 'monday'),
			('other-owner', '09:00:00', 'monday');
		insert into topic_repositories(topic_id,owner_id,inspection_kind,inspectable_bytes,paused_at,scheduled_week_of_month) values
			('due', 'owner', 'performance', 2900000, null, 'first'),
			('paused', 'owner', 'performance', 2900000, '2026-11-20 00:00:00+00', 'first'),
			('running', 'owner', 'performance', 2900000, null, 'first'),
			('other-owner', 'other', 'performance', 2900000, null, 'first');
		insert into inspections(id,topic_id,trigger,status,started_at,cost,inspectable_bytes) values
			('due-creation', 'due', 'creation', 'succeeded', '2026-11-10 00:00:00+00', 24.3, 2900000),
			('paused-creation', 'paused', 'creation', 'succeeded', '2026-11-10 00:00:00+00', 0, 2900000),
			('running-creation', 'running', 'creation', 'succeeded', '2026-11-02 00:00:00+00', 0, 2900000),
			('running-scheduled', 'running', 'scheduled', 'running', '2026-12-02 00:00:00+00', 0, 2900000);
	`)
	expect(await loadScheduledInspectionCentsLeft("owner", new Date("2026-12-03T00:00:00Z"))).toBe(2430)
	fixtures.exec("insert into billing_subscriptions values ('owner','customer')")
	expect(await loadScheduledInspectionCentsLeft("owner", new Date("2026-12-03T00:00:00Z"))).toBe(1500)
	expect(await loadScheduledInspectionCentsLeft("nobody", new Date("2026-12-03T00:00:00Z"))).toBe(0)

	// A downgrade without choices must not hold funds for a blocked repository. Restoring priority or capacity
	// resumes forecasts without changing any history.
	const now = new Date("2026-12-03T00:00:00Z")
	fixtures.exec("update topic_repositories set github_repository_id = 2 where topic_id = 'due'")
	expect(await loadScheduledInspectionCentsLeft("owner", now)).toBe(0)
	fixtures.exec("update topic_repositories set repository_priority = 1 where topic_id = 'due'")
	expect(await loadScheduledInspectionCentsLeft("owner", now)).toBe(1500)
	fixtures.exec("update users set plan = 'enterpriseGrowth' where id = 'owner'")
	expect(await loadScheduledInspectionCentsLeft("owner", now)).toBeGreaterThan(1500)
})
