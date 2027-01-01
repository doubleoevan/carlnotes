// the Inspection Findings route tests' fixtures: the fake tables of findings and ratings that answer the stubbed
// connection pool's queries, the Topic each user but other-user-1 may view, a stored finding, the read's order, and a
// user's update of a finding with the writes it sent
import { mock, spyOn } from "bun:test"
import {
	type InspectionDismissalReason,
	type InspectionFinding,
	type InspectionFindingImpact,
	type InspectionFindingStatus,
	inspectionFindingImpacts,
} from "@carlnotes/contracts/inspectionFindings"
import {
	FREE_USER_ACCESS_ROW,
	restoreConnectionPool,
	type SentQuery,
	stubConnectionPool,
	toPlainSentValue,
	toStoredJson,
	toStoredText,
} from "@carlnotes/db/connectionPoolStub"
import type { topics } from "@carlnotes/db/schema/topics"
import * as visitorPageCaches from "@carlnotes/db/visitorPageCaches"
import { toSignedInApp } from "../testSession"
import * as accessibleFindings from "../topic/accessibleFindings"
import { inspectionFindingsRoute } from "./inspectionFindingsRoute"

// a stored finding as the fake table holds it
type StoredFinding = {
	skillEntries?: import("@carlnotes/contracts/inspectionSkills").InspectionSkillEntry[]
	securityProof?: import("@carlnotes/contracts/securityProof").SecurityProof
	id: string
	status: InspectionFindingStatus
	impact: InspectionFindingImpact
	issueDismissalReason: InspectionDismissalReason | null
	lastSeenEpoch: string
	firstInspectionId: string
	relatedSubjects?: string[]
	// its reported range and focus line
	startLine: number
	endLine: number
	focusLine: number
	// its title, null until a model writes it, and Carl's rank of it, null if he did not rank it
	title: string | null
	severityRank: number | null
	// its mechanism and its fix, and the real name of each private package server in its texts, null for none
	mechanism: string
	fix: string
	serverNames: Record<string, string> | null
}

// a reader's stored thumbs and the note beside them
type StoredRating = { rating: string; note: string | null }

// the Topic of the owning team: owner-1 leads it and member-1 is a member. shared-1 belongs to a Team the Topic is only
// shared into, and other-user-1 may not view it
const TOPIC = { id: "topic-1", ownerId: "owner-1", visibility: "private", teamId: "team-1" }
export const LATEST_INSPECTION_ID = "inspection-2"
export const LATEST_SUCCEEDED_COMMIT_SHA = "abc1234"
export const INSPECTION_FINDING_COUNTS = { newCount: 1, fixedCount: 3, stillOpenCount: 2, reopenedCount: 0 }

// the fake tables, the queries sent, and the Topic's cleared page copies, which each test starts empty. a rating's key
// is its finding's id and its user's id, and a rating saved without a note keeps none
type FakeTables = {
	storedFindings: StoredFinding[]
	storedRatings: Map<string, StoredRating>
	sentQueries: SentQuery[]
	clearedTopicIds: string[]
}
export const fakeTables: FakeTables = {
	storedFindings: [],
	storedRatings: new Map(),
	sentQueries: [],
	clearedTopicIds: [],
}

/**
 * Returns a stored finding, open and of high impact unless the test says otherwise.
 */
export function toStoredFinding(id: string, fields: Partial<StoredFinding> = {}): StoredFinding {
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
		mechanism: "One query runs for each order.",
		fix: "Read the customers in one query.",
		serverNames: null,
		...fields,
	}
}

// a stored finding as the read's select returns it for a reader, null for a visitor, in its column order
function toFindingRow(finding: StoredFinding, readerId: string | null): unknown[] {
	const { id, status, impact, issueDismissalReason, lastSeenEpoch, firstInspectionId, title, severityRank } = finding
	const lastSeenAt = new Date(Number(lastSeenEpoch) * 1000).toISOString()
	const { startLine, endLine, focusLine, serverNames } = finding
	const storedRating = readerId ? fakeTables.storedRatings.get(`${id}:${readerId}`) : undefined
	const { rating = null, note = null } = storedRating ?? {}
	return [
		...[id, "nPlusOneQuery", "databaseQueries", toStoredText("src/orders.ts"), toStoredText("OrderService.listOrders")],
		...[startLine, endLine, focusLine],
		...[toStoredText(finding.mechanism), toStoredText(finding.fix)],
		toStoredJson(finding.skillEntries ?? null),
		toStoredJson(finding.securityProof ?? null),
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
		false,
		finding.relatedSubjects
			? toStoredText(
					JSON.stringify({ sites: [{ path: "private.md", line: 2 }], relatedSubjects: finding.relatedSubjects }),
				)
			: null,
		toStoredJson(serverNames),
	]
}

