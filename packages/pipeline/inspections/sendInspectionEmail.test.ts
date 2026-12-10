// the inspection email's send: a retry sends to no recipient twice, the batches hold up to 100, an Inspection whose
// podcast episode did not publish sends none, and the subscribers read are the active ones with the Topic's email on
import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test"
import { restoreConnectionPool, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import { restoreRedisClient, stubRedisClient } from "@carlnotes/db/redisClientStub"
import * as redisRateLimits from "@carlnotes/db/redisRateLimits"
import { saveEnvSettings } from "@carlnotes/server/savedEnvSettings"
import { sendInspectionEmail } from "./sendInspectionEmail"

// the rows each query gets, picked by a pattern in its SQL, and each insert or update the stub saw
type QueryRows = { sqlPattern: RegExp; rows: unknown[][] }
type RecordedWrite = { sql: string; values: unknown[] }

// the Inspection's row in the select's column order: its Topic, its repository, its status, commit, commit subject,
// and counts, and its podcast episode's id, status, title, description, numbers, and image hash
const COUNTS = { newCount: 2, fixedCount: 1, stillOpenCount: 0, reopenedCount: 0 }
const SUCCEEDED_ROW = [
	"topic-1",
	"Shop",
	null,
	"acme",
	"shop",
	"succeeded",
	"a".repeat(40),
	null,
	COUNTS,
	"podcast-episode-1",
	"published",
	"Two",
	null,
	1,
	3,
	null,
	"performance",
]

// the real fetch and env, to put back after each test
const realFetch = globalThis.fetch
const restoreEnvSettings = saveEnvSettings([
	"RESEND_API_KEY",
	"RESEND_FROM_EMAIL",
	"BETTER_AUTH_URL",
	"ENCRYPTION_KEYS",
])

// configure Resend, give every call its rate limit slot without Redis, and sign no unsubscribe token
beforeEach(() => {
	stubRedisClient()
	Bun.env.ENCRYPTION_KEYS = `1:${Buffer.alloc(32, 9).toString("base64")}`
	Bun.env.RESEND_API_KEY = "test-key"
	Bun.env.RESEND_FROM_EMAIL = "carl@example.com"
	delete Bun.env.BETTER_AUTH_URL
	spyOn(redisRateLimits, "takeRateLimitSlot").mockResolvedValue(0)
})

// put the query, fetch, spies, and env back after each test
afterEach(() => {
	restoreRedisClient()
	restoreConnectionPool()
	globalThis.fetch = realFetch
	mock.restore()
	restoreEnvSettings()
})

// stub the connection pool to return the rows whose pattern each query's SQL matches, recording every insert and update
function stubDatabase(queryRows: QueryRows[]): { recordedWrites: RecordedWrite[]; selects: string[] } {
	const recordedWrites: RecordedWrite[] = []
	const selects: string[] = []
	stubConnectionPool(({ text: sql, values }) => {
		// an insert or an update is recorded and returns nothing
		if (sql.startsWith("insert") || sql.startsWith("update")) {
			recordedWrites.push({ sql, values })
			return []
		}

		// a select returns the first matching rows
		selects.push(sql)
		return queryRows.find((queryRow) => queryRow.sqlPattern.test(sql))?.rows ?? []
	})
	return { recordedWrites, selects }
}

// stub Resend to accept every call, recording the addresses each call was posted
function stubResend(keys: string[] = []): string[][] {
	const postedAddressLists: string[][] = []
	globalThis.fetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
		// a single email posts one body and a batch posts a list of them
		keys.push(new Headers(init?.headers).get("Idempotency-Key") ?? "")
		const postedBody = JSON.parse(String(init?.body)) as { to: string } | { to: string }[]
		const postedBodies = Array.isArray(postedBody) ? postedBody : [postedBody]
		postedAddressLists.push(postedBodies.map(({ to }) => to))
		return new Response("{}", { status: 200 })
	}) as typeof fetch
	return postedAddressLists
}

// subscriber rows for user-1 through user-N, each at a sendable address and with no Dashboard link month
function toSubscriberRows(count: number): unknown[][] {
	return Array.from({ length: count }, (_, index) => [`user-${index + 1}`, `user${index + 1}@example.com`, null])
}

