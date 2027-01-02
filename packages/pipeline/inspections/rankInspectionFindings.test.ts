import { Database } from "bun:sqlite"
// Carl's finding ranks over a stubbed pool and a stubbed model: the ids kept from the call's output, the ranks saved
// as old ones are cleared, a Topic with no open finding making no call, a refused call leaving every finding
// unranked, and the prompt's fence
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import {
	restoreConnectionPool,
	type SentQuery,
	stubConnectionPool,
	toStoredJson,
	toStoredText,
} from "@carlnotes/db/connectionPoolStub"
import * as visitorPageCaches from "@carlnotes/db/visitorPageCaches"
import { toUntrustedFences } from "@carlnotes/models/prompts/untrustedFenceTestFixtures"
import * as monitoring from "@carlnotes/server/monitoring"
import { type ChapterOrderInspectionFinding, toChapterOrderedInspectionFindings } from "./inspectionEmailContent"
import { stubInspectModel, toStubTextTurn } from "./inspectionModelTestStub"
import {
	buildInspectionFindingRanksPrompt,
	type RankableInspectionFinding,
	rankInspectionFindings,
	toRankedInspectionFindingIds,
} from "./rankInspectionFindings"

// a low open finding, and the Topic's open findings, it and a high one
const LOW_FINDING: RankableInspectionFinding = {
	id: "finding-1",
	impact: "low",
	findingType: "nPlusOneQuery",
	subject: "concurrencyAndJobs",
	title: "Each order queries its customer",
	filePath: "src/orders.ts",
	symbolName: "listOrders",
	mechanism: "Reads each order's customer in its own query.",
}
const OPEN_FINDINGS: RankableInspectionFinding[] = [
	LOW_FINDING,
	{
		id: "finding-2",
		impact: "high",
		findingType: "unboundedQuery",
		subject: null,
		title: null,
		filePath: "app/reports/stock.py",
		symbolName: "stock_report",
		mechanism: "Loads every warehouse row on each report.",
	},
]

// put the pool and every spy back
afterEach(() => {
	restoreConnectionPool()
	mock.restore()
})

for (const actions of [[], ["resolved", "a", "a", null, "b"]]) {
	test(`upgrade ranking looks up only named actions and clears stale ranks with ${actions.length} actions`, async () => {
		const rows = actions.map((inspectionFindingFingerprint) => ({ inspectionFindingFingerprint }))
		// Supply the stored action list and deliberately reverse the matching rows.
		const queries = stubConnectionPool(({ text }) => {
			if (text.includes('from "inspections"')) {
				return [[toStoredJson({ rows, incomplete: false })]]
			}
			// Omit the resolved finding and return matches in database order.
			if (text.includes('from "inspection_findings"')) {
				return [
					["second", "b"],
					["first", "a"],
				]
			}
			return []
		})
		// Resolve the named fingerprints before limiting the action order.
		const clear = spyOn(visitorPageCaches, "clearVisitorPagesOfTopic").mockResolvedValue(undefined)
		const result = await rankInspectionFindings({ topicId: "target", inspectionKind: "upgrades" })
		const reads = queries.filter((query) => query.text.includes('from "inspection_findings"'))
		expect(reads).toHaveLength(actions.length ? 1 : 0)
		if (actions.length) {
			expect(reads[0]?.values.slice(-3)).toEqual(["resolved", "a", "b"])
		}
		// Clear the previous selection even for an empty publication.
		expect(result.rankedCount).toBe(actions.length ? 2 : 0)
		expect(queries.at(-1)?.text).toContain('update "inspection_findings"')
		if (actions.length) {
			expect(queries.at(-1)?.values.slice(0, 2)).toEqual(["first", "second"])
		}
		expect(clear).toHaveBeenCalledWith("target")
	})
}

