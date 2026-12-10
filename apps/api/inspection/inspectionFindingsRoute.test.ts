// the Inspection Findings routes: following the cursors or the numbered pages returns each finding once in the read's
// order under a status filter, Carl's ranks first, with how many findings the statuses match. each finding has its shown
// lines' permalink, its title, and the reader's own thumbs, one finding reads by its id, any signed-in viewer sets and clears their thumbs with the note beside them, mark fixed, dismiss, and restore
// allow and refuse each status by the delta's table under the Topic's row lock, a user who may view and not update gets
// 403 with nothing written, a user who may not view gets 404, and a change clears the Topic's shared page copies while
// a refusal clears nothing. a page also says whether the reader may read Fix Prompts and update findings
import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test"
import {
	type InspectionDismissalReason,
	type InspectionFinding,
	type InspectionFindingImpact,
	type InspectionFindingStatus,
	type InspectionFindingsResponse,
	inspectionFindingImpacts,
	inspectionFindingStatuses,
} from "@carlnotes/contracts/inspections"
import { FINDING_RATING_NOTE_LIMIT } from "@carlnotes/contracts/payloads"
import {
	FREE_USER_ACCESS_ROW,
	restoreConnectionPool,
	type SentQuery,
	stubConnectionPool,
	toPlainSentValue,
	toStoredText,
} from "@carlnotes/db/connectionPoolStub"
import type { topics } from "@carlnotes/db/schema/topics"
import * as visitorPageCaches from "@carlnotes/db/visitorPageCaches"

// the signed-in app, the access read the tests stub, and the routes
import { toSignedInApp } from "../testSession"
import * as accessibleFindings from "../topic/accessibleFindings"
import { inspectionFindingsRoute } from "./inspectionFindingsRoute"

// a stored finding as the fake table holds it
type StoredFinding = {
	id: string
	status: InspectionFindingStatus
	impact: InspectionFindingImpact
	issueDismissalReason: InspectionDismissalReason | null
	lastSeenEpoch: string
	firstInspectionId: string
	// its reported range and focus line
	startLine: number
	endLine: number
	focusLine: number
	// its title, null until a model writes it, and Carl's rank of it, null if he did not rank it
	title: string | null
	severityRank: number | null
}

// a reader's stored thumbs and the note beside them
type StoredRating = { rating: string; note: string | null }

// the Topic of the owning team: owner-1 leads it and member-1 is a member. shared-1 belongs to a Team the Topic is only
// shared into, and outsider-1 may not view it
const TOPIC = { id: "topic-1", ownerId: "owner-1", visibility: "private", teamId: "team-1" }
const LATEST_INSPECTION_ID = "inspection-2"
const LATEST_SUCCEEDED_COMMIT_SHA = "abc1234"
const COUNTS = { newCount: 1, fixedCount: 3, stillOpenCount: 2, reopenedCount: 0 }

// the fake tables, the queries sent, and the Topic's cleared page copies. a rating's key is its finding's id and its
// user's id, and a rating saved without a note keeps none
let storedFindings: StoredFinding[]
let storedRatings: Map<string, StoredRating>
let sentQueries: SentQuery[]
let clearedTopicIds: string[]

// a stored finding, open and of high impact unless the test says otherwise
function toStoredFinding(id: string, fields: Partial<StoredFinding> = {}): StoredFinding {
	return {
		id,
		status: "open",
		impact: "high",
		issueDismissalReason: null,
		lastSeenEpoch: "1764720000.000000",
		firstInspectionId: "inspection-1",
		startLine: 40,
		endLine: 48,
		focusLine: 44,
		title: "Each order runs its own query",
		severityRank: null,
		...fields,
	}
}

// a stored finding as the read's select returns it for a reader, null for a visitor, in its column order
function toFindingRow(finding: StoredFinding, readerId: string | null): unknown[] {
	const { id, status, impact, issueDismissalReason, lastSeenEpoch, firstInspectionId, title, severityRank } = finding
	const lastSeenAt = new Date(Number(lastSeenEpoch) * 1000).toISOString()
	const { startLine, endLine, focusLine } = finding
	const storedRating = readerId ? storedRatings.get(`${id}:${readerId}`) : undefined
	const { rating = null, note = null } = storedRating ?? {}
	return [
		...[id, "nPlusOneQuery", "databaseQueries", toStoredText("src/orders.ts"), toStoredText("OrderService.listOrders")],
		...[startLine, endLine, focusLine],
		...[toStoredText("One query runs for each order."), toStoredText("Read the customers in one query.")],
		...[impact, status, issueDismissalReason],
		...[
			null,
			false,
			firstInspectionId,
			"def5678",
			toStoredText("Load the cart once"),
			lastSeenAt,
			lastSeenEpoch,
			toStoredText(title),
			severityRank,
		],
		...[rating, toStoredText(note)],
	]
}

