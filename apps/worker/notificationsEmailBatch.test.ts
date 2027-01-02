// notifications email batch tests: a lost response sends the same emails again under the same key, and one message that
// Resend rejects never holds back the rest of its batch
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { restoreConnectionPool, type SentQuery, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import * as email from "@carlnotes/emails/email"
import * as monitoring from "@carlnotes/server/monitoring"
import { type RecipientEmail, sendEmailBatch } from "./notificationsEmailBatch"

// put each spied function and the connection pool's own query back after each test
afterEach(() => {
	mock.restore()
	restoreConnectionPool()
})

// the sweep's time and the day it counts for
const NOW = new Date("2026-11-06T16:00:00Z")
const SENT_DAY = "2026-11-06"

// an email to each of the given users
function toRecipientEmails(userIds: string[]): RecipientEmail[] {
	return userIds.map((userId) => ({
		userId,
		emailMessage: {
			emailKind: "notifications",
			to: `${userId}@example.com`,
			subject: "Your day",
			emailContent: "<p>hi</p>",
			plainTextContent: "hi",
		},
	}))
}

// stub the day's rows, each free to take, and the waits between attempts
function stubSentDay(userIds: string[]): SentQuery[] {
	spyOn(Bun, "sleep").mockResolvedValue(undefined)
	spyOn(monitoring, "reportError").mockImplementation(() => {})
	return stubConnectionPool(({ text }) =>
		text.startsWith('insert into "notifications_email_sends"') ? userIds.map((userId) => [userId]) : [],
	)
}

test("a call whose response was lost is sent again with the same emails and key", async () => {
	// the first response is lost, and the second attempt is accepted
	const sentQueries = stubSentDay(["cupper", "roastfan"])
	const sendCall = spyOn(email, "sendIdempotentEmailCall")
		.mockResolvedValueOnce({
			outcome: "retryable",
			retryAfterSeconds: null,
			failure: { httpStatus: null, resendError: "network" },
		})
		.mockResolvedValueOnce({ outcome: "accepted" })
	const emailBatch = toRecipientEmails(["cupper", "roastfan"])
	expect(await sendEmailBatch({ emailBatch, sentDay: SENT_DAY, now: NOW })).toBe(2)

	// both attempts were the same call, and no day was given back
	expect(sendCall).toHaveBeenCalledTimes(2)
	expect(sendCall.mock.calls[1]).toEqual(sendCall.mock.calls[0] as Parameters<typeof email.sendIdempotentEmailCall>)
	expect(sentQueries.some(({ text }) => text.startsWith("delete"))).toBe(false)
})

test("one message that Resend rejects gives back its own day alone", async () => {
	// Resend rejects any call that holds the bad address's message
	const sentQueries = stubSentDay(["cupper", "bad", "roastfan"])
	spyOn(email, "sendIdempotentEmailCall").mockImplementation(async ({ messages }) =>
		messages.some(({ to }) => to === "bad@example.com")
			? { outcome: "rejected", failure: { httpStatus: 422, resendError: "validation_error" } }
			: { outcome: "accepted" },
	)
	const emailBatch = toRecipientEmails(["cupper", "bad", "roastfan"])
	expect(await sendEmailBatch({ emailBatch, sentDay: SENT_DAY, now: NOW })).toBe(2)

	// only the rejected recipient's row was deleted
	const deleteQueries = sentQueries.filter(({ text }) => text.startsWith("delete"))
	expect(deleteQueries.map(({ values }) => values)).toEqual([["bad", SENT_DAY]])
})

test("an interrupted fallback releases only the known failures in one delete", async () => {
	// Reject the batch and two individuals before the interruption.
	const userIds = ["first", "accepted", "third", "interrupted", "later"]
	const sentQueries = stubSentDay(userIds)
	const rejected = { outcome: "rejected", failure: { httpStatus: 400, resendError: "validation_error" } } as const
	// Interrupt the fourth individual call.
	spyOn(email, "sendIdempotentEmailCall")
		.mockResolvedValueOnce(rejected)
		.mockResolvedValueOnce(rejected)
		.mockResolvedValueOnce({ outcome: "accepted" })
		.mockResolvedValueOnce(rejected)
		.mockRejectedValueOnce(new Error("interrupted"))

	// Keep the day for the accepted, uncertain and unattempted messages.
	const emailBatch = toRecipientEmails(userIds)
	await expect(sendEmailBatch({ emailBatch, sentDay: SENT_DAY, now: NOW })).rejects.toThrow("interrupted")
	expect(sentQueries.filter(({ text }) => text.startsWith("delete")).map(({ values }) => values)).toEqual([
		["first", "third", SENT_DAY],
	])
	expect(monitoring.reportError).toHaveBeenCalledTimes(2)
})

test("a successful fallback keeps every day without deleting rows", async () => {
	// Accept both messages on their own.
	const userIds = ["first", "second"]
	const sentQueries = stubSentDay(userIds)
	spyOn(email, "sendIdempotentEmailCall")
		.mockResolvedValueOnce({ outcome: "rejected", failure: { httpStatus: 422, resendError: "validation_error" } })
		.mockResolvedValue({ outcome: "accepted" })

	// Count both sends and skip the empty delete.
	const emailBatch = toRecipientEmails(userIds)
	expect(await sendEmailBatch({ emailBatch, sentDay: SENT_DAY, now: NOW })).toBe(2)
	expect(sentQueries.some(({ text }) => text.startsWith("delete"))).toBe(false)
})
