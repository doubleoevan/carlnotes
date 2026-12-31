// inspection estimate tests over SQLite fixtures that run the production SQL: the estimate's totals hold each
// Inspection's podcast episode and topic video and leave a failed Inspection out, the size each Inspection read scales
// them to the pick, and the reserve skips a paused Topic and a skipped Inspection
import { Database } from "bun:sqlite"
import { afterEach, beforeEach, expect, test } from "bun:test"
import { restoreConnectionPool, stubConnectionPool, toSqliteRows } from "./connectionPoolStub"
import {
	countUncheckedInspectionFindings,
	loadInspectionEstimateCents,
	loadScheduledInspectionCentsLeft,
	loadSucceededInspectionCosts,
} from "./inspectionEstimates"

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
			paused_at text, inspection_model text default 'anthropicPremium', scheduled_frequency text, scheduled_week_of_month text,github_grant_id text, github_repository_id integer default 1, repository_priority integer, access_change text, schedule_resumed_at text);
		create table topics (id text, scheduled_time text, scheduled_day_of_week text, scheduled_time_zone text default 'UTC', schedule_paused_at text);
		create table schedule_changes (topic_id text, kind text, scheduled_slot_date text, moved_to text);
		create table inspections (id text, topic_id text, trigger text, status text, started_at text, cost numeric,
			inspectable_bytes integer,read_mode text default 'full',inspection_kind text default 'performance',customer_model_cents integer default 0, resumed_from text,
			owner_id text default 'owner', inspection_payer text default 'platform', read_alias text, read_reasons text, report_card text default '{}',
			finding_usage text, read_estimate_cents integer, stage text default 'done', report_gaps text, stop_requested_at text, is_pass_stopped_at_budget integer default 0);
		create table inspection_model_calls (inspection_id text, measurement text, pending_cents integer default 0);
		create table inspection_findings (id text, topic_id text, status text, fix_guidance text);
		create table episodes (id text, inspection_id text, cost numeric);
		create table topic_videos (id text, episode_id text, cost numeric);
	`)

	// run each query on the fixture database
	stubConnectionPool((estimateQuery) =>
		toSqliteRows(fixtures, {
			...estimateQuery,
			text: estimateQuery.text.replace(/array_position\(([^,]+),'incomplete'\)/g, "nullif(instr($1,'incomplete'),0)"),
		}),
	)
})

// close the fixtures and put the connection pool back
afterEach(() => {
	fixtures.close()
	restoreConnectionPool()
})

test("the estimate is the mean of the last three succeeded totals with their media, and leaves a failure out", async () => {
	// Price the same one-subject selection as the complete reads.
	const estimate = (): Promise<number | null> =>
		loadInspectionEstimateCents("topic-1", undefined, {
			mode: "full",
			inspectionModel: "anthropicPremium",
			bytes: 2900000,
			alias: "legacy",
			scopeBytes: { hotPathIo: 2900000 },
		})
	// four succeeded Inspections and a failed one, the latest three totals $22.10, $23.40, and $25.00 with their media
	fixtures.exec(`
		insert into topic_repositories(topic_id,owner_id,inspection_kind,inspectable_bytes,paused_at,scheduled_week_of_month) values ('topic-1', 'owner', 'performance', 2900000, null, 'first');
		insert into inspections(id,topic_id,trigger,status,started_at,cost,inspectable_bytes) values
			('oldest', 'topic-1', 'creation', 'succeeded', '2026-08-01 00:00:00+00', 30, 2900000),
			('first', 'topic-1', 'scheduled', 'succeeded', '2026-09-01 00:00:00+00', 20, 2900000),
			('second', 'topic-1', 'scheduled', 'succeeded', '2026-10-01 00:00:00+00', 23.4, 2900000),
			('third', 'topic-1', 'scheduled', 'succeeded', '2026-11-01 00:00:00+00', 24, 2900000),
			('failed', 'topic-1', 'scheduled', 'failed', '2026-12-01 00:00:00+00', 9, 2900000);
		update inspections set finding_usage = '{"bySubject":{"hotPathIo":{"scopeBytes":2900000,"dollars":10}}}';
		insert into inspection_model_calls(inspection_id,measurement) select id,'{"role":"finder","costDollars":10}' from inspections;
		insert into episodes values ('first-episode', 'first', 1.5), ('third-episode', 'third', 0.6);
		insert into topic_videos values ('first-video', 'first-episode', 0.6), ('third-video', 'third-episode', 0.4);
	`)
	expect(await estimate()).toBe(2350)
	// A cheap incremental success cannot depress a later full estimate.
	fixtures.exec("update inspections set read_mode='incremental' where id='third'")
	expect(await estimate()).toBe(2517)
	fixtures.exec("update inspections set customer_model_cents=300 where id='first'")
	expect(await estimate()).toBe(2617)
	// Reprice only the Fable script inside the first episode on the new default writer.
	fixtures.exec(
		`insert into inspection_model_calls(inspection_id,measurement) values ('first','{"role":"chapter","modelId":"claude-fable-5-2","costDollars":1.20}')`,
	)
	expect(await estimate()).toBe(2597)
})

test("a pick smaller than what the last Inspection read scales the estimate down", async () => {
	// Halve the $80 finder work and retain $10.80 for the report and recording.
	fixtures.exec(`
		insert into topic_repositories(topic_id,owner_id,inspection_kind,inspectable_bytes,paused_at,scheduled_week_of_month) values ('topic-1', 'owner', 'performance', 2900000, null, 'first');
		insert into inspections(id,topic_id,trigger,status,started_at,cost,inspectable_bytes) values
			('whole', 'topic-1', 'creation', 'succeeded', '2026-11-01 00:00:00+00', 90.8, 14800000);
	`)
	fixtures.exec(`update inspections set finding_usage='{"bySubject":{"hotPathIo":{"scopeBytes":14800000,"dollars":80}}}';
		insert into inspection_model_calls(inspection_id,measurement) values ('whole','{"role":"finder","costDollars":80}')`)
	expect(
		await loadInspectionEstimateCents("topic-1", undefined, {
			mode: "full",
			inspectionModel: "anthropicPremium",
			bytes: 7400000,
			alias: "legacy",
			scopeBytes: { hotPathIo: 7400000 },
		}),
	).toBe(5080)
})

test("a Topic with no succeeded Inspection is estimated from its measured size, and another Topic has none", async () => {
	fixtures.exec(`
		insert into topic_repositories(topic_id,owner_id,inspection_kind,inspectable_bytes,paused_at,scheduled_week_of_month) values ('topic-1', 'owner', 'performance', 2900000, null, 'first');
		insert into inspections(id,topic_id,trigger,status,started_at,cost,inspectable_bytes) values ('failed', 'topic-1', 'creation', 'failed', '2026-11-01 00:00:00+00', 9, 2900000);
	`)
	expect(await loadInspectionEstimateCents("topic-1")).toBe(15310)
	expect(await loadInspectionEstimateCents("topic-2")).toBeNull()

	// Reprice the same selection on Sol with the default Opus script.
	fixtures.exec("update topic_repositories set inspection_model = 'openaiStandard' where topic_id = 'topic-1'")
	expect(await loadInspectionEstimateCents("topic-1")).toBe(4524)
})

test("Tech Stack averages full and incremental charges without scaling by source size", async () => {
	// changing the size of the selection does not change the cost of a local import search
	fixtures.exec(`
		insert into topic_repositories(topic_id,owner_id,inspection_kind,inspectable_bytes)
			values ('stack','owner','upgrades',24398890);
	`)
	expect(await loadInspectionEstimateCents("stack")).toBe(500)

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
		insert into topics(id, scheduled_time, scheduled_day_of_week) values ('stack','09:00:00','monday');
		insert into topic_repositories(topic_id,owner_id,inspection_kind,inspectable_bytes,scheduled_frequency,scheduled_week_of_month)
			values ('stack','owner','upgrades',1000000,'monthly','first');
		insert into inspections(id,topic_id,trigger,status,started_at,cost,inspectable_bytes)
			values ('initial','stack','creation','succeeded','2026-11-30 12:00:00+00',21,1000000);
	`)

	fixtures.exec("update inspections set inspection_kind='upgrades' where topic_id='stack'")
	// the monthly schedule reserves one start, and the weekly one four
	const now = new Date("2026-12-01")
	expect(await loadScheduledInspectionCentsLeft("owner", now)).toBe(2100)
	fixtures.exec("update topic_repositories set scheduled_frequency='weekly'")
	expect(await loadScheduledInspectionCentsLeft("owner", now)).toBe(8400)
})