// the reader a finding select joins the thumbs of, bound first, or null for a visitor's select, which joins none
function toReaderId({ text, values }: SentQuery): string | null {
	return text.includes('"inspection_finding_ratings"."user_id" = $1') ? String(values[0]) : null
}

// the statuses Carl ranks, each status's place in the read with open and reopened together, and an unranked finding's
// rank key, after every rank
const RANKED_STATUSES: InspectionFindingStatus[] = ["reopened", "open"]
const STATUS_KEYS: Record<InspectionFindingStatus, number> = {
	reopened: 0,
	open: 0,
	fixedUnverified: 1,
	fixed: 2,
	dismissed: 3,
}
const UNRANKED_KEY = 2_147_483_647

// the read's order: status, then Carl's ranks of the open and reopened findings, then impact, then last seen with the
// newest first, then id
function toOrderKey(finding: StoredFinding): [number, number, number, number, string] {
	const rankKey = RANKED_STATUSES.includes(finding.status) ? (finding.severityRank ?? UNRANKED_KEY) : UNRANKED_KEY
	const impactRank = inspectionFindingImpacts.indexOf(finding.impact)
	return [STATUS_KEYS[finding.status], rankKey, impactRank, -Number(finding.lastSeenEpoch), finding.id]
}

// the findings the read holds in its order
function toReadFindings(findings: StoredFinding[]): StoredFinding[] {
	return findings.toSorted((left, right) => compareOrderKeys(toOrderKey(left), toOrderKey(right)))
}

// compare two order keys value by value
function compareOrderKeys(left: ReturnType<typeof toOrderKey>, right: ReturnType<typeof toOrderKey>): number {
	// the first value that differs decides
	for (const [index, leftValue] of left.entries()) {
		const rightValue = right[index] as typeof leftValue
		if (leftValue !== rightValue) {
			return leftValue < rightValue ? -1 : 1
		}
	}
	return 0
}

// the page select as Postgres runs it: the reader if signed in, the Topic, then the statuses if filtered, then the
// cursor's five values if after a cursor, then the limit, then the offset if past the first page, each bound in that
// order
function selectFindingsPage(sentQuery: SentQuery): unknown[][] {
	const { text, values: boundValues } = sentQuery
	const readerId = toReaderId(sentQuery)
	const offset = text.includes(" offset $") ? Number(boundValues.at(-1)) : 0
	const values = offset ? boundValues.slice(0, -1) : boundValues
	const limit = Number(values.at(-1))
	const isAfterCursor = text.includes("-extract(epoch")
	const statuses = values.slice(readerId ? 2 : 1, isAfterCursor ? -6 : -1) as InspectionFindingStatus[]

	// the cursor's order key, if after a cursor
	const [cursorStatusKey, cursorRankKey, cursorImpact, cursorEpoch, cursorId] = values.slice(-6, -1) as string[]
	const cursorKey: ReturnType<typeof toOrderKey> = [
		Number(cursorStatusKey),
		Number(cursorRankKey),
		inspectionFindingImpacts.indexOf(cursorImpact as InspectionFindingImpact),
		-Number(cursorEpoch),
		cursorId ?? "",
	]

	// the findings the read holds that match, after the cursor, past the offset, up to the limit
	return toReadFindings(storedFindings)
		.filter((finding) => statuses.length === 0 || statuses.includes(finding.status))
		.filter((finding) => !isAfterCursor || compareOrderKeys(toOrderKey(finding), cursorKey) > 0)
		.slice(offset, offset + limit)
		.map((finding) => toFindingRow(finding, readerId))
}

// the count of the Topic's findings of the statuses bound after it
function countFindings({ values }: SentQuery): unknown[][] {
	const statuses = values.slice(1) as InspectionFindingStatus[]
	return [[storedFindings.filter((finding) => statuses.length === 0 || statuses.includes(finding.status)).length]]
}

// the rows of the queries that read no finding: each user's access row, the Topic's row lock and repository, the latest
// compared Inspection's counts, and the latest succeeded Inspection's commit
const FIXED_ANSWERS: [RegExp, unknown[][]][] = [
	[/from "users"/, [FREE_USER_ACCESS_ROW]],
	[/from "topics"/, [["topic-1"]]],
	[/from "topic_repositories"/, [["acme", "shop"]]],
	[/^select "id", "finding_counts" from "inspections"/, [[LATEST_INSPECTION_ID, COUNTS]]],
	[/^select "commit_sha" from "inspections"/, [[LATEST_SUCCEEDED_COMMIT_SHA]]],
]

// the queries of the read, the gate, and an update, answered from the fake table
function answerQuery(sentQuery: SentQuery): unknown[][] {
	const { text, values } = sentQuery

	// the gate's memberships of the owning team, where member-1 is a member
	if (text.includes('from "team_members"')) {
		const ownerMembership = ["owner-1", "leader"]
		return values.includes("member-1") ? [["member-1", "member"], ownerMembership] : [ownerMembership]
	}

	// a query that reads no finding, then one that reads or writes the fake table
	const fixedAnswer = FIXED_ANSWERS.find(([sqlPattern]) => sqlPattern.test(text))
	return fixedAnswer ? fixedAnswer[1] : answerFindingQuery(sentQuery)
}

