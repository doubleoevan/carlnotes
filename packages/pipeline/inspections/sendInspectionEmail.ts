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
	type InspectionEmailFindingRow,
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
type EmailInspection = Omit<ToInspectionEmailPropsOptions, "findings">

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
	for (let start = 0; start < delivery.recipients.length; start += RESEND_BATCH_LIMIT) {
		const batch = delivery.recipients.slice(start, start + RESEND_BATCH_LIMIT)
		if (batch.every(({ userId }) => sentUserIds.has(userId))) {
			continue
		}

		// Keep the original batch number when someone leaves. Only record readers whom the provider accepted.
		const accepted = await deliverInspectionBatch({ delivery, batch, start, sentUserIds })
		if (!accepted.length) {
			continue
		}
		const sentRows = accepted.map(({ userId }) => ({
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
		sentCount += accepted.length
	}
	return sentCount
}

// Restore the accepted subset after a receipt failure, or check access again immediately before posting.
async function deliverInspectionBatch({
	delivery,
	batch,
	start,
	sentUserIds,
}: {
	delivery: InspectionEmailDelivery
	batch: InspectionEmailDelivery["recipients"]
	start: number
	sentUserIds: Set<string>
}): Promise<InspectionEmailDelivery["recipients"]> {
	// A receipt contains offsets in this exact encrypted batch, never addresses.
	const { inspectionId, topicId, subject, sharedProps } = delivery
	const deliveryId = `${inspectionId}/${start}`
	const batchHash = new Bun.CryptoHasher("sha256").update(JSON.stringify(batch)).digest("hex")
	const key = `inspection-email:accepted:${deliveryId}:${batchHash}`
	const acceptedOffsets = await readRedisJson<number[]>(key)
	if (acceptedOffsets) {
		return batch.filter((_, index) => acceptedOffsets.includes(index))
	}

	// Recheck email, subscription and visibility without dropping the rest of the batch.
	const rendered = await Promise.all(
		batch.map((recipient) => toInspectionMessage({ recipient, topicId, subject, sharedProps })),
	)
	const current = await loadTopicScanEmailSubscribers(
		topicId,
		batch.map(({ userId }) => userId),
	)
	const addresses = new Map(current.map(({ userId, email }) => [userId, email]))
	const offsets = batch.flatMap(({ userId, email }, index) =>
		addresses.get(userId) === email && !sentUserIds.has(userId) ? [index] : [],
	)
	if (!offsets.length) {
		return []
	}

	// Keep the same provider key if an earlier attempt lost its response.
	const messages = rendered.filter((_, index) => offsets.includes(index))
	const result = await sendIdempotentEmailCall({ deliveryId, messages, hasStableKey: true })
	if (result.outcome !== "accepted") {
		throw new Error(`the inspection email batch was not accepted: ${result.outcome}`)
	}
	await saveRedisJson({ key, value: offsets, ttlMs: INSPECTION_EMAIL_RETRY_MS })
	return batch.filter((_, index) => offsets.includes(index))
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
	const key = `inspection-email:delivery:${inspectionId}`
	let encrypted = await readRedisJson<string>(key)
	if (!encrypted) {
		const topicId = emailInspection.topic.id
		const findings = await loadEmailFindings(topicId)
		const props = toInspectionEmailProps({ ...emailInspection, findings })
		const delivery = {
			inspectionId,
			topicId,
			...props,
			recipients: recipients.map(({ userId, email }) => ({ userId, email })),
		}
		await saveRedisJsonIfAbsent({
			key,
			value: encryptPrivateText(JSON.stringify(delivery)),
			ttlMs: INSPECTION_EMAIL_RETRY_MS,
		})
		encrypted = await readRedisJson<string>(key)
	}

	// Refuse a missing or mismatched copy rather than changing the contents of an in-flight batch.
	const plain = encrypted && decryptPrivateText(encrypted)
	const delivery: InspectionEmailDelivery | null = plain ? JSON.parse(plain) : null
	if (!delivery || delivery.inspectionId !== inspectionId || delivery.topicId !== emailInspection.topic.id) {
		throw new Error("inspection email delivery unavailable")
	}
	return delivery
}

// the succeeded Inspection with its Topic, repository, counts, and published podcast episode, or null
async function loadEmailInspection(inspectionId: string): Promise<EmailInspection | null> {
	// the row with everything the email names
	const [row] = await db
		.select({
			topic: { id: topics.id, name: topics.name },
			githubOwner: inspectionRepositories.githubOwner,
			githubName: inspectionRepositories.githubName,
			status: inspections.status,
			commitSha: inspections.commitSha,
			counts: inspections.findingCounts,
			podcastEpisode: {
				status: podcastEpisodes.status,
				title: podcastEpisodes.title,
				season: podcastEpisodes.season,
				episodeNumber: podcastEpisodes.episodeNumber,
			},
			inspectionKind: inspections.inspectionKind,
		})
		.from(inspections)
		.innerJoin(topics, eq(topics.id, inspections.topicId))
		.innerJoin(inspectionRepositories, eq(inspectionRepositories.topicId, inspections.topicId))
		.innerJoin(podcastEpisodes, eq(podcastEpisodes.inspectionId, inspections.id))
		.where(eq(inspections.id, inspectionId))

	// a failed Inspection, or a podcast episode that did not publish, sends nothing
	if (row?.status !== "succeeded" || row.podcastEpisode.status !== "published" || !row.commitSha || !row.counts) {
		return null
	}

	// a published podcast episode has its title and number
	const { topic, inspectionKind, githubOwner, githubName, commitSha, counts } = row
	const { title, season, episodeNumber } = row.podcastEpisode
	if (!title || season === null || episodeNumber === null) {
		return null
	}
	return {
		topic,
		inspectionKind,
		githubOwner,
		githubName,
		commitSha,
		counts,
		podcastEpisode: { title, season, episodeNumber },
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

// the Topic's open and reopened findings, the newest last seen first as the findings read orders a tie, with the
// fields the email's chapter order reads
function loadEmailFindings(topicId: string): Promise<InspectionEmailFindingRow[]> {
	return db
		.select({
			impact: inspectionFindings.impact,
			status: inspectionFindings.status,
			severityRank: inspectionFindings.severityRank,
			filePath: inspectionFindings.filePath,
			symbolName: inspectionFindings.symbolName,
			mechanism: inspectionFindings.mechanism,
		})
		.from(inspectionFindings)
		.where(and(eq(inspectionFindings.topicId, topicId), inArray(inspectionFindings.status, ["open", "reopened"])))
		.orderBy(desc(inspectionFindings.lastSeenAt), asc(inspectionFindings.id))
}
