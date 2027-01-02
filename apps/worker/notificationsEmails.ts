// the sweep's notifications email: one email a day to each user that other people reacted to, commented on, or
// mentioned, with nothing sent on a quiet day, which is recorded so the day reads that user once
import { toChunks } from "@carlnotes/contracts/arrays"
import { toSocialTargetPath, toTopicPostPath } from "@carlnotes/contracts/seo"
import { REACTION_TYPE_LABELS } from "@carlnotes/contracts/social"
import { DAY_MS, toUtcDay } from "@carlnotes/contracts/time"
import { db } from "@carlnotes/db"
import { loadVisibleNotificationFindings } from "@carlnotes/db/findingPermissions"
import { runWithJobLease } from "@carlnotes/db/jobLease"
import type { NotificationTarget } from "@carlnotes/db/notificationAccess"
import { notificationsEmailSends } from "@carlnotes/db/schema/notificationsEmailSends"
import { users } from "@carlnotes/db/schema/users"
import { isAfterSubscriberActivation } from "@carlnotes/db/topicSubscriptions"
import { loadNotificationTopics } from "@carlnotes/db/topicViewAccess"
import {
	type EmailMessage,
	isSendableAddress,
	RESEND_BATCH_LIMIT,
	reportDroppedAddresses,
} from "@carlnotes/emails/email"
import {
	type NotificationsEmailItem,
	type NotificationsEmailItemCounts,
	type NotificationsEmailProps,
	renderNotificationsEmail,
	renderNotificationsEmailText,
	toNotificationsEmailSubject,
} from "@carlnotes/emails/notifications-email"
import { toUnsubscribeHeaders, toUnsubscribeUrl } from "@carlnotes/emails/unsubscribe"
import { appUrl } from "@carlnotes/server/appUrl"
import { runWithConcurrency } from "@carlnotes/server/concurrency"
import { reportError } from "@carlnotes/server/monitoring"
import { and, eq, exists, gt, inArray, notExists, sql } from "drizzle-orm"
import { alias } from "drizzle-orm/pg-core"
import { type RecipientEmail, sendEmailBatch } from "./notificationsEmailBatch"
import { loadNotificationsEmailRows, type NotificationsEmailRow } from "./notificationsEmailRows"

// the job's name, so two sweeps never send the day's emails at once, and the UTC hour the day's emails go out after.
// users have no timezone, so one hour serves everyone
const NOTIFICATIONS_EMAILS_JOB = "notifications-emails"
const NOTIFICATIONS_EMAIL_UTC_HOUR = 15

// how far back one email reads at most, and how far a first email reads
const MAX_ACTIVITY_MS = 7 * DAY_MS
const FIRST_ACTIVITY_MS = DAY_MS

// how many users one insert or delete of the sends table names
const SEND_ROW_CHUNK_SIZE = 1000

// how many recipients' emails are rendered at once
const EMAIL_RENDER_CONCURRENCY = 8

/**
 * Sends the day's notifications emails once the send hour has passed, under the job's lease. Returns how many were
 * sent, 0 before the hour, and null if another sweep holds the lease.
 */
export async function sendNotificationsEmails(now = new Date()): Promise<number | null> {
	if (now.getUTCHours() < NOTIFICATIONS_EMAIL_UTC_HOUR) {
		return 0
	}
	return runWithJobLease({ jobName: NOTIFICATIONS_EMAILS_JOB, runTask: () => sendDayNotificationsEmails(now) })
}

/**
 * Sends one notifications email to each user who has something to read since their last one and no row today, and
 * records the quiet day of each one with nothing to read, so no later sweep that day reads them again. Returns how
 * many were sent.
 */
export async function sendDayNotificationsEmails(now: Date): Promise<number> {
	// the users who may get an email today, whose activity alone is worth a read
	const sentDay = toUtcDay(now)
	let afterUserId: string | undefined
	let sentCount = 0
	while (true) {
		// advance past failed sends too, leaving them for the next sweep
		const recipients = await loadRecipients(sentDay, afterUserId)
		if (!recipients.length) {
			return sentCount
		}
		sentCount += await sendRecipientEmails(recipients, sentDay, now)

		// a short page is the last one
		if (recipients.length < SEND_ROW_CHUNK_SIZE) {
			return sentCount
		}
		afterUserId = recipients.at(-1)?.userId
	}
}