// a rating's upsert binds the finding, the user, the rating, and a note it sets first, and its clear binds the finding
// and the user. an upsert that sets no note keeps the saved one
function keepStoredRating({ text, values }: SentQuery): void {
	const ratingKey = `${values[0]}:${values[1]}`
	if (text.startsWith('delete from "inspection_finding_ratings"')) {
		storedRatings.delete(ratingKey)
		return
	}

	// the upsert's note, or the saved one if it sets none
	const note = text.includes('"note" = ')
		? (toPlainSentValue(values[3]) as string | null)
		: storedRatings.get(ratingKey)?.note
	storedRatings.set(ratingKey, { rating: String(values[2]), note: note ?? null })
}

// an update's read of a finding's state and its write, a rating's check of its finding and its write, a read of one
// finding, or a page
function answerFindingQuery(sentQuery: SentQuery): unknown[][] {
	const { text, values } = sentQuery
	if (text.startsWith('select "status", "dismissal_reason", "last_seen_commit_sha"')) {
		const finding = storedFindings.find((storedFinding) => storedFinding.id === values[0])
		return finding ? [[finding.status, finding.issueDismissalReason, "def5678"]] : []
	}

	// a rating's check names the finding, then its Topic, which every stored finding belongs to
	if (text.startsWith('select "id" from "inspection_findings"')) {
		return storedFindings.some((storedFinding) => storedFinding.id === values[0]) ? [[values[0]]] : []
	}

	// a rating's upsert or clear
	if (/^(insert into|delete from) "inspection_finding_ratings"/.test(text)) {
		keepStoredRating(sentQuery)
		return []
	}

	// the update sets the status and the dismissal reason, and names the finding last
	if (text.startsWith('update "inspection_findings"')) {
		const finding = storedFindings.find((storedFinding) => storedFinding.id === values.at(-1))
		Object.assign(finding ?? {}, { status: values[0], issueDismissalReason: values[1] })
		return []
	}

	return answerFindingListQuery(sentQuery)
}

function answerFindingListQuery(sentQuery: SentQuery): unknown[][] {
	const { text, values } = sentQuery
	// The menu uses the entire list even when only one page is visible.
	if (text.includes('from "inspection_findings"') && text.includes("group by")) {
		return storedFindings.map(({ status }) => [status, "nPlusOneQuery", null, 1])
	}

	// the count of a page's findings
	if (text.startsWith('select count(*) from "inspection_findings"')) {
		return countFindings(sentQuery)
	}

	// one finding by its id, bound before the limit, or a page
	if (text.includes('from "inspection_findings"') && /"inspection_findings"\."id" = \$\d+\)/.test(text)) {
		const finding = storedFindings.find((storedFinding) => storedFinding.id === values.at(-2))
		return finding ? [toFindingRow(finding, toReaderId(sentQuery))] : []
	}
	return text.includes('from "inspection_findings"') ? selectFindingsPage(sentQuery) : []
}

// a Topic that each user but outsider-1 may view, the fake table's queries, and the cleared page copies recorded
beforeEach(() => {
	storedFindings = []
	storedRatings = new Map()
	clearedTopicIds = []
	sentQueries = stubConnectionPool(answerQuery)
	spyOn(accessibleFindings, "loadViewableTopic").mockImplementation(async (userId) =>
		userId === "outsider-1" ? null : (TOPIC as typeof topics.$inferSelect),
	)
	spyOn(visitorPageCaches, "clearVisitorPagesOfTopic").mockImplementation(async (topicId) => {
		clearedTopicIds.push(topicId)
	})
})

// put the pool and the spies back
afterEach(() => {
	restoreConnectionPool()
	mock.restore()
})

// read a page of the findings as a user, and return the status and the body
async function readFindings(userId: string, query = ""): Promise<[number, InspectionFindingsResponse]> {
	const response = await toSignedInApp(inspectionFindingsRoute, userId).request(
		`/topics/topic-1/inspection-findings${query}`,
	)
	return [response.status, (await response.json()) as InspectionFindingsResponse]
}

// send an update of a finding as a user, and return the status and the body
async function updateFinding(
	userId: string,
	findingId: string,
	action: "mark-fixed" | "dismiss" | "restore",
	issueDismissalReason?: InspectionDismissalReason,
): Promise<[number, { finding?: InspectionFinding; findingStatus?: InspectionFindingStatus }]> {
	const response = await toSignedInApp(inspectionFindingsRoute, userId).request(
		`/topics/topic-1/inspection-findings/${findingId}/${action}`,
		{
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify(issueDismissalReason ? { issueDismissalReason } : {}),
		},
	)
	return [response.status, await response.json()]
}

