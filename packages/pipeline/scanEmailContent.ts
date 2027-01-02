// what a Scan's email says: the props the topic scan email and the report render from, with the new Findings, Carl's
// recap, the Podcast Episode, and the links back into the app, and one subscriber's rendered message

import { toDashboardPath } from "@carlnotes/contracts/dashboards"
import { SMALL_PODCAST_COVER_SIZE, toPodcastEpisodeCover } from "@carlnotes/contracts/podcastEpisodes"
import { toScanFailureLabel } from "@carlnotes/contracts/scanFailure"
import { toTopicPath } from "@carlnotes/contracts/seo"
import { toTopicKindDefinition } from "@carlnotes/contracts/topicKinds"
import { db, isFindingShown } from "@carlnotes/db"
import { podcastEpisodes } from "@carlnotes/db/schema/podcast"
import { findings, resources, type scans } from "@carlnotes/db/schema/scans"
import { topics } from "@carlnotes/db/schema/topics"
import type { EmailMessage } from "@carlnotes/emails/email"
import type { ManualScanEmailProps } from "@carlnotes/emails/manual-scan-email"
import {
	renderTopicScanEmail,
	renderTopicScanEmailText,
	type TopicScanEmailFinding,
	type TopicScanEmailPodcastEpisode,
	type TopicScanEmailProps,
} from "@carlnotes/emails/topic-scan-email"
import { toUnsubscribeHeaders, toUnsubscribeUrl } from "@carlnotes/emails/unsubscribe"
import { appBaseUrl } from "@carlnotes/server/appUrl"
import { toLatestPodcastCoverPath } from "@carlnotes/server/podcastCoverPaths"
import { and, desc, eq, or } from "drizzle-orm"

// the Scan and Topic columns that an email reads
export type EmailScan = Pick<typeof scans.$inferSelect, "id" | "status" | "scanSummary" | "error">
export type EmailTopic = Pick<typeof topics.$inferSelect, "id" | "name">
// a recipient's user id and address, and the UTC month, as `YYYY-MM`, that a topic scan email last linked their Topic
// Dashboard
export type Recipient = { userId: string; email: string; dashboardLinkMonth: string | null }

/**
 * Returns the recipient's Topic Dashboard url if no topic scan email linked it yet in the given month, or undefined
 * after that or with no app base url.
 */
export function toTopicDashboardUrl(recipient: Recipient, dashboardLinkMonth: string): string | undefined {
	const appUrl = appBaseUrl()
	if (!appUrl || recipient.dashboardLinkMonth === dashboardLinkMonth) {
		return undefined
	}
	return `${appUrl}${toDashboardPath({ dashboardKind: "topicDashboard", subjectId: recipient.userId })}`
}

/**
 * Returns the topic scan email's subject and the props every recipient renders from, minus their own unsubscribe link.
 */
export async function toTopicScanEmailProps(
	topic: EmailTopic,
	scan: EmailScan,
): Promise<{ subject: string; sharedProps: TopicScanEmailProps }> {
	// the Scan's new Findings. an empty scan still sends the email with Carl's aside instead of a list
	const newFindings = await newFindingsForScan(scan.id)
	const allowedSummaryUrls = await loadScanSummaryFindingUrls(scan.id)

	// the links back into the app for the email, both undefined if no app base url is configured
	const appUrl = appBaseUrl()
	const topicUrl = appUrl ? `${appUrl}${toTopicPath(topic)}` : undefined

	// the subject counts the new Findings, and says so if there are none
	const subject =
		newFindings.length === 0
			? `Notes on ${topic.name}: nothing new`
			: `Notes on ${topic.name}: ${newFindings.length} finding${newFindings.length === 1 ? "" : "s"}`
	return {
		subject,
		sharedProps: {
			topicName: topic.name,
			findingCount: newFindings.length,
			findings: newFindings,
			// the recap reads above the list. a scan that failed to summarize leaves it out instead of sending an empty block
			scanSummary: scan.scanSummary ?? undefined,
			allowedSummaryUrls,
			// the header, heading, and footer link back to the app and to this topic
			appUrl,
			topicUrl,
			// the Scan's Podcast Episode, if it has a title and is recording or published
			podcastEpisode: await toScanEmailPodcastEpisode({ scanId: scan.id, topicUrl }),
		},
	}
}

// the Scan whose Podcast Episode to read, and the Topic's url that the Podcast Episode's link builds on
type ToScanEmailPodcastEpisodeOptions = { scanId: string; topicUrl?: string }

// the Podcast Episode of a Scan for the Scan's email, with the name of its podcast, its description and its link
// the Topic's kind decides the podcast's name
async function toScanEmailPodcastEpisode({
	scanId,
	topicUrl,
}: ToScanEmailPodcastEpisodeOptions): Promise<TopicScanEmailPodcastEpisode | undefined> {
	// read the Scan's Podcast Episode, and show the Podcast Episode only if it has a title and is recording or published
	const [podcastEpisode] = await db
		.select({
			id: podcastEpisodes.id,
			title: podcastEpisodes.title,
			description: podcastEpisodes.description,
			status: podcastEpisodes.status,
			season: podcastEpisodes.season,
			episodeNumber: podcastEpisodes.episodeNumber,
			imageHash: podcastEpisodes.imageHash,
			topicId: topics.id,
			topicName: topics.name,
			topicImageHash: topics.imageHash,
			topicKind: topics.topicKind,
		})
		.from(podcastEpisodes)
		.innerJoin(topics, eq(topics.id, podcastEpisodes.topicId))
		.where(eq(podcastEpisodes.scanId, scanId))
	const isPodcastEpisodeShown = podcastEpisode?.status === "recording" || podcastEpisode?.status === "published"
	if (!podcastEpisode?.title || !isPodcastEpisodeShown) {
		return undefined
	}

	// build the Podcast Episode's link and its cover's url
	const { title, topicId, topicName, topicImageHash, topicKind } = podcastEpisode
	return {
		title,
		podcastName: toTopicKindDefinition({ topicKind }).podcastName,
		description: podcastEpisode.description ?? undefined,
		url: topicUrl ? `${topicUrl}?episode=${podcastEpisode.id}` : undefined,
		coverUrl: toEmailPodcastCoverUrl(
			{ ...podcastEpisode, title },
			{ id: topicId, name: topicName, imageHash: topicImageHash },
		),
	}
}