// the reader a finding select joins the thumbs of, bound first, or null for a visitor's select, which joins none
function toReaderId({ text, values }: SentQuery): string | null {
	return text.includes('"inspection_finding_ratings"."user_id" = $1') ? String(values[0]) : null
}

// the statuses Carl ranks, each status's place in the read with open and reopened together, and an unranked finding's
// rank key, after every rank
const RANKED_STATUSES: InspectionFindingStatus[] = ["reopened", "open"]
const INSPECTION_FINDING_STATUS_KEYS: Record<InspectionFindingStatus, number> = {
	reopened: 0,
	open: 0,
	fixedUnverified: 1,
	fixed: 2,
	dismissed: 3,
}
const UNRANKED_INSPECTION_FINDING_KEY = 2_147_483_647

// the read's order: status, then Carl's ranks of the open and reopened findings, then impact, then last seen with the
// newest first, then id
function toOrderKey(finding: StoredFinding): [number, number, number, number, string] {
	const inspectionFindingRankKey = RANKED_STATUSES.includes(finding.status)
		? (finding.severityRank ?? UNRANKED_INSPECTION_FINDING_KEY)
		: UNRANKED_INSPECTION_FINDING_KEY
	const impactRank = inspectionFindingImpacts.indexOf(finding.impact)
	return [
		INSPECTION_FINDING_STATUS_KEYS[finding.status],
		inspectionFindingRankKey,
		impactRank,
		-Number(finding.lastSeenEpoch),
		finding.id,
	]
}

/**
 * Returns the findings the read holds in its order.
 */
export function toReadFindings(findings: StoredFinding[]): StoredFinding[] {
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

// how many values a list binds for its Topic: the Topic, then the Topic and the two statuses of a published report
const TOPIC_VALUE_COUNT = 4

// the page select as Postgres runs it: the reader if signed in, the Topic, then the statuses if filtered, then the
// cursor's five values if after a cursor, then the limit, then the offset if past the first page, each bound in that
// order
function selectFindingsPage(sentQuery: SentQuery): unknown[][] {
	const { text, values: boundValues } = sentQuery
	const readerId = toReaderId(sentQuery)
	const offset = text.includes(" offset $") ? Number(boundValues.at(-1)) : 0
	const findingQueryValues = offset ? boundValues.slice(0, -1) : boundValues
	const limit = Number(findingQueryValues.at(-1))
	const isAfterCursor = text.includes("-extract(epoch")
	const findingStatuses = findingQueryValues.slice(
		TOPIC_VALUE_COUNT + (readerId ? 1 : 0),
		isAfterCursor ? -6 : -1,
	) as InspectionFindingStatus[]

	// the cursor's order key, if after a cursor
	const [cursorStatusKey, cursorRankKey, cursorImpact, cursorEpoch, cursorId] = findingQueryValues.slice(
		-6,
		-1,
	) as string[]
	const cursorKey: ReturnType<typeof toOrderKey> = [
		Number(cursorStatusKey),
		Number(cursorRankKey),
		inspectionFindingImpacts.indexOf(cursorImpact as InspectionFindingImpact),
		-Number(cursorEpoch),
		cursorId ?? "",
	]

	// the findings the read holds that match, after the cursor, past the offset, up to the limit
	return toReadFindings(fakeTables.storedFindings)
		.filter((finding) => findingStatuses.length === 0 || findingStatuses.includes(finding.status))
		.filter((finding) => !isAfterCursor || compareOrderKeys(toOrderKey(finding), cursorKey) > 0)
		.slice(offset, offset + limit)
		.map((finding) => toFindingRow(finding, readerId))
}

// the count of the Topic's findings of the statuses bound after it
function countFindings({ values }: SentQuery): unknown[][] {
	const statuses = values.slice(TOPIC_VALUE_COUNT) as InspectionFindingStatus[]
	return [
		[fakeTables.storedFindings.filter((finding) => statuses.length === 0 || statuses.includes(finding.status)).length],
	]
}

// the rows of the queries that read no finding: each user's access row, the Topic's row lock and repository, the latest
// compared Inspection's counts, and the latest succeeded Inspection's commit
const FIXED_ANSWERS: [RegExp, unknown[][]][] = [
	[/from "users"/, [FREE_USER_ACCESS_ROW]],
	[/from "topics"/, [["topic-1"]]],
	[/from "topic_repositories"/, [["acme", "shop"]]],
	[/^select "id", "finding_counts" from "inspections"/, [[LATEST_INSPECTION_ID, INSPECTION_FINDING_COUNTS]]],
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
		fakeTables.storedRatings.delete(ratingKey)
		return
	}

	// the upsert's note, or the saved one if it sets none
	const note = text.includes('"note" = ')
		? (toPlainSentValue(values[3]) as string | null)
		: fakeTables.storedRatings.get(ratingKey)?.note
	fakeTables.storedRatings.set(ratingKey, { rating: String(values[2]), note: note ?? null })
}