// read one finding as a user, or as a visitor, and return the status and the body
async function readFinding(
	userId: string | null,
	findingId: string,
): Promise<[number, { finding?: InspectionFinding }]> {
	const app = userId ? toSignedInApp(inspectionFindingsRoute, userId) : inspectionFindingsRoute
	const response = await app.request(`/topics/topic-1/inspection-findings/${findingId}`)
	return [response.status, await response.json()]
}

// send a user's thumbs on a finding, or a visitor's, and return the status and the body
async function rateFinding(
	userId: string | null,
	findingId: string,
	rating: "up" | "down" | null,
	note?: string,
): Promise<[number, { finding?: InspectionFinding }]> {
	const app = userId ? toSignedInApp(inspectionFindingsRoute, userId) : inspectionFindingsRoute
	const response = await app.request(`/topics/topic-1/inspection-findings/${findingId}/rating`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ rating, note }),
	})
	return [response.status, await response.json()]
}

// the writes a test sent: the finding updates and the event inserts
function toWrites(): { updates: SentQuery[]; events: SentQuery[] } {
	return {
		updates: sentQueries.filter(({ text }) => text.startsWith('update "inspection_findings"')),
		events: sentQueries.filter(({ text }) => text.startsWith('insert into "inspection_finding_events"')),
	}
}

test("following the cursors returns each of 120 findings once in their order, with the counts on every page", async () => {
	// every status and impact, with last seen times that repeat so the id breaks ties
	storedFindings = Array.from({ length: 120 }, (_, index) =>
		toStoredFinding(`finding-${String(index).padStart(3, "0")}`, {
			status: inspectionFindingStatuses[index % 5],
			impact: inspectionFindingImpacts[index % 3],
			lastSeenEpoch: `17647200${String(index % 7).padStart(2, "0")}.${String(index % 4).padStart(6, "0")}`,
		}),
	)

	// the pages, following each next cursor
	const pageSizes: number[] = []
	const readIds: string[] = []
	let cursor: string | null = null
	do {
		// each page returns the counts, and its findings are kept in order
		const [status, page] = await readFindings("member-1", cursor ? `?cursor=${cursor}` : "")
		expect(status).toBe(200)
		expect(page.counts).toEqual(COUNTS)
		pageSizes.push(page.findings.length)
		readIds.push(...page.findings.map(({ id }) => id))
		cursor = page.nextCursor
	} while (cursor)

	// every finding, 50, 50, and 20, each once, in the read's order
	const orderedIds = toReadFindings(storedFindings).map(({ id }) => id)
	expect(pageSizes).toEqual([50, 50, 20])
	expect(readIds).toEqual(orderedIds)
})

test("the Topics feed pages through five inspection findings at a time and keeps the filtered count", async () => {
	// the last page is short, and the fixed finding stays out of the list
	storedFindings = Array.from({ length: 13 }, (_, index) =>
		toStoredFinding(`finding-${String(index).padStart(3, "0")}`, { status: index < 12 ? "open" : "fixed" }),
	)
	const pages = await Promise.all(
		[1, 2, 3].map(
			async (pageNumber) => (await readFindings("member-1", `?statuses=open&pageSize=5&page=${pageNumber}`))[1],
		),
	)
	expect(pages.map(({ findings }) => findings.length)).toEqual([5, 5, 2])
	expect(pages.map(({ findingCount }) => findingCount)).toEqual([12, 12, 12])
	expect(pages.map((page) => page.filterCounts?.databaseQueries)).toEqual([12, 12, 12])
	expect(pages.flatMap(({ findings }) => findings.map(({ id }) => id))).toEqual(
		storedFindings.slice(0, 12).map(({ id }) => id),
	)

	// only the two list sizes are available
	const [status] = await readFindings("member-1", "?page=1&pageSize=500")
	expect(status).toBe(400)
})

test("the numbered pages hold 10 findings each in the read's order, with how many findings the statuses match", async () => {
	// 25 open findings and 5 fixed ones
	storedFindings = Array.from({ length: 30 }, (_, index) =>
		toStoredFinding(`finding-${String(index).padStart(3, "0")}`, { status: index < 25 ? "open" : "fixed" }),
	)

	// the three pages of every finding, 10, 10, and 10, each once, in the read's order, each with the count of 30
	const pages = await Promise.all(
		[1, 2, 3].map(async (pageNumber) => (await readFindings("member-1", `?page=${pageNumber}`))[1]),
	)
	expect(pages.map(({ findings }) => findings.length)).toEqual([10, 10, 10])
	expect(pages.flatMap(({ findings }) => findings.map(({ id }) => id))).toEqual(
		toReadFindings(storedFindings).map(({ id }) => id),
	)
	expect(pages.map(({ findingCount }) => findingCount)).toEqual([30, 30, 30])

	// the open findings' third page holds the last 5, with the count of 25
	const [, openPage] = await readFindings("member-1", "?statuses=open&page=3")
	expect(openPage.findings.map(({ id }) => id)).toEqual([
		"finding-020",
		"finding-021",
		"finding-022",
		"finding-023",
		"finding-024",
	])
	expect(openPage.findingCount).toBe(25)
})