// send one page of recipients their emails and record the quiet days, before the next page is read
async function sendRecipientEmails(recipients: Recipient[], sentDay: string, now: Date): Promise<number> {
	// what happened to each of them since their own start, never more than the longest time one email covers
	const earliestStartMs = now.getTime() - MAX_ACTIVITY_MS
	const activityRows = await loadNotificationsEmailRows({
		recipientStarts: recipients.map((recipient) => ({
			userId: recipient.userId,
			startAt: new Date(Math.max(earliestStartMs, toActivityStartAt(recipient, now).getTime())),
		})),
		endAt: now,
	})
	const { rowsByRecipientId, failedUserIds } = await toReadableActivityRows(activityRows)

	// render a few recipients' emails at a time. one that throws an error is reported and stops nothing else
	const renderResults = await runWithConcurrency(recipients, EMAIL_RENDER_CONCURRENCY, async (recipient) => {
		if (failedUserIds.has(recipient.userId)) {
			return "notRendered" as const
		}
		// Report a render failure without stopping the rest of the page.
		return renderRecipientEmail(recipient, rowsByRecipientId.get(recipient.userId) ?? []).catch((error: unknown) => {
			reportError(error, "email", { emailKind: "notifications" })
			return "notRendered" as const
		})
	})

	// an address that Resend rejects fails its whole batch, so drop and report those first
	const recipientEmails = renderResults.filter((renderResult) => typeof renderResult === "object")
	const sendableEmails = recipientEmails.filter(({ emailMessage }) => isSendableAddress(emailMessage.to))
	if (sendableEmails.length < recipientEmails.length) {
		reportDroppedAddresses("notifications", recipientEmails.length - sendableEmails.length)
	}

	// send one batch at a time. a batch that throws an error is reported and stops no other batch
	let sentCount = 0
	for (const emailBatch of toChunks(sendableEmails, RESEND_BATCH_LIMIT)) {
		sentCount += await sendEmailBatch({ emailBatch, sentDay, now }).catch((error: unknown) => {
			reportError(error, "email", { emailKind: "notifications" })
			return 0
		})
	}

	// record the quiet days once the sends are done. a recipient whose read or send failed has no row, so the next
	// sweep reads them again
	const quietUserIds = recipients.filter((_recipient, i) => renderResults[i] === "quiet").map(({ userId }) => userId)
	await recordQuietDays({ quietUserIds, sentDay, now })

	// keep each recipient's latest email row and latest quiet day row alone, the two rows the recipients read uses
	await deleteOlderSendRows(recipients.map((recipient) => recipient.userId))
	return sentCount
}

// a recipient: their address, the end of the time their last notifications email covered, null before a first one,
// and the time of their last quiet day's check, null if no quiet day was recorded
type Recipient = { userId: string; email: string; lastActivityEndAt: Date | null; lastQuietCheckAt: Date | null }

// the users who may get an email today: the switch is on, and today has no row of theirs, an email's or a quiet day's
async function loadRecipients(sentDay: string, afterUserId?: string): Promise<Recipient[]> {
	// today's row of a user
	const todaySends = alias(notificationsEmailSends, "today_sends")
	const todaySendQuery = db
		.select({ userId: todaySends.userId })
		.from(todaySends)
		.where(and(eq(todaySends.userId, users.id), eq(todaySends.sentDay, sentDay)))

	// the latest end among the emails that were sent, and the latest check among the quiet days, which are not emails
	const { activityEndAt, isQuiet } = notificationsEmailSends
	return db
		.select({
			userId: users.id,
			email: users.email,
			lastActivityEndAt: sql<Date | null>`max(${activityEndAt}) filter (where not ${isQuiet})`.mapWith(activityEndAt),
			lastQuietCheckAt: sql<Date | null>`max(${activityEndAt}) filter (where ${isQuiet})`.mapWith(activityEndAt),
		})
		.from(users)
		.leftJoin(notificationsEmailSends, eq(notificationsEmailSends.userId, users.id))
		.where(
			and(
				eq(users.isNotificationsEmailEnabled, true),
				notExists(todaySendQuery),
				afterUserId ? gt(users.id, afterUserId) : undefined,
			),
		)
		.groupBy(users.id, users.email)
		.orderBy(users.id)
		.limit(SEND_ROW_CHUNK_SIZE)
}

