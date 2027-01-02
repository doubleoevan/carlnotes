import { db } from "@carlnotes/db"
import { readRedisJson, saveRedisJson, saveRedisJsonIfAbsent } from "@carlnotes/db/redis"
import { waitForResendSlot } from "@carlnotes/db/resendRateLimit"
import { topicEmailSends } from "@carlnotes/db/schema/topicEmailSends"
import { type EmailMessage, sendIdempotentEmailCall } from "@carlnotes/emails/email"
import { inspectionAttempt, retryOperation } from "@carlnotes/server/inspectionRetry"
import { decryptPrivateText, encryptPrivateText } from "@carlnotes/server/privateText"
import { loadTopicScanEmailSubscribers } from "../notify"
import { toInspectionEmailProps, toInspectionMessage, toRestrictedInspectionEmailProps } from "./inspectionEmailContent"
import {
	INSPECTION_EMAIL_RETRY_MS,
	type InspectionEmailPlan,
	type InspectionEmailRecipient,
	inspectionRecipientBatches,
	planInspectionRecipients,
} from "./inspectionEmailPages"
import {
	type EmailInspection,
	loadEmailInspection,
	loadEmailInspectionFindings,
	loadEmailInspectionFindingTitles,
	loadInspectionEmailRecipientUserIds,
} from "./inspectionEmailRead"

type InspectionEmailDelivery = ReturnType<typeof toInspectionEmailProps | typeof toRestrictedInspectionEmailProps> & {
	inspectionId: string
	topicId: string
} & InspectionEmailPlan

/**
 * Sends an Inspection's email to every recipient it has not reached, and returns how many it reached now. An
 * Inspection that did not succeed, or whose delivery is waiting for recording, sends none.
 */
export async function sendInspectionEmail(inspectionId: string): Promise<number> {
	// send only a released report, with its episode when available.
	const emailInspection = await loadEmailInspection(inspectionId)
	if (!emailInspection) {
		return 0
	}

	// Freeze the report and subscriber pages before the first provider call.
	const { topic } = emailInspection
	const savedDelivery = await loadInspectionEmailDelivery({ inspectionId, emailInspection })
	if (!savedDelivery) {
		return 0
	}
	// Keep any disclosure downgrade for the remaining batches.
	let inspectionEmailDelivery = savedDelivery
	let sentCount = 0
	for await (const { batchStart, batch } of inspectionRecipientBatches(inspectionEmailDelivery)) {
		const sentUserIds = await loadInspectionEmailRecipientUserIds(
			inspectionId,
			batch.map(({ userId }) => userId),
		)
		if (batch.every(({ userId }) => sentUserIds.has(userId))) {
			continue
		}

		// Recheck the shared copy after a wait without replacing the saved page.
		const recheckDelivery = async (): Promise<InspectionEmailDelivery> => {
			inspectionEmailDelivery = await recheckInspectionDelivery(inspectionEmailDelivery, emailInspection)
			return inspectionEmailDelivery
		}
		// Keep the original batch number when someone leaves. Only record readers whom the provider accepted.
		const acceptedRecipients = await deliverInspectionBatch({
			inspectionId,
			recheckDelivery,
			batch,
			batchStart,
			sentUserIds,
		})
		if (!acceptedRecipients.length) {
			continue
		}
		// A recovered receipt can include readers already recorded by a previous attempt.
		const sentRows = acceptedRecipients
			.filter(({ userId }) => !sentUserIds.has(userId))
			.map(({ userId }) => ({
				topicId: topic.id,
				emailKind: "inspection",
				recipientUserId: userId,
				inspectionId,
			}))
		if (!sentRows.length) {
			continue
		}
		// Keep the existing conflict guard for overlapping retries.
		await db
			.insert(topicEmailSends)
			.values(sentRows)
			.onConflictDoNothing({ target: [topicEmailSends.inspectionId, topicEmailSends.recipientUserId] })

		// the batch's recipients count as reached now
		sentCount += sentRows.length
	}
	return sentCount
}