test("of 40 open findings the read holds Carl's ranks first, then the unranked ones by impact", async () => {
	// 37 unranked high findings, and three low ones that Carl ranked
	storedFindings = Array.from({ length: 40 }, (_, index) =>
		toStoredFinding(`finding-${String(index).padStart(3, "0")}`, {
			impact: index < 3 ? "low" : "high",
			severityRank: index < 3 ? 3 - index : null,
			status: index % 2 ? "reopened" : "open",
		}),
	)

	// one page of all 40, his ranks in his order, then the unranked findings by id
	const [, page] = await readFindings("member-1")
	expect(page.findings).toHaveLength(40)
	expect(page.nextCursor).toBeNull()
	expect(page.findings.slice(0, 4).map(({ id }) => id)).toEqual([
		"finding-002",
		"finding-001",
		"finding-000",
		"finding-003",
	])
	expect(page.findings.at(-1)?.id).toBe("finding-039")
})

test("a status filter holds across the pages, and 50 findings or fewer have no next cursor", async () => {
	// 70 dismissed and 30 open findings
	storedFindings = Array.from({ length: 100 }, (_, index) =>
		toStoredFinding(`finding-${String(index).padStart(3, "0")}`, {
			status: index < 70 ? "dismissed" : "open",
			issueDismissalReason: index < 70 ? "wontFix" : null,
		}),
	)

	// two pages of dismissed findings alone
	const [, firstPage] = await readFindings("member-1", "?statuses=dismissed")
	const [, secondPage] = await readFindings("member-1", `?statuses=dismissed&cursor=${firstPage.nextCursor}`)
	const [, mixedPage] = await readFindings("member-1", `?statuses=dismissed&page=2&cursor=${firstPage.nextCursor}`)
	expect(mixedPage.findings).toEqual(secondPage.findings)
	const dismissedPages = [...firstPage.findings, ...secondPage.findings]
	expect(dismissedPages).toHaveLength(70)
	expect(
		dismissedPages.every(
			({ status, issueDismissalReason }) => status === "dismissed" && issueDismissalReason === "wontFix",
		),
	)
	expect(secondPage.nextCursor).toBeNull()

	// the 30 open findings fit one page
	const [, openPage] = await readFindings("member-1", "?statuses=open,reopened")
	expect(openPage.findings).toHaveLength(30)
	expect(openPage.nextCursor).toBeNull()
})

test("each finding has its shown lines' permalink at the commit that last saw it with its subject, its new mark, and no fix sketch", async () => {
	// a long range first reported by the latest compared Inspection, and a short range reported before it
	storedFindings = [
		toStoredFinding("long", { startLine: 120, endLine: 180, focusLine: 150, firstInspectionId: LATEST_INSPECTION_ID }),
		toStoredFinding("short", { impact: "low" }),
	]
	const [, page] = await readFindings("member-1")

	// lines 143 to 157 of the long range, the whole short range, and only the latest Inspection's finding new
	const [longFinding, shortFinding] = page.findings
	expect(longFinding?.permalink).toBe("https://github.com/acme/shop/blob/def5678/src/orders.ts#L143-L157")
	expect(shortFinding?.permalink).toBe("https://github.com/acme/shop/blob/def5678/src/orders.ts#L40-L48")
	expect(longFinding?.lastSeenCommitSubject).toBe("Load the cart once")
	expect([longFinding?.isNew, shortFinding?.isNew]).toEqual([true, false])
	expect(longFinding).not.toHaveProperty("fixSketch")
})

test("a report card row's subject filter reads the subject's findings the latest Inspection read, old ones by their finding type", async () => {
	// the page select and the count both bind the subject and its finding types
	storedFindings = [toStoredFinding("finding-1")]
	await readFindings("member-1", "?subject=databaseQueries&isInspected=true&page=1")
	const findingsReads = sentQueries.filter(
		({ text }) => /from "inspection_findings"/.test(text) && !text.includes("group by"),
	)
	expect(findingsReads.length).toBeGreaterThan(0)

	// each read matches the subject, or no subject and one of the subject's finding types, and leaves out a finding whose
	// file the latest snapshot left out
	for (const { text, values } of findingsReads) {
		expect(text).toContain('"inspection_findings"."subject" = $')
		expect(text).toContain('"inspection_findings"."subject" is null')
		expect(text).toContain('"inspection_findings"."is_not_inspected" = $')
		expect(values).toEqual(expect.arrayContaining(["databaseQueries", "nPlusOneQuery", "unboundedQuery", false]))
	}

	// a subject the list does not offer, and an inspected value it does not know
	const [subjectStatus] = await readFindings("member-1", "?subject=dropTables")
	const [inspectedStatus] = await readFindings("member-1", "?isInspected=yes")
	expect([subjectStatus, inspectedStatus]).toEqual([400, 400])
})