// what a run of the step returns and records
type FindingRanksRun = {
	result: Awaited<ReturnType<typeof rankInspectionFindings>>
	sentQueries: SentQuery[]
	modelRequests: Record<string, unknown>[]
	reportSpy: ReturnType<typeof spyOn>
}

// the step over a pool that holds the open findings given and a model that returns the text, with each query, each
// model request, and each reported error recorded
async function runFindingRanksStep({
	openFindings = OPEN_FINDINGS,
	modelText,
}: {
	openFindings?: RankableInspectionFinding[]
	modelText: string
}): Promise<FindingRanksRun> {
	// the open findings' read, in its column order, with each repository text stored encrypted
	const openRows = openFindings.map(({ id, impact, findingType, subject, title, filePath, symbolName, mechanism }) => [
		id,
		impact,
		findingType,
		subject,
		toStoredText(title),
		toStoredText(filePath),
		toStoredText(symbolName),
		toStoredText(mechanism),
	])
	const sentQueries = stubConnectionPool(({ text }) => (text.startsWith('select "id", "impact"') ? openRows : []))

	// the page copies' clear, the error report, and the model
	spyOn(visitorPageCaches, "clearVisitorPagesOfTopic").mockResolvedValue(undefined)
	const reportSpy = spyOn(monitoring, "reportError").mockImplementation(() => undefined)
	const modelRequests: Record<string, unknown>[] = []
	stubInspectModel(async (request) => {
		modelRequests.push(request)
		return toStubTextTurn(modelText)
	})

	// the step
	const result = await rankInspectionFindings({ topicId: "topic-1", inspectionKind: "performance" })
	return { result, sentQueries, modelRequests, reportSpy }
}

// run each statement on SQLite, where the Topic has a published report
function stubRankingDatabase(database: Database, mergedFindings: Record<string, string> = {}): void {
	database.exec("create table inspections(topic_id text, status text, started_at integer, report_card text)")
	database
		.query("insert into inspections values('target','succeeded',1,?)")
		.run(JSON.stringify({ score: 90, mergedFindings }))

	// bind each value by its number
	spyOn(visitorPageCaches, "clearVisitorPagesOfTopic").mockResolvedValue(undefined)
	stubConnectionPool(({ text, values }) => {
		const parameters = Object.fromEntries(values.map((value, i) => [`$${i + 1}`, String(value)]))
		return database.query(text).all(parameters) as unknown[][]
	})
}

// A rank update always scopes both its new positions and the old ranks to the same Topic.
function toRankedIds(sentQueries: SentQuery[]): unknown[] {
	const updates = sentQueries.filter(({ text }) => text.startsWith('update "inspection_findings"'))
	expect(updates).toHaveLength(1)

	// the one update's positions, its clear of old ranks, its Topic, and the ids it ranks
	const [update] = updates
	expect(update?.text).toContain("array_position")
	expect(update?.text).toContain('"severity_rank" is not null')
	expect(update?.values).toContain("topic-1")
	return update?.values.filter((value) => typeof value === "string" && value.startsWith("finding-")) ?? []
}

test("the ids kept are ones the call was given, once each, in its order, and at most 30", () => {
	// a repeated id and one the call was not given
	expect(
		toRankedInspectionFindingIds({ rankedIds: ["finding-2", "finding-9", "finding-2", "finding-1"] }, OPEN_FINDINGS),
	).toEqual(["finding-2", "finding-1"])

	// 40 given findings ranked in full keep the first 30
	const manyFindings = Array.from({ length: 40 }, (_, i) => ({ ...LOW_FINDING, id: `finding-${i}` }))
	const rankedIds = toRankedInspectionFindingIds({ rankedIds: manyFindings.map(({ id }) => id) }, manyFindings)
	expect(rankedIds).toHaveLength(30)
	expect(rankedIds.at(-1)).toBe("finding-29")
})

