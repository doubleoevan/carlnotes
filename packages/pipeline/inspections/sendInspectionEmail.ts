// an Inspection's email, sent once its podcast episode publishes, for every trigger, with no wait for the topic video:
// to each active subscriber with the Topic's email on who can still read it, the owner among them through their own
// Subscription, in batches of up to 100. each accepted batch is recorded with the Inspection, so a retry never sends to
// a recipient twice
import { db } from "@carlnotes/db"
import { readRedisJson, saveRedisJson, saveRedisJsonIfAbsent } from "@carlnotes/db/redis"
import { inspectionFindings, inspectionRepositories, inspections } from "@carlnotes/db/schema/inspections"
import { podcastEpisodes } from "@carlnotes/db/schema/podcast"
import { topicEmailSends } from "@carlnotes/db/schema/topicEmailSends"
import { topics } from "@carlnotes/db/schema/topics"
import {
	isSendableAddress,
	RESEND_BATCH_LIMIT,
	reportDroppedAddresses,
	sendIdempotentEmailCall,
} from "@carlnotes/emails/email"
import { decryptPrivateText, encryptPrivateText } from "@carlnotes/server/privateText"
import { and, asc, desc, eq, inArray } from "drizzle-orm"
import { loadTopicScanEmailSubscribers } from "../notify"
import {
	type EmailInspectionFindingRow,
	type ToInspectionEmailPropsOptions,
	toInspectionEmailProps,
	toInspectionMessage,
} from "./inspectionEmailContent"

// Retain the original delivery for the provider's idempotency window.
const INSPECTION_EMAIL_RETRY_MS = 24 * 60 * 60 * 1000

type InspectionEmailDelivery = ReturnType<typeof toInspectionEmailProps> & {
	inspectionId: string
	topicId: string
	recipients: { userId: string; email: string }[]
}

// the Inspection, its Topic, its repository, and its published podcast episode, as the email reads them
type EmailInspection = Omit<ToInspectionEmailPropsOptions, "inspectionFindings">

/**
 * Sends an Inspection's email to every recipient it has not reached, and returns how many it reached now. An
 * Inspection that did not succeed, or whose podcast episode did not publish, sends none.
 */
export async function sendInspectionEmail(inspectionId: string): Promise<number> {
	// only a succeeded Inspection with a published podcast episode sends its email
	const emailInspection = await loadEmailInspection(inspectionId)
	if (!emailInspection) {
		return 0
	}

	// the Topic's email subscribers the Inspection has not reached, with each address Resend would reject left out
	const { topic } = emailInspection
	const [subscribers, sentUserIds] = await Promise.all([
		loadTopicScanEmailSubscribers(topic.id),
		loadInspectionEmailRecipientUserIds(inspectionId),
	])
	const unsentRecipients = subscribers.filter((subscriber) => !sentUserIds.has(subscriber.userId))
	const recipients = unsentRecipients
		.filter((recipient) => isSendableAddress(recipient.email))
		.sort((left, right) => left.userId.localeCompare(right.userId))
	if (recipients.length < unsentRecipients.length) {
		reportDroppedAddresses("inspection", unsentRecipients.length - recipients.length)
	}

	if (!recipients.length) {
		return 0
	}

	// Freeze the report and batch boundaries across retries, even if an earlier receipt failed to save.
	const delivery = await loadInspectionEmailDelivery({ inspectionId, emailInspection, recipients })
	let sentCount = 0
	for (let batchStart = 0; batchStart < delivery.recipients.length; batchStart += RESEND_BATCH_LIMIT) {
		const batch = delivery.recipients.slice(batchStart, batchStart + RESEND_BATCH_LIMIT)
		if (batch.every(({ userId }) => sentUserIds.has(userId))) {
			continue
		}

		// Keep the original batch number when someone leaves. Only record readers whom the provider accepted.
		const acceptedRecipients = await deliverInspectionBatch({ delivery, batch, batchStart, sentUserIds })
		if (!acceptedRecipients.length) {
			continue
		}
		const sentRows = acceptedRecipients.map(({ userId }) => ({
			topicId: topic.id,
			emailKind: "inspection",
			recipientUserId: userId,
			inspectionId,
		}))
		await db
			.insert(topicEmailSends)
			.values(sentRows)
			.onConflictDoNothing({ target: [topicEmailSends.inspectionId, topicEmailSends.recipientUserId] })

		// the batch's recipients count as reached now
		sentCount += acceptedRecipients.length
	}
	return sentCount
}

