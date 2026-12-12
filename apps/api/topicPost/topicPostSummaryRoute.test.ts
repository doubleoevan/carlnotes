// Topic Post summary regenerate route tests: its author's regenerate writes the summary, a spent budget says so in the
// empty mug's words, and another reader and an author who lost the Topic read the Topic Post as missing
import { afterAll, afterEach, expect, mock, spyOn, test } from "bun:test"
import { SPENT_BUDGET_LINE } from "@carlnotes/contracts/chat"
import { restoreConnectionPool } from "@carlnotes/db/connectionPoolStub"
import * as topicPostSummaries from "@carlnotes/pipeline/topicPosts/topicPostSummaries"
import { toolCallerRateLimitStore, toRateLimitKey } from "../rateLimit"
import { toSignedInApp } from "../testSession"
import { topicPostSummaryRoute } from "./topicPostSummaryRoute"
import { stubTopicPostRoutes, toPublishedRow } from "./topicPostsRouteTestFixtures"

// put the connection pool and the spies back after each test
afterEach(() => {
	restoreConnectionPool()
	mock.restore()
})

// give each caller's rate limit window back once the file's regenerates are done
afterAll(async () => {
	for (const userId of ["member-1", "member-2", "member-3"]) {
		await toolCallerRateLimitStore.resetKey(toRateLimitKey({ userId, clientAddress: null }))
	}
})

// a regenerate of the Topic Post's summary as one user
const toRegenerate = (userId: string): Promise<Response> =>
	Promise.resolve(
		toSignedInApp(topicPostSummaryRoute, userId).request("/topic-posts/post-1/summary/regenerate", { method: "POST" }),
	)

test("the author's regenerate writes the summary again", async () => {
	stubTopicPostRoutes(toPublishedRow(10))
	const writeSpy = spyOn(topicPostSummaries, "writeStoredTopicPostSummary").mockResolvedValue()
	const response = await toRegenerate("member-1")
	expect(response.status).toBe(200)
	expect(await response.json()).toEqual({ ok: true })
	expect(writeSpy).toHaveBeenCalledWith("post-1")
})

test("a spent budget responds 429 with the empty mug's line", async () => {
	// the proxy rejects the summary's call because the author's budget is spent
	stubTopicPostRoutes(toPublishedRow(10))
	const budgetBody = '{"error":{"message":"Budget has been exceeded!","type":"budget_exceeded","code":"429"}}'
	const budgetError = Object.assign(new Error("budget"), { statusCode: 429, responseBody: budgetBody })
	spyOn(topicPostSummaries, "writeStoredTopicPostSummary").mockRejectedValue(budgetError)

	// the response names the spent budget
	const response = await toRegenerate("member-1")
	expect(response.status).toBe(429)
	expect(await response.json()).toEqual({ error: SPENT_BUDGET_LINE })
})

test("another reader, and an author who may no longer publish on the Topic, read the Topic Post as missing", async () => {
	// another member of the Topic's team
	stubTopicPostRoutes(toPublishedRow(10))
	const writeSpy = spyOn(topicPostSummaries, "writeStoredTopicPostSummary").mockResolvedValue()
	expect((await toRegenerate("member-2")).status).toBe(404)

	// the Topic Post's author, who has left the Topic's team
	mock.restore()
	const publishedRow = toPublishedRow(10)
	stubTopicPostRoutes({ ...publishedRow, topicPost: { ...publishedRow.topicPost, authorUserId: "member-3" } })
	const leftWriteSpy = spyOn(topicPostSummaries, "writeStoredTopicPostSummary").mockResolvedValue()
	expect((await toRegenerate("member-3")).status).toBe(404)
	expect(writeSpy).not.toHaveBeenCalled()
	expect(leftWriteSpy).not.toHaveBeenCalled()
})