// refresh the disclosure level without changing the original batch or selected titles
async function recheckInspectionDelivery(
	inspectionEmailDelivery: InspectionEmailDelivery,
	emailInspection: EmailInspection,
): Promise<InspectionEmailDelivery> {
	const { inspectionId } = inspectionEmailDelivery
	// recheck before each batch, including legacy detailed copies and visibility changes during a send
	if ("inspectionFindings" in inspectionEmailDelivery.sharedProps) {
		const currentInspectionForEmail = await loadEmailInspection(inspectionId)
		if (!currentInspectionForEmail || currentInspectionForEmail.topic.id !== inspectionEmailDelivery.topicId) {
			throw new Error("Inspection email unavailable")
		}
		if (!emailInspection.isPublicRepository || !currentInspectionForEmail.isPublicRepository) {
			// never widen a restricted copy on a later retry
			inspectionEmailDelivery = {
				...inspectionEmailDelivery,
				...toRestrictedInspectionEmailProps(
					currentInspectionForEmail,
					inspectionEmailDelivery.sharedProps.inspectionFindings,
				),
			}
			await saveRedisJson({
				key: `inspection-email:delivery:${inspectionId}`,
				value: encryptPrivateText(JSON.stringify(inspectionEmailDelivery)),
				ttlMs: INSPECTION_EMAIL_RETRY_MS,
			})
		}
	}

	return inspectionEmailDelivery
}

// Restore the accepted subset after a receipt failure, or check access again immediately before posting.
async function deliverInspectionBatch({
	inspectionId,
	recheckDelivery,
	batch,
	batchStart,
	sentUserIds,
}: {
	inspectionId: string
	recheckDelivery: () => Promise<InspectionEmailDelivery>
	batch: InspectionEmailRecipient[]
	batchStart: number
	sentUserIds: Set<string>
}): Promise<InspectionEmailRecipient[]> {
	// A receipt contains offsets in this exact encrypted batch, never addresses.
	const deliveryId = `${inspectionId}/${batchStart}`
	const batchHash = new Bun.CryptoHasher("sha256").update(JSON.stringify(batch)).digest("hex")
	const acceptedOffsetsKey = `inspection-email:accepted:${deliveryId}:${batchHash}`
	const acceptedOffsets = await readRedisJson<number[]>(acceptedOffsetsKey)
	if (acceptedOffsets) {
		return batch.filter((_, index) => acceptedOffsets.includes(index))
	}

	// Tie a lost acknowledgement to the exact subset that was eligible before the first post.
	const attemptedOffsetsKey = `inspection-email:attempted:${deliveryId}:${batchHash}`
	// recheck visibility and subscriptions after every provider delay
	const send = async (): Promise<number[]> => {
		await waitForResendSlot()
		const { topicId, subject, sharedProps } = await recheckDelivery()
		const currentSubscribers = await loadTopicScanEmailSubscribers(
			topicId,
			batch.map(({ userId }) => userId),
		)
		const currentAddresses = new Map(currentSubscribers.map(({ userId, email }) => [userId, email]))
		const previousEmailAttempt = await readRedisJson<InspectionEmailAttempt>(attemptedOffsetsKey)
		const currentOffsets = batch.flatMap(({ userId, email }, index) =>
			currentAddresses.get(userId) === email &&
			!sentUserIds.has(userId) &&
			(!previousEmailAttempt || previousEmailAttempt.offsets.includes(index))
				? [index]
				: [],
		)
		if (!currentOffsets.length) {
			return []
		}

		// render only the messages still allowed to leave the service
		const currentMessages = await Promise.all(
			batch
				.filter((_, index) => currentOffsets.includes(index))
				.map((recipient) => toInspectionMessage({ recipient, topicId, subject, sharedProps })),
		)
		return postInspectionBatch({
			deliveryId,
			attemptedOffsetsKey,
			previousEmailAttempt,
			offsets: currentOffsets,
			messages: currentMessages,
		})
	}
	// save the accepted subset outside the provider retry loop
	const currentOffsets = await retryOperation({ boundary: "delivery", operation: "email", run: send })
	if (currentOffsets.length) {
		await saveRedisJson({ key: acceptedOffsetsKey, value: currentOffsets, ttlMs: INSPECTION_EMAIL_RETRY_MS })
	}
	return batch.filter((_, index) => currentOffsets.includes(index))
}

type InspectionEmailAttempt = { offsets: number[]; messageHash: string }