test("a cursor that does not parse is a 400, and a user who may not view the Topic reads a 404 with no finding", async () => {
	storedFindings = [toStoredFinding("finding-1")]
	const [cursorStatus] = await readFindings("member-1", "?cursor=not-a-cursor")
	expect(cursorStatus).toBe(400)

	// a non-viewer's read and update both read as not found, and nothing is written
	const [readStatus, readBody] = await readFindings("outsider-1")
	const [updateStatus] = await updateFinding("outsider-1", "finding-1", "mark-fixed")
	expect([readStatus, updateStatus]).toEqual([404, 404])
	expect(readBody).not.toHaveProperty("findings")
	expect(toWrites()).toEqual({ updates: [], events: [] })
})

// each action from each status: the response status, the status after, and the event written
const TRANSITIONS: {
	action: "mark-fixed" | "dismiss" | "restore"
	from: InspectionFindingStatus
	fromReason?: InspectionDismissalReason
	reason?: InspectionDismissalReason
	expected: [number, InspectionFindingStatus, string | null]
}[] = [
	{ action: "mark-fixed", from: "open", expected: [200, "fixedUnverified", "markedFixed"] },
	{ action: "mark-fixed", from: "reopened", expected: [200, "fixedUnverified", "markedFixed"] },
	{ action: "mark-fixed", from: "fixedUnverified", expected: [200, "fixedUnverified", null] },
	{ action: "mark-fixed", from: "fixed", expected: [409, "fixed", null] },
	{ action: "mark-fixed", from: "dismissed", fromReason: "wontFix", expected: [409, "dismissed", null] },
	{ action: "dismiss", from: "open", reason: "falsePositive", expected: [200, "dismissed", "dismissed"] },
	{ action: "dismiss", from: "reopened", reason: "wontFix", expected: [200, "dismissed", "dismissed"] },
	{ action: "dismiss", from: "fixedUnverified", reason: "wontFix", expected: [200, "dismissed", "dismissed"] },
	{ action: "dismiss", from: "fixed", reason: "wontFix", expected: [409, "fixed", null] },
	{
		action: "dismiss",
		from: "dismissed",
		fromReason: "wontFix",
		reason: "wontFix",
		expected: [200, "dismissed", null],
	},
	{
		action: "dismiss",
		from: "dismissed",
		fromReason: "falsePositive",
		reason: "wontFix",
		expected: [200, "dismissed", "dismissed"],
	},
	{ action: "restore", from: "dismissed", fromReason: "falsePositive", expected: [200, "open", "restored"] },
	{ action: "restore", from: "fixedUnverified", expected: [200, "open", "restored"] },
	{ action: "restore", from: "open", expected: [409, "open", null] },
	{ action: "restore", from: "reopened", expected: [409, "reopened", null] },
	{ action: "restore", from: "fixed", expected: [409, "fixed", null] },
]

test("mark fixed, dismiss, and restore allow and refuse each status by the delta's table", async () => {
	for (const { action, from, fromReason, reason, expected } of TRANSITIONS) {
		// one finding at the status, and the writes of this action alone
		storedFindings = [toStoredFinding("finding-1", { status: from, issueDismissalReason: fromReason ?? null })]
		sentQueries.length = 0
		clearedTopicIds = []
		const [status, body] = await updateFinding("member-1", "finding-1", action, reason)

		// the response status, the stored status, and one event only for a change
		const [expectedStatus, expectedFindingStatus, expectedEventKind] = expected
		const transitionName = `${action} from ${from}`
		expect([transitionName, status]).toEqual([transitionName, expectedStatus])
		expect(storedFindings[0]?.status).toBe(expectedFindingStatus)
		const { events } = toWrites()
		expect([transitionName, events.length]).toEqual([transitionName, expectedEventKind ? 1 : 0])

		// a change's event names the user, the latest succeeded commit, and a dismissal's reason, and clears the copies
		if (expectedEventKind) {
			expect(events[0]?.values).toEqual(
				expect.arrayContaining(["finding-1", expectedEventKind, "member-1", LATEST_SUCCEEDED_COMMIT_SHA]),
			)
			expect(events[0]?.values.map(toPlainSentValue)).toContain(action === "dismiss" ? reason : null)
			expect(clearedTopicIds).toEqual(["topic-1"])
		} else {
			expect(clearedTopicIds).toEqual([])
		}

		// an accepted action returns the finding, and a refused one names its status
		if (status === 200) {
			expect(body.finding?.status).toBe(expectedFindingStatus)
		} else {
			expect(body.findingStatus).toBe(from)
		}
	}
})

test("a dismissal with no reason or another reason is refused and changes nothing", async () => {
	storedFindings = [toStoredFinding("finding-1")]
	const [noReasonStatus] = await updateFinding("member-1", "finding-1", "dismiss")
	const [otherReasonStatus] = await updateFinding("member-1", "finding-1", "dismiss", "boring" as never)
	expect([noReasonStatus, otherReasonStatus]).toEqual([400, 400])
	expect(storedFindings[0]?.status).toBe("open")
	expect(toWrites()).toEqual({ updates: [], events: [] })
})