test("the reserve sums each Topic left to schedule this month, and a paused Topic adds nothing", async () => {
	// Separate scheduled work from paused and completed Topics.
	// of the month is under way
	fixtures.exec(`
		insert into topics(id, scheduled_time, scheduled_day_of_week) values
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
	expect(await loadScheduledInspectionCentsLeft("owner", new Date("2026-12-03T00:00:00Z"))).toBe(
		Number(await loadInspectionEstimateCents("due")),
	)

	// a skip of December 7 leaves the month with nothing to reserve, and putting it back restores it
	fixtures.exec("insert into schedule_changes values ('due', 'skip', '2026-12-07', null)")
	expect(await loadScheduledInspectionCentsLeft("owner", new Date("2026-12-03T00:00:00Z"))).toBe(0)
	fixtures.exec("delete from schedule_changes")

	// an own-key owner reserves the recording alone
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

test("only complete, settled reads for this payer and route count toward the last three", async () => {
	fixtures.exec(`insert into topic_repositories(topic_id,owner_id,inspection_kind,inspectable_bytes) values('t','owner','upgrades',500);
	insert into inspections(id,topic_id,inspection_kind,status,cost,inspectable_bytes,started_at,read_alias)
	values ('complete','t','upgrades','succeeded',12,500,'1','one'),('partial','t','upgrades','succeeded',100,500,'3','one'),
	('other','t','upgrades','succeeded',80,500,'4','two'),('customer','t','upgrades','succeeded',44,500,'5','one'),
	('pending','t','upgrades','succeeded',31,500,'6','one'),('stopped','t','upgrades','succeeded',33,500,'7','one');
	update inspections set inspection_payer='customer' where id='customer';
	update inspections set report_gaps='private' where id='partial';
	update inspections set stop_requested_at='now' where id='stopped';
	insert into inspection_model_calls values ('pending','{"role":"finder","status":"pending"}',100);`)
	expect(
		await loadInspectionEstimateCents("t", undefined, {
			inspectionModel: "anthropicPremium",
			bytes: 500,
			alias: "one",
			scopeBytes: {},
			mode: "full",
		}),
	).toBe(1200)
	// A partial predecessor already paid for some of the completed selection.
	fixtures.exec("update inspections set resumed_from='first-attempt' where id='complete'")
	expect(
		await loadInspectionEstimateCents("t", undefined, {
			inspectionModel: "anthropicPremium",
			bytes: 500,
			alias: "one",
			scopeBytes: {},
			mode: "full",
		}),
	).toBe(500)
})

test("unquoted reads use the selected model even after switching back", async () => {
	fixtures.exec(`insert into topic_repositories(topic_id,owner_id,inspection_kind,inspectable_bytes) values ('switch','owner','performance',2900000);
 insert into inspections(id,topic_id,status,started_at,cost,inspectable_bytes,read_alias,finding_usage)
 values ('cheaper','switch','succeeded','2026-12-01',10,2900000,'reader','{"inspectionModel":"anthropicStandard"}');
 insert into inspection_model_calls(inspection_id,measurement) values ('cheaper','{"role":"finder","costDollars":9}')`)
	expect(await loadInspectionEstimateCents("switch")).toBe(15310)
	fixtures.exec("update topic_repositories set inspection_model='anthropicStandard'")
	expect(await loadInspectionEstimateCents("switch")).toBe(8771)
	fixtures.exec("update topic_repositories set inspection_model='anthropicPremium'")
	expect(await loadInspectionEstimateCents("switch")).toBe(15310)
})

test("a missing route cannot override an explicit historical model", async () => {
	// Reuse premium history only when its model is compatible with the selected route.
	fixtures.exec(`insert into topic_repositories(topic_id,owner_id,inspection_kind,inspectable_bytes) values ('changed','owner','upgrades',500);
	insert into inspections(id,topic_id,inspection_kind,status,cost,inspectable_bytes,started_at,finding_usage)
	values ('cheap','changed','upgrades','succeeded',12,500,'1','{"inspectionModel":"anthropicStandard"}')`)
	const loadPlannedEstimateCents = (): Promise<number | null> =>
		loadInspectionEstimateCents("changed", undefined, {
			inspectionModel: "anthropicPremium",
			bytes: 500,
			alias: "one",
			scopeBytes: {},
			mode: "full",
		})
	// Discard historical pricing if the Topic changes model while the preview runs.
	fixtures.exec("update topic_repositories set inspection_model='anthropicStandard' where topic_id='changed'")
	expect(await loadPlannedEstimateCents()).toBeNull()
	// Compare the prior read only after the selected model matches again.
	fixtures.exec("update topic_repositories set inspection_model='anthropicPremium' where topic_id='changed'")
	expect(await loadPlannedEstimateCents()).toBe(500)
	fixtures.exec("update inspections set finding_usage=null where id='cheap'")
	expect(await loadPlannedEstimateCents()).toBe(1200)
})

test("only the open findings without fix guidance count as unchecked", async () => {
	// two that a recheck can still change, beside a checked one, a dismissed one, a fixed one and another Topic's
	fixtures.exec(`
		insert into inspection_findings values ('open','topic-1','open',null), ('back','topic-1','fixedUnverified',null),
			('checked','topic-1','reopened','Add a limit'), ('dismissed','topic-1','dismissed',null),
			('fixed','topic-1','fixed',null), ('other','topic-2','open',null)
	`)
	expect(await countUncheckedInspectionFindings("topic-1")).toBe(2)
	expect(await countUncheckedInspectionFindings("topic-3")).toBe(0)
})

test("retain the paid review in the actual cost and remove it from the next base price", async () => {
	// Use the same historical charge for a displayed range and a new review plan.
	fixtures.exec(`
	insert into topic_repositories(topic_id,owner_id,inspection_kind,inspectable_bytes) values ('topic-1','owner','performance',14800000);
	insert into inspections(id,topic_id,trigger,status,started_at,cost,inspectable_bytes,read_estimate_cents,finding_usage)
	values ('whole','topic-1','creation','succeeded','2026-11-01',90.8,14800000,8000,'{"skillMicros":5000000}');
	insert into inspection_model_calls(inspection_id,measurement) values ('whole','{"role":"finder","costDollars":80}');
	`)
	const [last] = await loadSucceededInspectionCosts("topic-1")
	expect(last).toMatchObject({ estimatedCents: 8000, actualCents: 9080, finderDollars: 75 })
})