test("a retry sends to no recipient that an earlier attempt reached, and records each send with the Inspection", async () => {
	// user-1 was reached by an earlier attempt
	const { recordedWrites } = stubDatabase([
		{ sqlPattern: /from "inspections"/, rows: [SUCCEEDED_ROW] },
		{ sqlPattern: /from "subscriptions"/, rows: toSubscriberRows(2) },
		{ sqlPattern: /from "topic_email_sends"/, rows: [["user-1"]] },
	])
	const postedAddressLists = stubResend()

	// one call to user-2 alone, recorded with the Inspection and deduped on the Inspection and the recipient
	const sentCount = await sendInspectionEmail("inspection-1")
	expect(sentCount).toBe(1)
	expect(postedAddressLists).toEqual([["user2@example.com"]])
	expect(recordedWrites).toHaveLength(1)
	expect(recordedWrites[0]?.values).toEqual(expect.arrayContaining(["topic-1", "inspection", "user-2", "inspection-1"]))
	expect(recordedWrites[0]?.sql).toContain(`on conflict ("inspection_id","recipient_user_id") do nothing`)
})

test("205 subscribers are sent in batches of 100, 100, and 5", async () => {
	stubDatabase([
		{ sqlPattern: /from "inspections"/, rows: [SUCCEEDED_ROW] },
		{ sqlPattern: /from "subscriptions"/, rows: toSubscriberRows(205) },
	])
	const keys: string[] = []
	const postedAddressLists = stubResend(keys)
	expect(await sendInspectionEmail("inspection-1")).toBe(205)
	expect(postedAddressLists.map((addresses) => addresses.length)).toEqual([100, 100, 5])
	expect(new Set(keys).size).toBe(3)

	// Simulate retrying with no receipt rows after Resend accepted the previous requests.
	await sendInspectionEmail("inspection-1")
	expect(keys).toHaveLength(3)
})

test("a reader who leaves before delivery does not prevent the remaining reader from getting the email", async () => {
	const { recordedWrites } = stubDatabase([
		{ sqlPattern: /from "inspections"/, rows: [SUCCEEDED_ROW] },
		{ sqlPattern: /from "subscriptions".*"subscriber_user_id" in /, rows: toSubscriberRows(1) },
		{ sqlPattern: /from "subscriptions"/, rows: toSubscriberRows(2) },
	])
	const addresses = stubResend()
	expect(await sendInspectionEmail("inspection-1")).toBe(1)
	expect(addresses).toEqual([["user1@example.com"]])
	expect(recordedWrites[0]?.values).not.toContain("user-2")
})

test("a changed subscriber list cannot shift a reader into a second delivery after a receipt write fails", async () => {
	const subscribers = toSubscriberRows(2)
	const { recordedWrites } = stubDatabase([
		{ sqlPattern: /from "inspections"/, rows: [SUCCEEDED_ROW] },
		{ sqlPattern: /from "subscriptions"/, rows: subscribers },
	])
	const addresses = stubResend()
	await sendInspectionEmail("inspection-1")

	// The second reader leaves after provider acceptance but before the database has a receipt.
	subscribers.pop()
	await sendInspectionEmail("inspection-1")
	expect(addresses).toEqual([["user1@example.com", "user2@example.com"]])
	expect(recordedWrites).toHaveLength(2)
})

test("an Inspection that failed or whose podcast episode did not publish sends nothing", async () => {
	// a failed Inspection, and a succeeded one whose podcast episode is still recording
	const failedRow = SUCCEEDED_ROW.with(5, "failed")
	const recordingRow = SUCCEEDED_ROW.with(10, "recording")
	for (const inspectionRow of [failedRow, recordingRow]) {
		const { recordedWrites } = stubDatabase([
			{ sqlPattern: /from "inspections"/, rows: [inspectionRow] },
			{ sqlPattern: /from "subscriptions"/, rows: toSubscriberRows(2) },
		])
		const postedAddressLists = stubResend()

		// no call and no record
		expect(await sendInspectionEmail("inspection-1")).toBe(0)
		expect(postedAddressLists).toEqual([])
		expect(recordedWrites).toEqual([])
	}
})

test("the subscribers read are the Topic's active ones with its email on, the owner among them by their own", async () => {
	const { selects } = stubDatabase([{ sqlPattern: /from "inspections"/, rows: [SUCCEEDED_ROW] }])
	stubResend()
	await sendInspectionEmail("inspection-1")

	// one subscriber read, with no read of the owner apart from their Subscription and no match on its frequency
	const subscriberSelects = selects.filter((sql) => sql.includes(`from "subscriptions"`))
	expect(subscriberSelects).toHaveLength(1)
	expect(subscriberSelects[0]).toContain(`"subscriptions"."is_active" = $`)
	expect(subscriberSelects[0]).toContain(`"subscriptions"."is_email_enabled" = $`)
	expect(subscriberSelects[0]).not.toContain("frequency")
})