test("a user who may view and not update gets 403 with nothing written and nothing cleared", async () => {
	// a member of a Team the Topic is only shared into, and a subscriber on no team
	storedFindings = [toStoredFinding("finding-1")]
	for (const userId of ["shared-1", "subscriber-1"]) {
		const [status] = await updateFinding(userId, "finding-1", "dismiss", "falsePositive")
		expect([userId, status]).toEqual([userId, 403])
	}

	// the finding as it was, with no write and no cleared copy
	expect(storedFindings[0]?.status).toBe("open")
	expect(toWrites()).toEqual({ updates: [], events: [] })
	expect(clearedTopicIds).toEqual([])
})

test("an update takes the Topic's row lock for no key update before it reads the finding", async () => {
	storedFindings = [toStoredFinding("finding-1")]
	await updateFinding("owner-1", "finding-1", "mark-fixed")

	// the lock comes first, then the finding's state, then the write
	const lockIndex = sentQueries.findIndex(
		({ text }) => text.includes('from "topics"') && text.endsWith("for no key update"),
	)
	const findingReadIndex = sentQueries.findIndex(({ text }) => text.startsWith('select "status", "dismissal_reason"'))
	const { updates } = toWrites()
	expect(lockIndex).toBeGreaterThanOrEqual(0)
	expect(findingReadIndex).toBeGreaterThan(lockIndex)
	expect(sentQueries.indexOf(updates[0] as SentQuery)).toBeGreaterThan(findingReadIndex)
})

test("a page holds each finding's title and the reader's own thumbs, and a visitor's page holds none", async () => {
	// a titled finding and an untitled one, which member-1 rated up and shared-1 rated down
	storedFindings = [toStoredFinding("titled"), toStoredFinding("untitled", { impact: "low", title: null })]
	storedRatings = new Map([
		["titled:member-1", { rating: "up", note: null }],
		["titled:shared-1", { rating: "down", note: null }],
	])

	// member-1 reads their own thumbs beside each title
	const [, memberPage] = await readFindings("member-1")
	const toTitleAndRating = ({ title, rating }: InspectionFinding): (string | null | undefined)[] => [title, rating]
	expect(memberPage.findings.map(toTitleAndRating)).toEqual([
		["Each order runs its own query", "up"],
		[null, null],
	])

	// a visitor reads the titles with no thumbs, and the select joins no reader
	const visitorResponse = await inspectionFindingsRoute.request("/topics/topic-1/inspection-findings")
	const visitorPage = (await visitorResponse.json()) as InspectionFindingsResponse
	expect(visitorPage.findings.map(toTitleAndRating)).toEqual([
		["Each order runs its own query", null],
		[null, null],
	])
	expect(visitorResponse.headers.get("cache-control")).toBe("private, no-store")
})

test("a page says whether the reader may read Fix Prompts and update findings, and a visitor's page says neither", async () => {
	storedFindings = [toStoredFinding("finding-1")]
	const toPermissions = ({
		canReadFixPrompts,
		canUpdateInspectionFindings,
	}: InspectionFindingsResponse): Partial<InspectionFindingsResponse> => ({
		canReadFixPrompts,
		canUpdateInspectionFindings,
	})

	// a member of the owning team may read Fix Prompts and update the findings, and a member of a Team the Topic is only
	// shared into may do neither
	const [, memberPage] = await readFindings("member-1")
	const [, sharedPage] = await readFindings("shared-1")
	expect(toPermissions(memberPage)).toEqual({ canReadFixPrompts: true, canUpdateInspectionFindings: true })
	expect(toPermissions(sharedPage)).toEqual({ canReadFixPrompts: false, canUpdateInspectionFindings: false })

	// a visitor's page holds neither field
	const visitorResponse = await inspectionFindingsRoute.request("/topics/topic-1/inspection-findings")
	expect(toPermissions((await visitorResponse.json()) as InspectionFindingsResponse)).toEqual({
		canReadFixPrompts: undefined,
		canUpdateInspectionFindings: undefined,
	})
})

test("one finding reads by its id with the reader's thumbs, and another Topic's finding or a hidden Topic is a 404", async () => {
	// a finding that member-1 rated down
	storedFindings = [toStoredFinding("finding-1")]
	storedRatings = new Map([["finding-1:member-1", { rating: "down", note: null }]])

	// the member's read, as the page read returns the finding
	const [status, body] = await readFinding("member-1", "finding-1")
	expect(status).toBe(200)
	expect(body.finding).toMatchObject({
		id: "finding-1",
		title: "Each order runs its own query",
		rating: "down",
		permalink: "https://github.com/acme/shop/blob/def5678/src/orders.ts#L40-L48",
	})

	// a visitor reads it with no thumbs
	const [visitorStatus, visitorBody] = await readFinding(null, "finding-1")
	expect([visitorStatus, visitorBody.finding?.rating]).toEqual([200, null])

	// a finding the Topic does not hold, and a Topic outsider-1 may not view, are not found
	const [missingStatus] = await readFinding("member-1", "finding-of-another-topic")
	const [outsiderStatus, outsiderBody] = await readFinding("outsider-1", "finding-1")
	expect([missingStatus, outsiderStatus]).toEqual([404, 404])
	expect(outsiderBody).not.toHaveProperty("finding")
})