test("the step ranks on the kind's inspection alias, replaces the Topic's ranks in one update", async () => {
	const { result, sentQueries, modelRequests } = await runFindingRanksStep({
		modelText: JSON.stringify({ rankedIds: ["finding-1", "finding-2"] }),
	})

	// one call on the Performance alias, with its cost
	expect(modelRequests).toHaveLength(1)
	expect(modelRequests[0]?.model).toBe("health-inspection-performance")
	expect(result.rankedCount).toBe(2)
	expect(result.dollars).toBeGreaterThan(0)

	// The rank array and the predicate use the same ids in model order.
	expect(toRankedIds(sentQueries)).toEqual(["finding-1", "finding-2", "finding-1", "finding-2"])
})

test("a Topic with no open finding makes no call, and a refused call is reported and ranks nothing", async () => {
	// no open finding clears the ranks with no call
	const empty = await runFindingRanksStep({ openFindings: [], modelText: "{}" })
	expect(empty.result).toEqual({ rankedCount: 0, dollars: 0 })
	expect(empty.modelRequests).toHaveLength(0)
	expect(toRankedIds(empty.sentQueries)).toEqual([])
	restoreConnectionPool()
	mock.restore()

	// a result that does not parse is reported, still paid for, and leaves every finding unranked
	const refused = await runFindingRanksStep({ modelText: "not json" })
	expect(refused.result.rankedCount).toBe(0)
	expect(refused.result.dollars).toBeGreaterThan(0)
	expect(refused.reportSpy).toHaveBeenCalled()
	expect(toRankedIds(refused.sentQueries)).toEqual([])
})

test("the prompt fences each finding's line and names the kind and the count outside the fence", async () => {
	const { prompt } = await buildInspectionFindingRanksPrompt({ inspectionKind: "performance", findings: OPEN_FINDINGS })

	// one fence holds both findings' lines, the untitled one with no title
	const fences = toUntrustedFences(prompt)
	expect(fences.map(({ value }) => value)).toEqual([
		[
			'- finding-1, low impact nPlusOneQuery (Concurrency and jobs) "Each order queries its customer" in listOrders at src/orders.ts: Reads each order\'s customer in its own query.',
			"- finding-2, high impact unboundedQuery (Database queries) in stock_report at app/reports/stock.py: Loads every warehouse row on each report.",
		].join("\n"),
	])

	// the kind and the count are written outside it
	expect(prompt).toContain("a Performance Health Code Inspection")
	expect(prompt).toContain("the 30 most severe findings")
})

test("Quality ranks beyond 400, breaks ties by reopening then fingerprint, and clears inactive rows", async () => {
	// 510 tied open issues
	using fixtures = new Database(":memory:")
	fixtures.exec(`
		create table inspection_findings(id text primary key, topic_id text, severity integer, affected_modules integer, affected_sites integer, status text, fingerprint text, severity_rank integer);
		with recursive ids(i) as (values(1) union all select i+1 from ids where i<510)
		insert into inspection_findings select printf('%04d',i),'target',2,1,2,'open',printf('%04d',i),null from ids;
	`)
	// rows that each win one tie, a fixed row with a stale rank, and another Topic's row
	fixtures.exec(`
		update inspection_findings set status='reopened' where id='0401';
		update inspection_findings set affected_modules=2 where id='0402';
		update inspection_findings set affected_sites=4 where id='0403';
		update inspection_findings set severity=1 where id='0404';
		update inspection_findings set status='fixed',severity_rank=1 where id='0405';
		update inspection_findings set topic_id='other',severity_rank=820 where id='0406';
	`)
	// Run the production ranking statement. SQLite uses numeric severity in Postgres enum order.
	stubRankingDatabase(fixtures)
	expect(await rankInspectionFindings({ topicId: "target", inspectionKind: "quality" })).toEqual({
		rankedCount: 508,
		dollars: 0,
	})
	expect(
		fixtures.query("select id from inspection_findings order by severity_rank nulls last limit 5").values().flat(),
	).toEqual(["0404", "0402", "0403", "0401", "0001"])
	expect(
		fixtures
			.query("select severity_rank from inspection_findings where id in ('0405','0406','0510') order by id")
			.values()
			.flat(),
	).toEqual([null, 820, 508])
})

