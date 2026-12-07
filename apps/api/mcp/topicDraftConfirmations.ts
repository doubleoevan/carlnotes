// bind a Topic Draft preview to the account, client, exact fields, and a short expiry
import type { TopicDraft } from "@carlnotes/contracts/topicPayloads"
import { toAuthSecretSignature } from "@carlnotes/server/hmac"
import type { TopicDraftConfirmationRecord } from "../topic/topicDraftConfirmationRecords"
import { isSignedConfirmation, toSignedConfirmation } from "./signedConfirmations"

type DraftSubject = { userId: string; clientId: string | null; topicDraft: TopicDraft }

// separate draft signatures from edit and authentication signatures
const TOPIC_DRAFT_PURPOSE = "mcp topic draft creation"

/**
 * Signs the exact draft the user must confirm before the existing creation path runs.
 */
export function toTopicDraftConfirmation(subject: DraftSubject, now = Date.now()): string {
	return toSignedConfirmation({ purpose: TOPIC_DRAFT_PURPOSE, subject, now })
}

/**
 * Rejects missing, altered, cross-account, cross-client, and expired draft confirmations.
 */
export function isTopicDraftConfirmed(
	subject: DraftSubject,
	confirmation: string | undefined,
	now = Date.now(),
): confirmation is string {
	return isSignedConfirmation({ purpose: TOPIC_DRAFT_PURPOSE, subject, confirmation, now })
}

/**
 * Identifies one verified confirmation without placing its signature or draft contents in the database.
 */
export function toTopicDraftConfirmationRecord(confirmation: string): TopicDraftConfirmationRecord {
	const digest = toAuthSecretSignature({
		value: confirmation,
		purpose: "mcp topic draft confirmation",
		encoding: "base64url",
	})
	return { id: `mcp-topic-draft:${digest}`, expiresAt: new Date(Number(confirmation.split(".")[0])) }
}