async function postInspectionBatch({
	deliveryId,
	attemptedOffsetsKey,
	previousEmailAttempt,
	offsets,
	messages,
}: {
	deliveryId: string
	attemptedOffsetsKey: string
	previousEmailAttempt: InspectionEmailAttempt | null | undefined
	offsets: number[]
	messages: EmailMessage[]
}): Promise<number[]> {
	// Bind a possible lost acknowledgement to the first eligible subset without storing personal data.
	const messageHash = new Bun.CryptoHasher("sha256").update(JSON.stringify(messages)).digest("hex")
	if (!previousEmailAttempt) {
		await saveRedisJsonIfAbsent({
			key: attemptedOffsetsKey,
			value: { offsets, messageHash },
			ttlMs: INSPECTION_EMAIL_RETRY_MS,
		})
		const recordedEmailAttempt = await readRedisJson<InspectionEmailAttempt>(attemptedOffsetsKey)
		if (recordedEmailAttempt?.messageHash !== messageHash) {
			throw new Error("Inspection delivery identity unavailable")
		}
	}
	// Reuse the endpoint and key if eligibility narrowed after a lost acknowledgement.
	const deliveryResult = await sendIdempotentEmailCall({
		deliveryId,
		messages,
		hasStableKey: true,
		hasDeliverySlot: true,
		wasBatch: (previousEmailAttempt?.offsets.length ?? 0) > 1,
	})
	if (
		previousEmailAttempt &&
		previousEmailAttempt.messageHash !== messageHash &&
		deliveryResult.outcome === "rejected" &&
		deliveryResult.failure.httpStatus === 409 &&
		deliveryResult.failure.resendError === "invalid_idempotent_request"
	) {
		// A busy key has a different error. Only reconcile a known change to a previously used key.
		return previousEmailAttempt.offsets
	}
	if (deliveryResult.outcome === "retryable" && inspectionAttempt.getStore()) {
		throw Object.assign(new Error("Inspection delivery interrupted"), {
			status: deliveryResult.failure.httpStatus === 409 ? 429 : (deliveryResult.failure.httpStatus ?? 503),
			retryAfter: (deliveryResult.retryAfterSeconds ?? 0) * 1000,
		})
	}
	if (deliveryResult.outcome !== "accepted") {
		throw new Error(`the inspection email batch was not accepted: ${deliveryResult.outcome}`)
	}
	return offsets
}

// The first attempt owns the encrypted copy. Concurrent attempts must read that same copy before sending.
async function loadInspectionEmailDelivery({
	inspectionId,
	emailInspection,
}: {
	inspectionId: string
	emailInspection: EmailInspection
}): Promise<InspectionEmailDelivery | null> {
	const deliveryKey = `inspection-email:delivery:${inspectionId}`
	let encryptedDelivery = await readRedisJson<string>(deliveryKey)
	if (!encryptedDelivery) {
		// the first attempt builds the copy from the Inspection Findings as they are now
		const topicId = emailInspection.topic.id
		const plan = await planInspectionRecipients(inspectionId, topicId)
		if (!plan) {
			return null
		}
		// Share the same report content across all recipient pages.
		const inspectionEmailContent = emailInspection.isPublicRepository
			? toInspectionEmailProps({ ...emailInspection, inspectionFindings: await loadEmailInspectionFindings(topicId) })
			: toRestrictedInspectionEmailProps(emailInspection, await loadEmailInspectionFindingTitles(topicId))
		const inspectionEmailDelivery = {
			inspectionId,
			topicId,
			...inspectionEmailContent,
			...plan,
		}

		// save it unless a concurrent attempt saved one first, then read whichever copy won
		await saveRedisJsonIfAbsent({
			key: deliveryKey,
			value: encryptPrivateText(JSON.stringify(inspectionEmailDelivery)),
			ttlMs: INSPECTION_EMAIL_RETRY_MS,
		})
		encryptedDelivery = await readRedisJson<string>(deliveryKey)
	}

	// Refuse a missing or mismatched copy rather than changing the contents of an in-flight batch.
	const inspectionDeliveryJson = encryptedDelivery && decryptPrivateText(encryptedDelivery)
	const inspectionEmailDelivery: InspectionEmailDelivery | null = inspectionDeliveryJson
		? JSON.parse(inspectionDeliveryJson)
		: null
	// validate the saved email delivery
	if (
		!inspectionEmailDelivery ||
		inspectionEmailDelivery.inspectionId !== inspectionId ||
		inspectionEmailDelivery.topicId !== emailInspection.topic.id
	) {
		// reject a mismatched delivery
		throw new Error("inspection email delivery unavailable")
	}
	return inspectionEmailDelivery
}
