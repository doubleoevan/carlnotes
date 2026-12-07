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
		create table topic_repositories (topic_id text, owner_id text, inspection_kind text, inspectable_bytes integer,
			paused_at text, scheduled_week_of_month text);
		create table topics (id text, scheduled_time text, scheduled_day_of_week text);
		create table inspections (id text, topic_id text, trigger text, status text, started_at text, cost numeric,
			inspectable_bytes integer);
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
		insert into topic_repositories values ('topic-1', 'owner', 'performance', 2900000, null, 'first');
		insert into inspections values
			('oldest', 'topic-1', 'creation', 'succeeded', '2026-08-01 00:00:00+00', 30, 2900000),
			('first', 'topic-1', 'scheduled', 'succeeded', '2026-09-01 00:00:00+00', 20, 2900000),
			('second', 'topic-1', 'scheduled', 'succeeded', '2026-10-01 00:00:00+00', 23.4, 2900000),
			('third', 'topic-1', 'scheduled', 'succeeded', '2026-11-01 00:00:00+00', 24, 2900000),
			('failed', 'topic-1', 'scheduled', 'failed', '2026-12-01 00:00:00+00', 9, 2900000);
		insert into episodes values ('first-episode', 'first', 1.5), ('third-episode', 'third', 0.6);
		insert into topic_videos values ('first-video', 'first-episode', 0.6), ('third-video', 'third-episode', 0.4);
	`)
	expect(await loadInspectionEstimateCents("topic-1")).toBe(2350)
})

test("a pick smaller than what the last Inspection read scales the estimate down", async () => {
	// $90.80 for 14,800,000 bytes is half the default for that size, and half the default for the pick's 2,900,000
	fixtures.exec(`
		insert into topic_repositories values ('topic-1', 'owner', 'performance', 2900000, null, 'first');
		insert into inspections values
			('whole', 'topic-1', 'creation', 'succeeded', '2026-11-01 00:00:00+00', 90.8, 14800000);
	`)
	expect(await loadInspectionEstimateCents("topic-1")).toBe(1940)
})

test("a Topic with no succeeded Inspection is estimated from its measured size, and another Topic has none", async () => {
	fixtures.exec(`
		insert into topic_repositories values ('topic-1', 'owner', 'performance', 2900000, null, 'first');
		insert into inspections values ('failed', 'topic-1', 'creation', 'failed', '2026-11-01 00:00:00+00', 9, 2900000);
	`)
	expect(await loadInspectionEstimateCents("topic-1")).toBe(3880)
	expect(await loadInspectionEstimateCents("topic-2")).toBeNull()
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
		insert into topic_repositories values
			('due', 'owner', 'performance', 2900000, null, 'first'),
			('paused', 'owner', 'performance', 2900000, '2026-11-20 00:00:00+00', 'first'),
			('running', 'owner', 'performance', 2900000, null, 'first'),
			('other-owner', 'other', 'performance', 2900000, null, 'first');
		insert into inspections values
			('due-creation', 'due', 'creation', 'succeeded', '2026-11-10 00:00:00+00', 24.3, 2900000),
			('paused-creation', 'paused', 'creation', 'succeeded', '2026-11-10 00:00:00+00', 0, 2900000),
			('running-creation', 'running', 'creation', 'succeeded', '2026-11-02 00:00:00+00', 0, 2900000),
			('running-scheduled', 'running', 'scheduled', 'running', '2026-12-02 00:00:00+00', 0, 2900000);
	`)
	expect(await loadScheduledInspectionCentsLeft("owner", new Date("2026-12-03T00:00:00Z"))).toBe(2430)
	expect(await loadScheduledInspectionCentsLeft("nobody", new Date("2026-12-03T00:00:00Z"))).toBe(0)
})