// an update's read of a finding's state and its write, a rating's check of its finding and its write, a read of one
// finding, or a page
function answerFindingQuery(sentQuery: SentQuery): unknown[][] {
	const { text, values } = sentQuery
	if (text.startsWith('select "status", "dismissal_reason", "last_seen_commit_sha"')) {
		const finding = fakeTables.storedFindings.find((storedFinding) => storedFinding.id === values[0])
		return finding ? [[finding.status, finding.issueDismissalReason, "def5678"]] : []
	}

	// a rating's check names the finding, then its Topic, which every stored finding belongs to
	if (text.startsWith('select "id" from "inspection_findings"')) {
		return fakeTables.storedFindings.some((storedFinding) => storedFinding.id === values[0]) ? [[values[0]]] : []
	}

	// a rating's upsert or clear
	if (/^(insert into|delete from) "inspection_finding_ratings"/.test(text)) {
		keepStoredRating(sentQuery)
		return []
	}

	// the update sets the status and the dismissal reason, and names the finding last
	if (text.startsWith('update "inspection_findings"')) {
		const finding = fakeTables.storedFindings.find((storedFinding) => storedFinding.id === values.at(-1))
		Object.assign(finding ?? {}, { status: values[0], issueDismissalReason: values[1] })
		return []
	}

	return answerFindingListQuery(sentQuery)
}

// a list's query: the filter menu's counts, a page's count, the findings of a list of ids, or a page
function answerFindingListQuery(sentQuery: SentQuery): unknown[][] {
	const { text, values } = sentQuery
	// The menu uses the entire list even when only one page is visible.
	if (text.includes('from "inspection_findings"') && text.includes("group by")) {
		return fakeTables.storedFindings.map(({ status }) => [status, "nPlusOneQuery", null, 1])
	}

	// the count of a page's findings
	if (text.startsWith('select count(*) from "inspection_findings"')) {
		return countFindings(sentQuery)
	}

	// the findings of a list of ids, bound after the reader and the Topic and before the limit, or a page
	if (text.includes('from "inspection_findings"') && text.includes('"inspection_findings"."id" in (')) {
		const readerId = toReaderId(sentQuery)
		const findingIds = values.slice(readerId ? 2 : 1, -1)
		const readFindings = toReadFindings(fakeTables.storedFindings).filter((storedFinding) =>
			findingIds.includes(storedFinding.id),
		)
		return readFindings.map((storedFinding) => toFindingRow(storedFinding, readerId))
	}
	return text.includes('from "inspection_findings"') ? selectFindingsPage(sentQuery) : []
}

/**
 * Starts each fake table empty and stubs the connection pool, a Topic that each user but other-user-1 may view, and the
 * Topic's cleared page copies.
 */
export function stubInspectionFindingsRoute(): void {
	// empty tables and the queries the fake table answers
	fakeTables.storedFindings = []
	fakeTables.storedRatings = new Map()
	fakeTables.clearedTopicIds = []
	fakeTables.sentQueries = stubConnectionPool(answerQuery)

	// a Topic that each user but other-user-1 may view, and the cleared page copies recorded
	spyOn(accessibleFindings, "loadViewableTopic").mockImplementation(async (userId) =>
		userId === "other-user-1" ? null : (TOPIC as typeof topics.$inferSelect),
	)
	spyOn(visitorPageCaches, "clearVisitorPagesOfTopic").mockImplementation(async (topicId) => {
		fakeTables.clearedTopicIds.push(topicId)
	})
}

/**
 * Puts the connection pool and the spies back.
 */
export function restoreInspectionFindingsRoute(): void {
	restoreConnectionPool()
	mock.restore()
}

/**
 * Sends an update of a finding as a user, and returns the status and the body.
 */
export async function updateInspectionFinding(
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

/**
 * Returns the writes a test sent: the finding updates and the event inserts.
 */
export function toInspectionFindingWrites(): { updates: SentQuery[]; events: SentQuery[] } {
	return {
		updates: fakeTables.sentQueries.filter(({ text }) => text.startsWith('update "inspection_findings"')),
		events: fakeTables.sentQueries.filter(({ text }) => text.startsWith('insert into "inspection_finding_events"')),
	}
}
