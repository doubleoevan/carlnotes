// email a finished Scan's outcome. a scheduled Scan emails the Topic's subscribers in batches, and any other Scan
// emails whoever ran it or created the Topic. each accepted send is recorded with its Scan, so a retry never repeats it

import { toChunks } from "@carlnotes/contracts/arrays"
import { toUtcMonth } from "@carlnotes/contracts/time"
import { db } from "@carlnotes/db"
import { toTopicRoleFilter } from "@carlnotes/db/contentFilters"
import { scans } from "@carlnotes/db/schema/scans"
import { topicEmailSends } from "@carlnotes/db/schema/topicEmailSends"
import { subscriptions, topics } from "@carlnotes/db/schema/topics"
import { users } from "@carlnotes/db/schema/users"
import { toInspectionRepositoryGrantFilter } from "@carlnotes/db/topicViewAccess"
import {
	type EmailKind,
	type EmailMessage,
	isSendableAddress,
	RESEND_BATCH_LIMIT,
	type ResendCallResult,
	reportDroppedAddresses,
	sendScanEmailCall,
} from "@carlnotes/emails/email"
import {
	renderManualScanEmail,
	renderManualScanEmailText,
	toManualScanSubject,
} from "@carlnotes/emails/manual-scan-email"
import { and, asc, eq, gt, inArray, ne, notExists, or, type SQL, type SQLWrapper, sql } from "drizzle-orm"
import {
	type EmailScan,
	type EmailTopic,
	type Recipient,
	toManualScanEmailProps,
	toTopicDashboardUrl,
	toTopicScanEmailProps,
	toTopicScanMessage,
} from "./scanEmailContent"

// Resend's result for a Scan's email, or skipped if no one was left to send it to
export type ScanEmailOutcome = ResendCallResult | { outcome: "skipped" }

/**
 * Persist an accepted sent email for the topic and who received it
 */
export async function createTopicEmailSend({
	topicId,
	emailKind,
	recipientUserId,
	isAccepted,
}: {
	topicId: string
	emailKind: EmailKind
	// null for an invitee the app has no account for
	recipientUserId: string | null
	isAccepted: boolean
}): Promise<void> {
	if (isAccepted) {
		await createTopicEmailSends({ topicId, emailKind, recipientUserIds: [recipientUserId] })
	}
}

/** Record the recipients accepted in one batch, keeping one row per delivery. */
export async function createTopicEmailSends({
	topicId,
	emailKind,
	recipientUserIds,
}: {
	topicId: string
	emailKind: EmailKind
	recipientUserIds: (string | null)[]
}): Promise<void> {
	if (recipientUserIds.length) {
		await db
			.insert(topicEmailSends)
			.values(recipientUserIds.map((recipientUserId) => ({ topicId, emailKind, recipientUserId })))
	}
}

/**
 * Returns the user ids that a Scan's topic scan email sends to, in batches of up to a hundred, or none if the Scan
 * sends no topic scan email.
 * Subscribers that the Scan's email already reached and addresses Resend would reject are left out.
 */
export async function planTopicScanEmail(scanId: string): Promise<string[][]> {
	// only a succeeded Scan of a Topic that still exists sends a topic scan email
	const emailScanTopic = await loadEmailScanTopic(scanId)
	if (emailScanTopic?.scan.status !== "succeeded") {
		return []
	}

	// read the unsent subscribers a page at a time, keeping only the user ids at addresses Resend would accept
	const recipientUserIds: string[] = []
	let droppedAddressCount = 0
	let plannedRecipients: PlannedRecipient[]
	let afterUserId = ""
	do {
		plannedRecipients = await loadPlannedRecipientPage({ scanId, topicId: emailScanTopic.topic.id, afterUserId })
		for (const { userId, email } of plannedRecipients) {
			// one address that Resend rejects fails a whole batch, so it is dropped
			if (isSendableAddress(email)) {
				recipientUserIds.push(userId)
			} else {
				droppedAddressCount += 1
			}
			afterUserId = userId
		}
	} while (plannedRecipients.length === PLANNED_RECIPIENT_PAGE_SIZE)

	// report the dropped addresses, then batch the user ids within Resend's per-call limit, one batch for each call
	if (droppedAddressCount > 0) {
		reportDroppedAddresses("topic-scan", droppedAddressCount)
	}
	return toChunks(recipientUserIds, RESEND_BATCH_LIMIT)
}