/**
 * Returns the url of a Podcast Episode's cover at email width, or undefined if no app base url is configured.
 */
export function toEmailPodcastCoverUrl(
	...[podcastEpisode, topic]: Parameters<typeof toPodcastEpisodeCover>
): string | undefined {
	const appUrl = appBaseUrl()
	const coverPath = toLatestPodcastCoverPath(toPodcastEpisodeCover(podcastEpisode, topic), SMALL_PODCAST_COVER_SIZE)
	return appUrl ? `${appUrl}${coverPath}` : undefined
}

/**
 * Returns the props a manual-scan report renders from: why a failed Scan stopped, or a succeeded Scan's new Findings.
 */
export async function toManualScanEmailProps(topic: EmailTopic, scan: EmailScan): Promise<ManualScanEmailProps> {
	// the links back into the app for the email, both undefined if no app base url is configured
	const appUrl = appBaseUrl()
	const topicUrl = appUrl ? `${appUrl}${toTopicPath(topic)}` : undefined
	if (scan.status === "failed") {
		return { status: "failed", topicName: topic.name, failureReason: toScanFailureLabel(scan.error), appUrl, topicUrl }
	}

	// a succeeded Scan reports its new Findings and Carl's recap of them
	return {
		status: "succeeded",
		topicName: topic.name,
		findings: await newFindingsForScan(scan.id),
		scanSummary: scan.scanSummary ?? undefined,
		allowedSummaryUrls: await loadScanSummaryFindingUrls(scan.id),
		appUrl,
		topicUrl,
		podcastEpisode: await toScanEmailPodcastEpisode({ scanId: scan.id, topicUrl }),
	}
}

// the subscriber, the Topic, the email's subject and shared props, and the UTC month the email goes out in
type ToTopicScanMessageOptions = {
	recipient: Recipient
	topicId: string
	subject: string
	sharedProps: TopicScanEmailProps
	dashboardLinkMonth: string
}

/**
 * Renders one subscriber's scan email, with their own signed unsubscribe link and one-click header, and the line to
 * their Topic Dashboard on their first topic scan email of the month.
 */
export async function toTopicScanMessage({
	recipient,
	topicId,
	subject,
	sharedProps,
	dashboardLinkMonth,
}: ToTopicScanMessageOptions): Promise<EmailMessage> {
	// the HTML and its plain-text version, rendered from the same email props to be in sync
	const unsubscribeUrl = await toTopicUnsubscribeUrl(recipient.userId, topicId)
	const emailProps = {
		...sharedProps,
		unsubscribeUrl,
		topicDashboardUrl: toTopicDashboardUrl(recipient, dashboardLinkMonth),
	}
	return {
		to: recipient.email,
		subject,
		emailContent: await renderTopicScanEmail(emailProps),
		plainTextContent: await renderTopicScanEmailText(emailProps),
		emailKind: "topic-scan",
		headers: unsubscribeUrl ? toUnsubscribeHeaders(unsubscribeUrl) : undefined,
	}
}

// how many of a Scan's Findings its summary may link, above the most Findings a Topic keeps
const SCAN_SUMMARY_FINDING_LIMIT = 1000

// the urls the Scan's summary may link: the Findings it was written from, which the Scan first found or scored again
async function loadScanSummaryFindingUrls(scanId: string): Promise<string[]> {
	const findingRows = await db
		.select({ url: resources.url })
		.from(findings)
		.innerJoin(resources, eq(findings.resourceId, resources.id))
		.where(or(eq(findings.foundScanId, scanId), eq(findings.scanId, scanId)))
		.orderBy(desc(findings.relevanceScore))
		.limit(SCAN_SUMMARY_FINDING_LIMIT)

	return findingRows.map((findingRow) => findingRow.url)
}

// the Findings this Scan first found, joined to their Resources for the email. a Finding an earlier Scan found and this
// Scan re-scored is not new
/**
 * Returns the Findings a Scan first found that are still shown, most relevant first, with each Resource's title and
 * link.
 */
export async function newFindingsForScan(scanId: string): Promise<TopicScanEmailFinding[]> {
	// this topic scan's new Findings joined to their Resource for the title, link
	return db
		.select({ title: resources.title, url: resources.url, relevanceExplanation: findings.relevanceExplanation })
		.from(findings)
		.innerJoin(resources, eq(findings.resourceId, resources.id))
		.where(and(eq(findings.foundScanId, scanId), isFindingShown))
		.orderBy(desc(findings.relevanceScore))
}

// the recipient's unsubscribe url for a Topic, or undefined if the app base url isn't configured
async function toTopicUnsubscribeUrl(userId: string, topicId: string): Promise<string | undefined> {
	const appUrl = appBaseUrl()
	return appUrl ? toUnsubscribeUrl(appUrl, { userId, topicId }) : undefined
}
