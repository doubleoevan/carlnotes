// one batch of notifications emails: the day's rows that keep a second sweep from sending them, the Resend call with its
// retries, and the rows given back for the emails that did not go out
import { MINUTE_MS } from "@carlnotes/contracts/time"
import { db } from "@carlnotes/db"
import { notificationsEmailSends } from "@carlnotes/db/schema/notificationsEmailSends"
import {
	type EmailMessage,
	type ResendCallResult,
	sendIdempotentEmailCall,
	toEmailRetryDelayMs,
} from "@carlnotes/emails/email"
import { reportError } from "@carlnotes/server/monitoring"
import { and, eq, inArray } from "drizzle-orm"

// how many attempts one call gets in a sweep, and the longest wait between two of them
const EMAIL_CALL_ATTEMPTS = 3
const MAX_RETRY_DELAY_MS = MINUTE_MS

// the statuses with which Resend rejects a call for what a message says
const REJECTED_MESSAGE_STATUSES = [400, 422]

/**
 * A recipient's rendered email.
 */
export type RecipientEmail = { userId: string; emailMessage: EmailMessage }

// one Resend batch of emails, the UTC day they count for, and the time they cover up to
type SendEmailBatchOptions = { emailBatch: RecipientEmail[]; sentDay: string; now: Date }

/**
 * Sends one batch and returns how many emails went out. The day's rows are written before the send, so a second sweep
 * sends nothing, and the rows of the emails that Resend did not accept are deleted for the next sweep.
 */
export async function sendEmailBatch({ emailBatch, sentDay, now }: SendEmailBatchOptions): Promise<number> {
	// take the day for these recipients, and leave out each one whose day another sweep took first
	const takenSendRows = await db
		.insert(notificationsEmailSends)
		.values(emailBatch.map(({ userId }) => ({ userId, sentDay, activityEndAt: now })))
		.onConflictDoNothing()
		.returning({ userId: notificationsEmailSends.userId })

	// the emails of the recipients whose day this sweep took
	const takenUserIds = new Set(takenSendRows.map((takenSendRow) => takenSendRow.userId))
	const takenEmails = emailBatch.filter(({ userId }) => takenUserIds.has(userId))
	return takenEmails.length > 0 ? sendTakenEmails(takenEmails, sentDay) : 0
}

// send the emails whose day is taken in one call, and return how many went out
async function sendTakenEmails(recipientEmails: RecipientEmail[], sentDay: string): Promise<number> {
	const resendCallResult = await sendEmailCallWithRetries(recipientEmails, sentDay)
	if (resendCallResult.outcome === "accepted") {
		return recipientEmails.length
	}

	// Resend rejects a whole batch for one bad message, so send each message alone
	const { httpStatus, resendError } = resendCallResult.failure
	if (recipientEmails.length > 1 && REJECTED_MESSAGE_STATUSES.includes(httpStatus ?? 0)) {
		let sentCount = 0
		for (const recipientEmail of recipientEmails) {
			sentCount += await sendTakenEmails([recipientEmail], sentDay)
		}
		return sentCount
	}

	// report what Resend said, then delete the day's rows so the next sweep sends the same items
	reportError(new Error("resend did not accept notifications emails"), "email", {
		emailKind: "notifications",
		status: String(httpStatus ?? "no response"),
		resendError,
	})
	const userIds = recipientEmails.map(({ userId }) => userId)
	await db
		.delete(notificationsEmailSends)
		.where(and(inArray(notificationsEmailSends.userId, userIds), eq(notificationsEmailSends.sentDay, sentDay)))
	return 0
}

// send one call, and repeat it under the same key while Resend may still accept it. Resend sends a repeated key's
// emails once
async function sendEmailCallWithRetries(recipientEmails: RecipientEmail[], sentDay: string): Promise<ResendCallResult> {
	const emailMessages = recipientEmails.map(({ emailMessage }) => emailMessage)
	for (let attempt = 1; ; attempt++) {
		const resendCallResult = await sendIdempotentEmailCall({ deliveryId: sentDay, messages: emailMessages })
		const retryDelayMs = toEmailRetryDelayMs(resendCallResult, attempt)

		// the call ends once no other attempt can help, or the wait is too long for a sweep
		if (retryDelayMs === null || retryDelayMs > MAX_RETRY_DELAY_MS || attempt === EMAIL_CALL_ATTEMPTS) {
			return resendCallResult
		}
		await Bun.sleep(retryDelayMs)
	}
}