// one topic scan email batch to send, with its Scan and the user ids planned for it
export type SendTopicScanEmailBatchOptions = { scanId: string; recipientUserIds: string[] }

/**
 * Sends one topic scan email batch to the planned recipients who still get it, and records each accepted send with
 * its Scan.
 */
export async function sendTopicScanEmailBatch({
	scanId,
	recipientUserIds,
}: SendTopicScanEmailBatchOptions): Promise<ScanEmailOutcome> {
	// a Topic deleted since the plan sends nothing
	const emailScanTopic = await loadEmailScanTopic(scanId)
	if (!emailScanTopic) {
		return { outcome: "skipped" }
	}

	// recheck the planned recipients now, leaving out anyone who unsubscribed, turned email off, or was already sent to
	const { scan, topic } = emailScanTopic
	const unsentRecipients = await loadUnsentRecipients({ scanId, topicId: topic.id, recipientUserIds })
	const sendableRecipients = unsentRecipients.filter((recipient) => isSendableAddress(recipient.email))
	if (sendableRecipients.length === 0) {
		return { outcome: "skipped" }
	}

	// render every recipient's email from the same Scan, then send them in one call
	const { subject, sharedProps } = await toTopicScanEmailProps(topic, scan)
	const dashboardLinkMonth = toUtcMonth(new Date())
	const messages = await Promise.all(
		sendableRecipients.map((recipient) =>
			toTopicScanMessage({ recipient, topicId: topic.id, subject, sharedProps, dashboardLinkMonth }),
		),
	)
	const scanEmailCallResult = await sendScanEmailCall({ scanId, messages })

	// record the accepted sends at once, so that a retry never sends this batch again, and stamp the month on each
	// recipient whose email linked their Topic Dashboard
	if (scanEmailCallResult.outcome === "accepted") {
		await recordScanEmailSends({
			scanId,
			topicId: topic.id,
			emailKind: "topic-scan",
			recipientUserIds: sendableRecipients.map((recipient) => recipient.userId),
		})
		await recordDashboardLinkMonth(sendableRecipients, dashboardLinkMonth)
	}
	return scanEmailCallResult
}

// stamp the month on the recipients whose topic scan email linked their Topic Dashboard
async function recordDashboardLinkMonth(recipients: Recipient[], dashboardLinkMonth: string): Promise<void> {
	const linkedUserIds = recipients
		.filter((recipient) => toTopicDashboardUrl(recipient, dashboardLinkMonth))
		.map((recipient) => recipient.userId)
	if (linkedUserIds.length > 0) {
		await db.update(users).set({ dashboardLinkMonth }).where(inArray(users.id, linkedUserIds))
	}
}

// one manual-scan report to send, with its Scan and whoever ran the Scan or created the Topic
export type SendScanReportOptions = { scanId: string; recipientUserId: string }

/**
 * Emails whoever ran a manual Scan, or created the Topic, once the Scan ends, whether it found something, found nothing,
 * or failed. Skips the send if the report already reached them.
 */