// a Security Topic's 40 issues: medium off the hot path with one cited site, every other one under Injection, and the
// changes each test row makes. SQLite numbers severity in the Postgres enum's order, critical first
const SECURITY_FIXTURES = [
	"create table inspection_findings(id text primary key, topic_id text, severity integer, is_on_hot_path integer, affected_sites integer, status text, subject text, impact text, fingerprint text, severity_rank integer)",
	"with recursive ids(i) as (values(1) union all select i+1 from ids where i<40) insert into inspection_findings select printf('%04d',i),'target',2,0,1,'open',case when i%2 then 'injection' else 'secrets' end,'high',printf('%04d',i),null from ids",
	"update inspection_findings set severity=0,impact='low' where id='0040'",
	"update inspection_findings set severity=3 where id='0001'",
	"update inspection_findings set severity=1,affected_sites=5 where id='0010'",
	"update inspection_findings set severity=1,is_on_hot_path=1 where id='0011'",
	"update inspection_findings set severity=1,status='reopened' where id='0012'",
	"update inspection_findings set severity=1,affected_sites=3,fingerprint='z' where id='0013'",
	"update inspection_findings set severity=1,affected_sites=3,fingerprint='a' where id='0014'",
	"update inspection_findings set severity=1,is_on_hot_path=1,status='reopened' where id='0015'",
	"update inspection_findings set status='fixed',severity_rank=3 where id='0020'",
	"update inspection_findings set status='dismissed',severity_rank=4 where id='0021'",
	"insert into inspection_findings values('0041','other',0,1,9,'open','secrets','high','0041',820)",
].join(";\n")

// the critical issue, then the high ones by hot path, reopening, distinct sites, and fingerprint, then the mediums
const SECURITY_RANK_ORDER_START = ["0040", "0015", "0011", "0012", "0010", "0014", "0013", "0002", "0003"]

// one Security row as the chapter order and the subject filter read it
type SecurityRankRow = ChapterOrderInspectionFinding & { id: string; subject: string }

test("Security ranks every open issue in code, ties broken in order, and makes no call", async () => {
	// the production ranking statement over the fixtures
	using fixtureDatabase = new Database(":memory:")
	fixtureDatabase.exec(SECURITY_FIXTURES)
	stubRankingDatabase(fixtureDatabase)

	// a model that records any call, and the ranking with no call and no cost
	const modelRequests: unknown[] = []
	stubInspectModel(async (modelRequest) => {
		modelRequests.push(modelRequest)
		return toStubTextTurn("{}")
	})
	expect(await rankInspectionFindings({ topicId: "target", inspectionKind: "security" })).toEqual({
		rankedCount: 38,
		dollars: 0,
	})
	expect(modelRequests).toHaveLength(0)

	// the order, the low issue last, cleared ranks on fixed and dismissed issues, and another Topic's rank kept
	const rankedIds = fixtureDatabase
		.query(
			"select id from inspection_findings where severity_rank is not null and topic_id='target' order by severity_rank",
		)
		.values()
		.flat()
	expect(rankedIds.slice(0, SECURITY_RANK_ORDER_START.length)).toEqual(SECURITY_RANK_ORDER_START)
	expect(rankedIds.at(-1)).toBe("0001")
	expect(
		fixtureDatabase
			.query("select severity_rank from inspection_findings where id in ('0020','0021','0041') order by id")
			.values(),
	).toEqual([[null], [null], [820]])

	// the first 30 hold the critical issue created last and every high one
	expect(rankedIds.slice(0, 30)).toEqual(expect.arrayContaining(SECURITY_RANK_ORDER_START.slice(0, 7)))
})

