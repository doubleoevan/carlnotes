// the one-finding read and the thumbs write of an Inspection Finding: each request's method, path, and body, the
// finding each returns, a finding the reader may not see as null, and a failed write shown and returned as null
import { afterAll, afterEach, beforeEach, expect, spyOn, test } from "bun:test"
import type { InspectionFinding } from "@carlnotes/contracts/inspectionFindings"
import { configureApiClient } from "./apiClient"
import { stubFailingFetch, stubFetch } from "./fetchTestFixtures"
import { readInspectionFinding, sendInspectionFindingRating } from "./inspectionClient"

// isolate request and error presentation from the other client tests
const originalFetch = globalThis.fetch
const messages: string[] = []
const errorLog = spyOn(console, "error").mockImplementation(() => undefined)
afterAll(() => errorLog.mockRestore())

// each test's client records the messages it shows, and puts the fetch and the client back after
beforeEach(() => {
	messages.length = 0
	configureApiClient({ apiBaseUrl: "https://test.example", showError: (message) => messages.push(message) })
})
afterEach(() => {
	globalThis.fetch = originalFetch
	configureApiClient({ apiBaseUrl: "", showError: console.error })
})

// the message a failed write shows
const WRITE_FAILED_MESSAGE = "That didn't save. Carl suggests trying again."

// a finding as the api returns it, with its title and the reader's thumbs
const FINDING: InspectionFinding = {
	id: "finding-1",
	findingType: "nPlusOneQuery",
	filePath: "src/orders.ts",
	symbolName: "OrderService.listOrders",
	startLine: 40,
	endLine: 48,
	focusLine: 44,
	mechanism: "One query runs for each order.",
	fix: "Read the customers in one query.",
	impact: "high",
	status: "open",
	issueDismissalReason: null,
	note: null,
	isNotInspected: false,
	isNew: true,
	lastSeenCommitSha: "def5678",
	lastSeenAt: "2026-12-01T00:00:00.000Z",
	permalink: "https://github.com/acme/shop/blob/def5678/src/orders.ts#L40-L48",
	title: "Each order runs its own query",
	rating: "up",
}

// a request as the stub saw it
type SentRequest = { method: string; url: string; body: unknown }

// stub every fetch with one json response, and record each request
function stubJsonFetch(body: unknown, status = 200): SentRequest[] {
	const sentRequests: SentRequest[] = []
	globalThis.fetch = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
		// the request as the client sent it, with its body if it has one
		const request = new Request(input, init)
		const requestBody = request.method === "GET" ? undefined : await request.json()
		sentRequests.push({ method: request.method, url: request.url, body: requestBody })
		return Response.json(body, { status })
	}) as unknown as typeof fetch
	return sentRequests
}

test("one finding reads by both ids, and a finding the reader may not see is null", async () => {
	// the finding, read by the Topic's id and the finding's
	const sentRequests = stubJsonFetch({ finding: FINDING })
	expect(await readInspectionFinding({ topicId: "topic-1", inspectionFindingId: "finding-1" })).toEqual(FINDING)
	expect(sentRequests).toEqual([
		{ method: "GET", url: "https://test.example/api/topics/topic-1/inspection-findings/finding-1", body: undefined },
	])

	// a 404 is no finding, with no message shown
	stubJsonFetch({ error: "not found" }, 404)
	expect(await readInspectionFinding({ topicId: "topic-1", inspectionFindingId: "finding-9" })).toBeNull()
	expect(messages).toEqual([])
})

test("a failed read of one finding other than a 404 throws an error with the api's reason", async () => {
	stubJsonFetch({ error: "database unavailable" }, 503)
	await expect(readInspectionFinding({ topicId: "topic-1", inspectionFindingId: "finding-1" })).rejects.toThrow(
		"database unavailable",
	)
})

test("thumbs post the rating, or null to clear them, and return the finding as it now is", async () => {
	// thumbs up
	const upRequests = stubJsonFetch({ finding: FINDING })
	const ratedFinding = await sendInspectionFindingRating({
		topicId: "topic-1",
		inspectionFindingId: "finding-1",
		rating: "up",
	})
	expect(ratedFinding).toEqual(FINDING)
	expect(upRequests).toEqual([
		{
			method: "POST",
			url: "https://test.example/api/topics/topic-1/inspection-findings/finding-1/rating",
			body: { rating: "up" },
		},
	])

	// a null rating clears them
	const clearRequests = stubJsonFetch({ finding: { ...FINDING, rating: null } })
	const clearedFinding = await sendInspectionFindingRating({
		topicId: "topic-1",
		inspectionFindingId: "finding-1",
		rating: null,
	})
	expect(clearedFinding?.rating).toBeNull()
	expect(clearRequests[0]?.body).toEqual({ rating: null })
	expect(messages).toEqual([])
})

test("a rejected or unreachable thumbs write shows the failed write message and returns null", async () => {
	// a refused write
	stubFetch(new Response("not found", { status: 404 }))
	const refusedFinding = await sendInspectionFindingRating({
		topicId: "topic-1",
		inspectionFindingId: "finding-1",
		rating: "down",
	})
	expect(refusedFinding).toBeNull()

	// a write that never reaches the server
	stubFailingFetch()
	const unsentFinding = await sendInspectionFindingRating({
		topicId: "topic-1",
		inspectionFindingId: "finding-1",
		rating: "down",
	})
	expect(unsentFinding).toBeNull()
	expect(messages).toEqual([WRITE_FAILED_MESSAGE, WRITE_FAILED_MESSAGE])
})