export async function sendScanReport({ scanId, recipientUserId }: SendScanReportOptions): Promise<ScanEmailOutcome> {
	// a running Scan has no outcome to report yet, and a deleted Topic has nothing to report on
	const emailScanTopic = await loadEmailScanTopic(scanId)
	if (!emailScanTopic || emailScanTopic.scan.status === "running") {
		return { outcome: "skipped" }
	}

	// skip a recipient that the report already reached, and a user who no longer exists
	const [isReportSent, [recipientUser]] = await Promise.all([
		isScanEmailSent(scanId, recipientUserId),
		db.select({ email: users.email }).from(users).where(eq(users.id, recipientUserId)),
	])
	if (isReportSent || !recipientUser) {
		return { outcome: "skipped" }
	}

	// send one email, with the subject built from the same props that the body renders from
	const { scan, topic } = emailScanTopic
	const emailProps = await toManualScanEmailProps(topic, scan)
	const message: EmailMessage = {
		to: recipientUser.email,
		subject: toManualScanSubject(emailProps),
		emailContent: await renderManualScanEmail(emailProps),
		plainTextContent: await renderManualScanEmailText(emailProps),
		emailKind: "manual-scan",
	}
	const scanEmailCallResult = await sendScanEmailCall({ scanId, messages: [message] })

	// record the accepted send, so a retry never sends the report twice
	if (scanEmailCallResult.outcome === "accepted") {
		await recordScanEmailSends({
			scanId,
			topicId: topic.id,
			emailKind: "manual-scan",
			recipientUserIds: [recipientUserId],
		})
	}
	return scanEmailCallResult
}

// a Scan and its Topic as an email reads them, or null if the Scan is gone or its Topic was deleted
async function loadEmailScanTopic(scanId: string): Promise<{ scan: EmailScan; topic: EmailTopic } | null> {
	const [emailScanTopic] = await db
		.select({
			scan: { id: scans.id, status: scans.status, scanSummary: scans.scanSummary, error: scans.error },
			topic: { id: topics.id, name: topics.name },
		})
		.from(scans)
		.innerJoin(topics, eq(scans.topicId, topics.id))
		.where(eq(scans.id, scanId))
	return emailScanTopic ?? null
}

// a subscriber the plan sends to, and how many of them one read returns
type PlannedRecipient = Pick<Recipient, "userId" | "email">
const PLANNED_RECIPIENT_PAGE_SIZE = 1000

// the Scan, its Topic, and the last user id of the page before
type LoadPlannedRecipientPageOptions = { topicId: string; afterUserId: string } & (
	| { scanId: string }
	| { inspectionId: string }
)

// a page of the Topic's current email subscribers that the Scan's email has not reached yet, in user id order
export function loadPlannedRecipientPage(options: LoadPlannedRecipientPageOptions): Promise<PlannedRecipient[]> {
	const { topicId, afterUserId } = options
	const isInspection = "inspectionId" in options
	const deliveryFilter = isInspection
		? eq(topicEmailSends.inspectionId, options.inspectionId)
		: eq(topicEmailSends.scanId, options.scanId)
	// Restrict both kinds of delivery to unsent subscribers on this page.
	return db
		.select({ userId: users.id, email: users.email })
		.from(subscriptions)
		.innerJoin(users, eq(subscriptions.subscriberUserId, users.id))
		.innerJoin(topics, eq(subscriptions.topicId, topics.id))
		.where(
			and(
				toTopicScanEmailSubscriptionFilter(topicId),
				toUnsentEmailFilter(deliveryFilter),
				gt(subscriptions.subscriberUserId, afterUserId),
			),
		)
		.orderBy(asc(subscriptions.subscriberUserId))
		.limit(isInspection ? RESEND_BATCH_LIMIT : PLANNED_RECIPIENT_PAGE_SIZE)
}

// the Scan, its Topic, and the user ids planned for one batch
type LoadUnsentRecipientsOptions = { scanId: string; topicId: string; recipientUserIds: string[] }