// Restore the accepted subset after a receipt failure, or check access again immediately before posting.
async function deliverInspectionBatch({
	delivery,
	batch,
	batchStart,
	sentUserIds,
}: {
	delivery: InspectionEmailDelivery
	batch: InspectionEmailDelivery["recipients"]
	batchStart: number
	sentUserIds: Set<string>
}): Promise<InspectionEmailDelivery["recipients"]> {
	// A receipt contains offsets in this exact encrypted batch, never addresses.
	const { inspectionId, topicId, subject, sharedProps } = delivery
	const deliveryId = `${inspectionId}/${batchStart}`
	const batchHash = new Bun.CryptoHasher("sha256").update(JSON.stringify(batch)).digest("hex")
	const acceptedOffsetsKey = `inspection-email:accepted:${deliveryId}:${batchHash}`
	const acceptedOffsets = await readRedisJson<number[]>(acceptedOffsetsKey)
	if (acceptedOffsets) {
		return batch.filter((_, index) => acceptedOffsets.includes(index))
	}

	// Recheck email, subscription and visibility without dropping the rest of the batch.
	const renderedMessages = await Promise.all(
		batch.map((recipient) => toInspectionMessage({ recipient, topicId, subject, sharedProps })),
	)
	const currentSubscribers = await loadTopicScanEmailSubscribers(
		topicId,
		batch.map(({ userId }) => userId),
	)
	const currentAddresses = new Map(currentSubscribers.map(({ userId, email }) => [userId, email]))
	const currentOffsets = batch.flatMap(({ userId, email }, index) =>
		currentAddresses.get(userId) === email && !sentUserIds.has(userId) ? [index] : [],
	)
	if (!currentOffsets.length) {
		return []
	}

	// Keep the same provider key if an earlier attempt lost its response.
	const currentMessages = renderedMessages.filter((_, index) => currentOffsets.includes(index))
	const sendResult = await sendIdempotentEmailCall({ deliveryId, messages: currentMessages, hasStableKey: true })
	if (sendResult.outcome !== "accepted") {
		throw new Error(`the inspection email batch was not accepted: ${sendResult.outcome}`)
	}
	await saveRedisJson({ key: acceptedOffsetsKey, value: currentOffsets, ttlMs: INSPECTION_EMAIL_RETRY_MS })
	return batch.filter((_, index) => currentOffsets.includes(index))
}

// The first attempt owns the encrypted copy. Concurrent attempts must read that same copy before sending.
async function loadInspectionEmailDelivery({
	inspectionId,
	emailInspection,
	recipients,
}: {
	inspectionId: string
	emailInspection: EmailInspection
	recipients: InspectionEmailDelivery["recipients"]
}): Promise<InspectionEmailDelivery> {
	const deliveryKey = `inspection-email:delivery:${inspectionId}`
	let encryptedDelivery = await readRedisJson<string>(deliveryKey)
	if (!encryptedDelivery) {
		// the first attempt builds the copy from the Inspection Findings as they are now
		const topicId = emailInspection.topic.id
		const inspectionFindings = await loadEmailInspectionFindings(topicId)
		const props = toInspectionEmailProps({ ...emailInspection, inspectionFindings })
		const delivery = {
			inspectionId,
			topicId,
			...props,
			recipients: recipients.map(({ userId, email }) => ({ userId, email })),
		}

		// save it unless a concurrent attempt saved one first, then read whichever copy won
		await saveRedisJsonIfAbsent({
			key: deliveryKey,
			value: encryptPrivateText(JSON.stringify(delivery)),
			ttlMs: INSPECTION_EMAIL_RETRY_MS,
		})
		encryptedDelivery = await readRedisJson<string>(deliveryKey)
	}

	// Refuse a missing or mismatched copy rather than changing the contents of an in-flight batch.
	const deliveryJson = encryptedDelivery && decryptPrivateText(encryptedDelivery)
	const delivery: InspectionEmailDelivery | null = deliveryJson ? JSON.parse(deliveryJson) : null
	if (!delivery || delivery.inspectionId !== inspectionId || delivery.topicId !== emailInspection.topic.id) {
		throw new Error("inspection email delivery unavailable")
	}
	return delivery
}