// where a recipient's email starts: the end of their last email. before a first email it is a day back, or their
// last quiet day's check if that is older, so nothing after that check is left out
function toActivityStartAt({ lastActivityEndAt, lastQuietCheckAt }: Recipient, now: Date): Date {
	if (lastActivityEndAt) {
		return lastActivityEndAt
	}
	const firstActivityStartMs = now.getTime() - FIRST_ACTIVITY_MS
	return new Date(Math.min(firstActivityStartMs, lastQuietCheckAt?.getTime() ?? firstActivityStartMs))
}

// the recipients with nothing to read today, the UTC day, and the time of the check
type RecordQuietDaysOptions = { quietUserIds: string[]; sentDay: string; now: Date }

// record today as quiet for each recipient with nothing to read, a thousand rows an insert. a recipient whose row
// another write took first keeps that row
async function recordQuietDays({ quietUserIds, sentDay, now }: RecordQuietDaysOptions): Promise<void> {
	for (const quietUserIdChunk of toChunks(quietUserIds, SEND_ROW_CHUNK_SIZE)) {
		await db
			.insert(notificationsEmailSends)
			.values(quietUserIdChunk.map((userId) => ({ userId, sentDay, activityEndAt: now, isQuiet: true })))
			.onConflictDoNothing()
	}
}

// delete each user's rows that a later row of the same kind follows, a thousand users a delete. the recipients read
// uses only the latest email's end and the latest quiet day's check, so the table holds at most two rows a user
async function deleteOlderSendRows(userIds: string[]): Promise<void> {
	const laterSends = alias(notificationsEmailSends, "later_sends")
	for (const userIdChunk of toChunks(userIds, SEND_ROW_CHUNK_SIZE)) {
		// a later row of the user's of the same kind, an email's or a quiet day's
		const laterSendQuery = db
			.select({ userId: laterSends.userId })
			.from(laterSends)
			.where(
				and(
					eq(laterSends.userId, notificationsEmailSends.userId),
					eq(laterSends.isQuiet, notificationsEmailSends.isQuiet),
					gt(laterSends.sentDay, notificationsEmailSends.sentDay),
				),
			)

		// delete the chunk's rows that such a row follows
		await db
			.delete(notificationsEmailSends)
			.where(and(inArray(notificationsEmailSends.userId, userIdChunk), exists(laterSendQuery)))
	}
}

// one item as the email shows it: the Finding, the Topic Post, the Podcast Episode, or the Topic it is on, by name
// and page
function toNotificationsEmailItem(activityRow: NotificationsEmailRow): NotificationsEmailItem {
	const { topic, findingId, findingTitle, podcastEpisode, topicPost } = activityRow
	const { season, episodeNumber } = podcastEpisode ?? { season: null, episodeNumber: null }
	const targetPath = topicPost
		? toTopicPostPath(topic, topicPost)
		: toSocialTargetPath(topic, { findingId, season, episodeNumber })
	return {
		kind: activityRow.kind,
		authorUsername: activityRow.authorUsername,
		reactionLabel: activityRow.reactionType ? REACTION_TYPE_LABELS[activityRow.reactionType] : null,
		targetLabel: findingTitle ?? topicPost?.title ?? podcastEpisode?.title ?? topic.name,
		targetUrl: `${appUrl()}${targetPath}`,
		text: activityRow.text,
	}
}

// Keep each permission read bounded even when the same recipient has many different targets.
const PERMISSION_BATCH_SIZE = 500

function recipientTargetKey(userId: string, targetId: string): string {
	return JSON.stringify([userId, targetId])
}