// the batch's planned recipients who still subscribe by email and whom the Scan's email has not reached yet
function loadUnsentRecipients({
	scanId,
	topicId,
	recipientUserIds,
}: LoadUnsentRecipientsOptions): Promise<Recipient[]> {
	return selectTopicScanEmailSubscribers(
		and(
			toTopicScanEmailSubscriptionFilter(topicId),
			toUnsentEmailFilter(eq(topicEmailSends.scanId, scanId)),
			inArray(subscriptions.subscriberUserId, recipientUserIds),
		),
	)
}

/**
 * Returns the subscribers a Topic's scan email and inspection email go to, each user with an active subscription and
 * email on who can still read the Topic, limited to the given user ids.
 */
export async function loadTopicScanEmailSubscribers(topicId: string, userIds: string[]): Promise<Recipient[]> {
	return selectTopicScanEmailSubscribers(
		and(toTopicScanEmailSubscriptionFilter(topicId), inArray(subscriptions.subscriberUserId, userIds)),
	)
}

// the subscribers a filter matches. one subscription row per user and Topic means no address repeats
function selectTopicScanEmailSubscribers(subscriberFilter: SQL | undefined): Promise<Recipient[]> {
	return db
		.select({ userId: users.id, email: users.email, dashboardLinkMonth: users.dashboardLinkMonth })
		.from(subscriptions)
		.innerJoin(users, eq(subscriptions.subscriberUserId, users.id))
		.innerJoin(topics, eq(subscriptions.topicId, topics.id))
		.where(subscriberFilter)
}

/**
 * Returns the user ids of the subscribers a Topic's scan email goes to as a subquery, for a read that joins them
 * instead of loading them.
 */
export function toTopicScanEmailSubscriberIdsQuery(topicId: string): SQLWrapper {
	return db
		.select({ userId: subscriptions.subscriberUserId })
		.from(subscriptions)
		.innerJoin(topics, eq(subscriptions.topicId, topics.id))
		.where(toTopicScanEmailSubscriptionFilter(topicId))
}

// an active subscription with email on, whose subscriber can still read the Topic: any subscriber of a public or
// invite Topic, and on a private Topic only its owner and its teams' members. unsubscribing deactivates the row instead of deleting it
function toTopicScanEmailSubscriptionFilter(topicId: string): SQL | undefined {
	return and(
		eq(subscriptions.topicId, topicId),
		eq(subscriptions.isActive, true),
		eq(subscriptions.isEmailEnabled, true),
		toInspectionRepositoryGrantFilter(),
		or(ne(topics.visibility, "private"), toTopicRoleFilter(subscriptions.subscriberUserId)),
	)
}

// Exclude subscribers with a receipt for this Scan or Inspection.
function toUnsentEmailFilter(deliveryFilter: SQL): SQL {
	return notExists(
		db
			.select({ one: sql`1` })
			.from(topicEmailSends)
			.where(and(deliveryFilter, eq(topicEmailSends.recipientUserId, subscriptions.subscriberUserId))),
	)
}

// whether the Scan's email already reached one user
async function isScanEmailSent(scanId: string, recipientUserId: string): Promise<boolean> {
	const sentRows = await db
		.select({ recipientUserId: topicEmailSends.recipientUserId })
		.from(topicEmailSends)
		.where(and(eq(topicEmailSends.scanId, scanId), eq(topicEmailSends.recipientUserId, recipientUserId)))
	return sentRows.length > 0
}

// the accepted sends of a Scan's email to record
type RecordScanEmailSendsOptions = {
	scanId: string
	topicId: string
	emailKind: EmailKind
	recipientUserIds: string[]
}

// record the accepted sends of a Scan's email, once per recipient however many times the send is retried
async function recordScanEmailSends({
	scanId,
	topicId,
	emailKind,
	recipientUserIds,
}: RecordScanEmailSendsOptions): Promise<void> {
	await db
		.insert(topicEmailSends)
		.values(recipientUserIds.map((recipientUserId) => ({ topicId, emailKind, recipientUserId, scanId })))
		.onConflictDoNothing({ target: [topicEmailSends.scanId, topicEmailSends.recipientUserId] })
}