// the succeeded Inspection with its Topic, repository, counts, and published podcast episode, or null
async function loadEmailInspection(inspectionId: string): Promise<EmailInspection | null> {
	// the inspectionRow with everything the email names
	const [inspectionRow] = await db
		.select({
			topic: { id: topics.id, name: topics.name, imageHash: topics.imageHash },
			githubOwner: inspectionRepositories.githubOwner,
			githubName: inspectionRepositories.githubName,
			status: inspections.status,
			commitSha: inspections.commitSha,
			commitSubject: inspections.commitSubject,
			counts: inspections.findingCounts,
			podcastEpisode: {
				id: podcastEpisodes.id,
				status: podcastEpisodes.status,
				title: podcastEpisodes.title,
				description: podcastEpisodes.description,
				season: podcastEpisodes.season,
				episodeNumber: podcastEpisodes.episodeNumber,
				imageHash: podcastEpisodes.imageHash,
			},
			inspectionKind: inspections.inspectionKind,
		})
		.from(inspections)
		.innerJoin(topics, eq(topics.id, inspections.topicId))
		.innerJoin(inspectionRepositories, eq(inspectionRepositories.topicId, inspections.topicId))
		.innerJoin(podcastEpisodes, eq(podcastEpisodes.inspectionId, inspections.id))
		.where(eq(inspections.id, inspectionId))

	// a failed Inspection, or a podcast episode that did not publish, sends nothing
	if (
		inspectionRow?.status !== "succeeded" ||
		inspectionRow.podcastEpisode.status !== "published" ||
		!inspectionRow.commitSha ||
		!inspectionRow.counts
	) {
		return null
	}

	// a published podcast episode has its title and number
	const { topic, inspectionKind, githubOwner, githubName, commitSha, commitSubject, counts } = inspectionRow
	const { id, title, description, season, episodeNumber, imageHash } = inspectionRow.podcastEpisode
	if (!title || season === null || episodeNumber === null) {
		return null
	}
	return {
		topic,
		inspectionKind,
		githubOwner,
		githubName,
		commitSha,
		commitSubject,
		counts,
		podcastEpisode: { id, title, description, season, episodeNumber, imageHash },
	}
}

// the user ids the Inspection's email already reached
async function loadInspectionEmailRecipientUserIds(inspectionId: string): Promise<Set<string>> {
	const sentRows = await db
		.select({ recipientUserId: topicEmailSends.recipientUserId })
		.from(topicEmailSends)
		.where(eq(topicEmailSends.inspectionId, inspectionId))
	return new Set(sentRows.flatMap((sentRow) => (sentRow.recipientUserId ? [sentRow.recipientUserId] : [])))
}

// the Topic's open and reopened Inspection Findings with the fields that the email's chapter order and GitHub
// permalinks read. a tie is ordered newest last seen first, as the Inspection Findings read orders one
function loadEmailInspectionFindings(topicId: string): Promise<EmailInspectionFindingRow[]> {
	return db
		.select({
			impact: inspectionFindings.impact,
			status: inspectionFindings.status,
			severityRank: inspectionFindings.severityRank,
			filePath: inspectionFindings.filePath,
			symbolName: inspectionFindings.symbolName,
			mechanism: inspectionFindings.mechanism,
			title: inspectionFindings.title,
			startLine: inspectionFindings.startLine,
			endLine: inspectionFindings.endLine,
			lastSeenCommitSha: inspectionFindings.lastSeenCommitSha,
		})
		.from(inspectionFindings)
		.where(and(eq(inspectionFindings.topicId, topicId), inArray(inspectionFindings.status, ["open", "reopened"])))
		.orderBy(desc(inspectionFindings.lastSeenAt), asc(inspectionFindings.id))
}