test("any signed-in viewer sets, replaces, and clears their own thumbs, and nobody else's", async () => {
	// a finding that shared-1 rated up, which a member of a Team the Topic is only shared into may still view
	storedFindings = [toStoredFinding("finding-1")]
	storedRatings = new Map([["finding-1:shared-1", { rating: "up", note: null }]])

	// member-1 rates it up, then replaces that with down, and each response holds their thumbs
	const [upStatus, upBody] = await rateFinding("member-1", "finding-1", "up")
	const [downStatus, downBody] = await rateFinding("member-1", "finding-1", "down")
	expect([upStatus, upBody.finding?.rating, downStatus, downBody.finding?.rating]).toEqual([200, "up", 200, "down"])
	expect(storedRatings.get("finding-1:member-1")?.rating).toBe("down")

	// shared-1, who may not update the finding, clears their thumbs, and member-1's stay
	const [clearStatus, clearBody] = await rateFinding("shared-1", "finding-1", null)
	expect([clearStatus, clearBody.finding?.rating]).toEqual([200, null])
	expect([...storedRatings.keys()]).toEqual(["finding-1:member-1"])

	// thumbs change no finding, write no event, and clear no shared page copy
	expect(storedFindings[0]?.status).toBe("open")
	expect(toWrites()).toEqual({ updates: [], events: [] })
	expect(clearedTopicIds).toEqual([])
})

test("a note saves with the thumbs, a thumb without one keeps it, an empty one clears it, and a clear drops it", async () => {
	storedFindings = [toStoredFinding("finding-1")]

	// member-1 rates it up with a note, then down without one, and the note stays
	const [, notedBody] = await rateFinding("member-1", "finding-1", "up", "The batch read already exists.")
	const [, downBody] = await rateFinding("member-1", "finding-1", "down")
	expect([notedBody.finding?.ratingNote, downBody.finding?.ratingNote]).toEqual([
		"The batch read already exists.",
		"The batch read already exists.",
	])

	// an empty note clears it, and a cleared vote drops the thumbs and the note
	const [, emptyBody] = await rateFinding("member-1", "finding-1", "down", "")
	const [, clearBody] = await rateFinding("member-1", "finding-1", null)
	expect([emptyBody.finding?.ratingNote, clearBody.finding?.rating, clearBody.finding?.ratingNote]).toEqual([
		null,
		null,
		null,
	])

	// a note past the limit is a bad request
	const [longStatus] = await rateFinding("member-1", "finding-1", "up", "x".repeat(FINDING_RATING_NOTE_LIMIT + 1))
	expect(longStatus).toBe(400)
})

test("thumbs from a visitor, on a hidden Topic, on another Topic's finding, or of another value write nothing", async () => {
	storedFindings = [toStoredFinding("finding-1")]

	// a visitor is unauthorized, a hidden Topic and a finding the Topic does not hold are not found
	const [visitorStatus] = await rateFinding(null, "finding-1", "up")
	const [outsiderStatus] = await rateFinding("outsider-1", "finding-1", "up")
	const [missingStatus] = await rateFinding("member-1", "finding-of-another-topic", "up")
	expect([visitorStatus, outsiderStatus, missingStatus]).toEqual([401, 404, 404])

	// a rating that is neither up, down, nor null is a bad request
	const [badStatus] = await rateFinding("member-1", "finding-1", "sideways" as never)
	expect(badStatus).toBe(400)

	// no thumbs were written or cleared
	const ratingWrites = sentQueries.filter(({ text }) =>
		/^(insert into|delete from) "inspection_finding_ratings"/.test(text),
	)
	expect(ratingWrites).toEqual([])
	expect(storedRatings.size).toBe(0)
})

test("issue types combine with status before counting and sorting the page", async () => {
	// Both type clauses must reach the page and the total count.
	storedFindings = [toStoredFinding("finding-1")]
	const [status] = await readFindings(
		"member-1",
		"?page=1&issueTypes=databaseQueries,hotPathIo&statuses=open&sort=recent",
	)
	expect(status).toBe(200)
	const reads = sentQueries.filter(
		({ text }) => text.includes('from "inspection_findings"') && !text.includes("group by"),
	)
	expect(reads.length).toBeGreaterThanOrEqual(2)
	for (const { values } of reads) {
		expect(values).toEqual(expect.arrayContaining(["open", "databaseQueries", "hotPathIo"]))
	}
	const [invalid] = await readFindings("member-1", "?page=1&issueTypes=databaseQueries,unknown")
	expect(invalid).toBe(400)
})
