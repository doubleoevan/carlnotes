// the inspection email's send: a retry sends to no recipient twice, the batches hold up to 100, an Inspection whose
// podcast episode did not publish sends none, and the subscribers read are the active ones with the Topic's email on
import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test"
import { restoreConnectionPool, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import { restoreRedisClient, stubRedisClient } from "@carlnotes/db/redisClientStub"
import * as redisRateLimits from "@carlnotes/db/redisRateLimits"
import { inspectionAttempt } from "@carlnotes/server/inspectionRetry"
import { saveEnvSettings } from "@carlnotes/server/savedEnvSettings"
import { PRIVATE_FEED_PATTERN, SERVER_PLACEHOLDER_PATTERN, stubFeedFindingRows } from "./privateFeedTestFixtures"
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
	"BETTER_AUTH_SECRET",
	"ENCRYPTION_KEYS",
])

// configure Resend, give every call its rate limit slot without Redis, and sign no unsubscribe token
beforeEach(() => {
	stubRedisClient()
	Bun.env.ENCRYPTION_KEYS = `1:${Buffer.alloc(32, 9).toString("base64")}`
	Bun.env.RESEND_API_KEY = "test-key"
	Bun.env.RESEND_FROM_EMAIL = "carl@example.com"
	Bun.env.BETTER_AUTH_SECRET = "inspection-email-fixture"
	// exercise the live delivery path with a stubbed provider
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

		// a select returns the first matching rows. the select inside the filter of merged findings names no rows of its own
		selects.push(sql)
		const outerSql = sql.replace(/\(select "inspections"\."report_card".*? limit 1\)/s, "")
		const rows = queryRows.find((queryRow) => queryRow.sqlPattern.test(outerSql))?.rows ?? []
		// Respect the same keyset boundary and cap as the subscriber query.
		if (sql.includes('from "subscriptions"') && sql.includes('order by "subscriptions"."subscriber_user_id"')) {
			const afterUserId = String(values.at(-2))
			return rows
				.filter(([userId]) => String(userId) > afterUserId)
				.sort(([left], [right]) => String(left).localeCompare(String(right)))
				.slice(0, Number(values.at(-1)))
		}
		// Leave other queries in their fixture order.
		return rows
	})
	return { recordedWrites, selects }
}

// stub Resend to accept every call, recording the addresses each call was posted
function stubResend(
	idempotencyKeys: string[] = [],
	requestBodies: string[] = [],
	shouldSimulateLostAcknowledgement = false,
): string[][] {
	const postedAddressLists: string[][] = []
	globalThis.fetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
		// a single email posts one body and a batch posts a list of them
		idempotencyKeys.push(new Headers(init?.headers).get("Idempotency-Key") ?? "")
		requestBodies.push(String(init?.body))
		if (shouldSimulateLostAcknowledgement) {
			return new Response("{}", { status: 409 })
		}
		// the batch and single-message APIs have different body shapes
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
	const idempotencyKeys: string[] = []
	const postedAddressLists = stubResend(idempotencyKeys)
	expect(await sendInspectionEmail("inspection-1")).toBe(205)
	expect(postedAddressLists.map((addresses) => addresses.length)).toEqual([100, 100, 5])
	expect(new Set(idempotencyKeys).size).toBe(3)

	// Simulate retrying with no receipt rows after Resend accepted the previous requests.
	await sendInspectionEmail("inspection-1")
	expect(idempotencyKeys).toHaveLength(3)
})