// Check each recipient and target once, regardless of how many times they appear on the page.
async function toReadableActivityRows(activityRows: NotificationsEmailRow[]): Promise<{
	rowsByRecipientId: Map<string, NotificationsEmailRow[]>
	failedUserIds: Set<string>
}> {
	// Skip the owner's own rows and group the others by the rule that applies.
	const findingTargets = new Map<string, NotificationTarget>()
	const topicTargets = new Map<string, NotificationTarget>()
	for (const { recipientUserId: userId, topic, findingId } of activityRows) {
		if (topic.ownerId === userId) {
			continue
		}
		// Deduplicate by both IDs so two recipients never share a permission.
		const targets = findingId ? findingTargets : topicTargets
		const targetId = findingId ?? topic.id
		targets.set(recipientTargetKey(userId, targetId), { userId, targetId })
	}

	// Keep every failed recipient eligible for a retry, including those with other readable rows.
	const failedUserIds = new Set<string>()
	const visibleFindings = await loadRecipientAccess(
		[...findingTargets.values()],
		loadVisibleNotificationFindings,
		failedUserIds,
	)
	const readableTopics = await loadRecipientAccess([...topicTargets.values()], loadNotificationTopics, failedUserIds)
	// Resolve each grant against the original activity in order.
	const readableRows = activityRows.filter(({ recipientUserId: userId, topic, findingId, podcastEpisode }) => {
		if (topic.ownerId === userId) {
			return true
		}
		if (findingId) {
			return visibleFindings.has(recipientTargetKey(userId, findingId))
		}

		// Apply the activation date only to Podcast Episodes.
		const access = readableTopics.get(recipientTargetKey(userId, topic.id))
		return access && (!podcastEpisode || isAfterSubscriberActivation(podcastEpisode.publishedAt, access.activatedAt))
	})
	return { rowsByRecipientId: Map.groupBy(readableRows, (row) => row.recipientUserId), failedUserIds }
}

async function loadRecipientAccess<Access extends NotificationTarget>(
	targets: NotificationTarget[],
	load: (batch: NotificationTarget[]) => Promise<Access[]>,
	failedUserIds: Set<string>,
): Promise<Map<string, Access>> {
	// Retain the user ID in every lookup, including for shared targets.
	const accessByTarget = new Map<string, Access>()
	for (const batch of toChunks(targets, PERMISSION_BATCH_SIZE)) {
		try {
			for (const access of await load(batch)) {
				accessByTarget.set(recipientTargetKey(access.userId, access.targetId), access)
			}
		} catch (error) {
			// Isolate database errors to recipients named by this batch.
			reportError(error, "email", { emailKind: "notifications" })
			for (const target of batch) {
				failedUserIds.add(target.userId)
			}
		}
	}
	return accessByTarget
}

// render one recipient's email from what they may still read, or return quiet if that is nothing
async function renderRecipientEmail(
	recipient: Recipient,
	readableActivityRows: NotificationsEmailRow[],
): Promise<RecipientEmail | "quiet"> {
	// Skip recipients with no readable activity.
	if (readableActivityRows.length === 0) {
		return "quiet"
	}

	// how many items of each kind there are, which can be more than the rows
	const itemCounts: NotificationsEmailItemCounts = {}
	for (const { kind, itemCount } of readableActivityRows) {
		itemCounts[kind] = (itemCounts[kind] ?? 0) + itemCount
	}

	// the items newest first, with the link that turns the email off
	const unsubscribeUrl = await toUnsubscribeUrl(appUrl(), { userId: recipient.userId, emailKind: "notifications" })
	const notificationsEmailProps: NotificationsEmailProps = {
		items: readableActivityRows
			.sort((first, second) => second.createdAt.getTime() - first.createdAt.getTime())
			.map(toNotificationsEmailItem),
		itemCounts,
		appUrl: appUrl(),
		unsubscribeUrl,
	}
	const emailMessage: EmailMessage = {
		to: recipient.email,
		subject: toNotificationsEmailSubject(notificationsEmailProps),
		emailContent: await renderNotificationsEmail(notificationsEmailProps),
		plainTextContent: await renderNotificationsEmailText(notificationsEmailProps),
		emailKind: "notifications",
		headers: toUnsubscribeHeaders(unsubscribeUrl),
	}
	return { userId: recipient.userId, emailMessage }
}