test("an issue that the report merged into another one gets no rank, and the ranks have no gap", async () => {
	using fixtureDatabase = new Database(":memory:")
	fixtureDatabase.exec(SECURITY_FIXTURES)
	stubRankingDatabase(fixtureDatabase, { "0015": "0040" })
	expect((await rankInspectionFindings({ topicId: "target", inspectionKind: "security" }))?.rankedCount).toBe(37)

	// expect the issue after the merged one to have its place
	const rankedIds = fixtureDatabase
		.query("select id from inspection_findings where topic_id='target' and severity_rank<=3 order by severity_rank")
		.values()
		.flat()
	expect(rankedIds).toEqual(["0040", "0011", "0012"])
})

test("Security ranks a critical issue reported after 450 low ones first, and ranks every one of them", async () => {
	// 450 low issues, then one critical issue reported last, in the Security table
	using fixtureDatabase = new Database(":memory:")
	fixtureDatabase.exec(
		[
			SECURITY_FIXTURES.split(";\n")[0],
			"with recursive ids(i) as (values(1) union all select i+1 from ids where i<451) insert into inspection_findings select printf('%04d',i),'target',3,0,1,'open','injection','low',printf('%04d',i),null from ids",
			"update inspection_findings set severity=0,impact='high' where id='0451'",
		].join(";\n"),
	)
	stubRankingDatabase(fixtureDatabase)

	// every issue ranked, the critical one first, and each rank distinct so filters and pages reach every issue
	expect(await rankInspectionFindings({ topicId: "target", inspectionKind: "security" })).toEqual({
		rankedCount: 451,
		dollars: 0,
	})
	const severityRanks = fixtureDatabase
		.query("select id, severity_rank from inspection_findings order by severity_rank")
		.values() as [string, number][]
	expect(severityRanks[0]?.[0]).toBe("0451")
	expect(new Set(severityRanks.map(([, severityRank]) => severityRank)).size).toBe(451)
})

test("Security ranks are the same on a second ranking, and a subject filter and the chapters keep their order", async () => {
	// the production ranking statement over the fixtures
	using fixtureDatabase = new Database(":memory:")
	fixtureDatabase.exec(SECURITY_FIXTURES)
	stubRankingDatabase(fixtureDatabase)

	// rank twice and read the ranks after each ranking
	const readRanks = (): unknown[][] =>
		fixtureDatabase
			.query("select id, severity_rank from inspection_findings where topic_id='target' order by id")
			.values()
	await rankInspectionFindings({ topicId: "target", inspectionKind: "security" })
	const firstRanks = readRanks()
	await rankInspectionFindings({ topicId: "target", inspectionKind: "security" })
	expect(readRanks()).toEqual(firstRanks)

	// the Injection filter keeps the full ranking's relative order
	const findingRows = fixtureDatabase
		.query(
			"select id, subject, impact, status, severity_rank as severityRank from inspection_findings where topic_id='target' order by id",
		)
		.all() as SecurityRankRow[]
	const rankOrder = findingRows
		.filter((findingRow) => findingRow.severityRank !== null)
		.toSorted((first, second) => (first.severityRank ?? 0) - (second.severityRank ?? 0))
	const injectionIds = fixtureDatabase
		.query(
			"select id from inspection_findings where topic_id='target' and subject='injection' and severity_rank is not null order by severity_rank",
		)
		.values()
		.flat()
	expect(injectionIds).toEqual(rankOrder.filter((findingRow) => findingRow.subject === "injection").map(({ id }) => id))

	// chapters follow the ranks, even where the critical issue has low impact
	const chapterIds = toChapterOrderedInspectionFindings(findingRows).map(({ id }) => id)
	expect(chapterIds.slice(0, SECURITY_RANK_ORDER_START.length)).toEqual(SECURITY_RANK_ORDER_START)
	expect(chapterIds).toEqual(rankOrder.map(({ id }) => id))
})