test("a reader who leaves before delivery does not prevent the remaining reader from getting the email", async () => {
	const { recordedWrites } = stubDatabase([
		{ sqlPattern: /from "inspections"/, rows: [SUCCEEDED_ROW] },
		{ sqlPattern: /from "subscriptions".*"subscriber_user_id" in /s, rows: toSubscriberRows(1) },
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

for (const [pinnedRepositoryVisibility, currentRepositoryVisibility] of [
	["public", "public"],
	["public", "private"],
	["private", "public"],
	["internal", "internal"],
	["public", null],
	[null, "public"],
]) {
	test(`only two explicit public values send repository details (${pinnedRepositoryVisibility}, ${currentRepositoryVisibility})`, async () => {
		// Topic visibility and payer are independent of repository visibility
		const { selects } = stubDatabase([
			{
				sqlPattern: /from "inspections"/,
				rows: [[...SUCCEEDED_ROW, pinnedRepositoryVisibility, currentRepositoryVisibility]],
			},
			{ sqlPattern: /from "subscriptions"/, rows: toSubscriberRows(1) },
		])
		const requestBodies: string[] = []
		stubResend([], requestBodies)
		expect(await sendInspectionEmail("inspection-1")).toBe(1)
		const shouldIncludeFindingDetails =
			pinnedRepositoryVisibility === "public" && currentRepositoryVisibility === "public"
		expect(requestBodies[0]?.includes("github.com/acme/shop")).toBe(shouldIncludeFindingDetails)
		expect(selects.some((sql) => sql.includes('from "inspection_findings"') && sql.includes('"mechanism"'))).toBe(
			shouldIncludeFindingDetails,
		)
	})
}

test("a lost acknowledgement keeps the key and downgrades a detailed copy when the repository becomes private", async () => {
	// the previous attempt has cached a detailed copy, with no provider receipt
	const row = [...SUCCEEDED_ROW, "public", "public"]
	stubDatabase([
		{ sqlPattern: /from "inspections"/, rows: [row] },
		{ sqlPattern: /from "subscriptions"/, rows: toSubscriberRows(1) },
	])
	const idempotencyKeys: string[] = []
	const requestBodies: string[] = []
	stubResend(idempotencyKeys, requestBodies, true)
	await expect(sendInspectionEmail("inspection-1")).rejects.toThrow()
	expect(requestBodies[0]).toContain("github.com/acme/shop")

	// a retry uses the original recipient and key but never sends the old subject or GitHub links
	row[18] = "private"
	stubResend(idempotencyKeys, requestBodies)
	expect(await sendInspectionEmail("inspection-1")).toBe(1)
	expect(idempotencyKeys.at(-1)).toBe(idempotencyKeys[0])
	expect(requestBodies.at(-1)).not.toContain("shop")
	expect(requestBodies.at(-1)).toContain("Health Code inspection")
	expect(requestBodies.at(-1)).toContain("Two")
})

// send the report email of a finding about a private package feed, and return the posted body
async function sendFeedFindingEmail(currentVisibility: "public" | "private"): Promise<string> {
	let hasPlanned = false
	stubFeedFindingRows((queryText) => {
		if (queryText.includes('from "inspections"')) {
			return [[...SUCCEEDED_ROW, "public", currentVisibility]]
		}
		// Return the sole subscriber for planning and the pre-send recheck.
		if (queryText.includes('order by "subscriptions"."subscriber_user_id"')) {
			if (hasPlanned) {
				return []
			}
			hasPlanned = true
		}
		return queryText.includes('from "subscriptions"') ? toSubscriberRows(1) : []
	})

	// one email to the one subscriber
	const requestBodies: string[] = []
	stubResend([], requestBodies)
	expect(await sendInspectionEmail("inspection-1")).toBe(1)
	return requestBodies.join("\n")
}

test("a full email shows a private feed's real address, and a restricted email calls it a private package server", async () => {
	// a repository that was private when Carl found the issue and is public now. an email writes each address with
	// brackets, so that no mail app links it
	const fullEmail = await sendFeedFindingEmail("public")
	expect(fullEmail).toContain("nuget[.]acme[.]example/v3/index[.]json")
	expect(fullEmail).not.toMatch(SERVER_PLACEHOLDER_PATTERN)

	// a repository that is still private, whose email shows titles alone
	restoreRedisClient()
	stubRedisClient()
	const restrictedEmail = await sendFeedFindingEmail("private")
	expect(restrictedEmail).toContain("Pin your private package server")
	expect(restrictedEmail).not.toMatch(SERVER_PLACEHOLDER_PATTERN)
	expect(restrictedEmail).not.toMatch(PRIVATE_FEED_PATTERN)
})

test("a report waits for release and sends once without a comparison even when an episode arrives later", async () => {
	// Hold every field a recording and comparison would normally provide.
	const inspectionRow: unknown[] = [...SUCCEEDED_ROW, "public", "public", "waiting"]
	inspectionRow.fill(null, 8, 16)
	stubDatabase([
		{ sqlPattern: /from "inspections"/, rows: [inspectionRow] },
		{ sqlPattern: /from "subscriptions"/, rows: toSubscriberRows(1) },
	])
	const bodies: string[] = []
	const posted = stubResend([], bodies)
	expect(await sendInspectionEmail("inspection-1")).toBe(0)

	// release the partial copy and retry with late media.
	inspectionRow[19] = "report"
	expect(await sendInspectionEmail("inspection-1")).toBe(1)
	expect(bodies[0]).toContain("partial report")
	expect(bodies[0]).not.toContain("Health Code podcast")
	// attach the late recording without changing the delivery decision.
	inspectionRow.splice(9, 7, ...SUCCEEDED_ROW.slice(9, 16))
	inspectionRow[19] = "sent"
	expect(await sendInspectionEmail("inspection-1")).toBe(0)
	expect(posted).toEqual([["user1@example.com"]])
})

test("a rate-limited send rechecks the repository and subscribers before its next request", async () => {
	// start with two readers of a public repository
	const inspectionRow = [...SUCCEEDED_ROW, "public", "public"]
	const subscribers = toSubscriberRows(2)
	const { recordedWrites } = stubDatabase([
		{ sqlPattern: /from "inspections"/, rows: [inspectionRow] },
		{ sqlPattern: /from "subscriptions"/, rows: subscribers },
	])
	const deliveryKeys: string[] = []
	const requestBodies: string[] = []

	// remove access and restrict the repository during the provider delay
	globalThis.fetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
		deliveryKeys.push(new Headers(init?.headers).get("Idempotency-Key") ?? "")
		requestBodies.push(String(init?.body))
		// revoke access between two delivery attempts
		if (requestBodies.length === 1) {
			subscribers.pop()
			inspectionRow[18] = "private"
			return new Response("{}", { status: 429, headers: { "Retry-After": "0" } })
		}
		return new Response("{}", { status: 200 })
	}) as typeof fetch
	// send only a restricted copy to the remaining subscriber with the original delivery key
	const recipientCount = await inspectionAttempt.run({ deadline: Infinity, rates: {}, metrics: {} }, () =>
		sendInspectionEmail("inspection-1"),
	)
	expect(recipientCount).toBe(1)
	expect(requestBodies[0]).toContain("github.com/acme/shop")
	expect(requestBodies[1]).not.toContain("shop")
	expect(requestBodies[1]).not.toContain("user2@example.com")
	expect(deliveryKeys[1]).toBe(deliveryKeys[0])
	expect(recordedWrites.at(-1)?.values).not.toContain("user-2")
})

for (const count of [2, 101]) {
	test(`lost provider acceptance with ${count} readers survives a changed list without a second delivery`, async () => {
		const subscribers = toSubscriberRows(count)
		const { recordedWrites } = stubDatabase([
			{ sqlPattern: /from "inspections"/, rows: [SUCCEEDED_ROW] },
			{ sqlPattern: /from "subscriptions"/, rows: subscribers },
		])
		const accepted = new Map<string, string>()
		const recipients: string[] = []
		// Store the original request but lose its acknowledgement.
		globalThis.fetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
			const key = `${String(_url)}/${new Headers(init?.headers).get("Idempotency-Key")}`
			const body = String(init?.body)
			const prior = accepted.get(key)
			if (prior && prior !== body) {
				return Response.json({ name: "invalid_idempotent_request" }, { status: 409 })
			}
			// simulate acceptance followed by a lost response
			if (!prior) {
				accepted.set(key, body)
				for (const message of [JSON.parse(body)].flat()) {
					recipients.push(message.to)
				}
				// drop the acknowledgement for the first delivery only
				if (accepted.size === 1) {
					throw new Error("lost response")
				}
			}
			return Response.json({})
		}) as typeof fetch
		await expect(sendInspectionEmail("inspection-1")).rejects.toThrow()
		// Drop one address before the retry and still reach the last batch.
		subscribers.shift()
		subscribers.push(["user-999", "joined@example.com", null])
		await sendInspectionEmail("inspection-1")
		expect(recipients.length).toBe(count)
		expect(new Set(recipients).size).toBe(count)
		expect(recordedWrites.flatMap((write) => write.values)).toContain("user-2")
	})
}

test("a reader removed while waiting for a send slot never receives the report", async () => {
	// Revoke access after loading the batch and before its bulk mail slot opens.
	const subscribers = toSubscriberRows(2)
	stubDatabase([
		{ sqlPattern: /from "inspections"/, rows: [SUCCEEDED_ROW] },
		{ sqlPattern: /from "subscriptions"/, rows: subscribers },
	])
	spyOn(redisRateLimits, "takeRateLimitSlot").mockImplementationOnce(async () => {
		subscribers.pop()
		return 0
	})
	// check the posted addresses after the wait
	const recipients = stubResend()
	expect(await sendInspectionEmail("inspection-1")).toBe(1)
	expect(recipients).toEqual([["user1@example.com"]])
})
