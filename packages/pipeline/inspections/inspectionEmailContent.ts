// Inspection Findings in chapter order and the podcast episode's page and cover, and one recipient's rendered message
// with their own unsubscribe link and headers

import {
	type InspectionFinding,
	type InspectionFindingCounts,
	inspectionFindingImpacts,
	toGitHubPermalink,
} from "@carlnotes/contracts/inspectionFindings"
import { PODCAST_ANCHOR_ID } from "@carlnotes/contracts/podcastEpisodes"
import { toPodcastEpisodePath, toTopicPath } from "@carlnotes/contracts/seo"
import type { EmailMessage } from "@carlnotes/emails/email"
import {
	type InspectionEmailProps,
	type RestrictedInspectionEmailProps,
	renderInspectionEmail,
	renderInspectionEmailText,
	toInspectionEmailSubject,
} from "@carlnotes/emails/inspection-email"
import { toUnsubscribeHeaders, toUnsubscribeUrl } from "@carlnotes/emails/unsubscribe"
import { appBaseUrl } from "@carlnotes/server/appUrl"
import { type Recipient, toEmailPodcastCoverUrl } from "../scanEmailContent"

// Link to the existing permission-checked, read-only Fix Prompt endpoint.
function toFixPromptUrl(base: string | undefined, topicId: string, inspectionFindingId?: string): string | undefined {
	return base && inspectionFindingId
		? `${base}/api/topics/${encodeURIComponent(topicId)}/inspection-findings/${encodeURIComponent(inspectionFindingId)}/fix-prompt`
		: undefined
}

// an Inspection Finding as the comparison and the ranking left it, with the fields that its chapter order, its GitHub
// permalink and the email read
export type EmailInspectionFindingRow = Pick<
	InspectionFinding,
	"impact" | "status" | "filePath" | "symbolName" | "mechanism" | "startLine" | "endLine" | "lastSeenCommitSha"
> & { id?: string; title: string | null; severityRank: number | null }

// the Topic, the repository and the pinned commit with its subject, the comparison's counts and Inspection Findings,
// and the published podcast episode with what its cover is drawn from
export type ToInspectionEmailPropsOptions = {
	topic: { id: string; name: string; imageHash: string | null }
	inspectionKind: InspectionEmailProps["inspectionKind"]
	githubOwner: string
	githubName: string
	commitSha: string
	commitSubject: string | null
	// the comparison's counts, and the Topic's Inspection Findings as it left them
	coverage?: string[]
	counts: InspectionFindingCounts | null
	inspectionFindings: EmailInspectionFindingRow[]
	podcastEpisode?: InspectionEmailPodcastEpisode
}

// the published podcast episode, with the id and image hash that its cover needs
type InspectionEmailPodcastEpisode = {
	id: string
	title: string
	description: string | null
	season: number
	episodeNumber: number
	imageHash: string | null
}

/**
 * Returns the inspection email's subject and the props every recipient renders from, minus their own unsubscribe
 * link.
 */
export function toInspectionEmailProps({
	topic,
	inspectionKind,
	githubOwner,
	githubName,
	commitSha,
	commitSubject,
	counts,
	coverage,
	inspectionFindings,
	podcastEpisode,
}: ToInspectionEmailPropsOptions): { subject: string; sharedProps: InspectionEmailProps } {
	// the links back into the app, all undefined if no app base url is configured
	const appUrl = appBaseUrl()
	const topicUrl = appUrl ? `${appUrl}${toTopicPath(topic)}` : undefined
	const podcastEpisodeUrl =
		appUrl && podcastEpisode
			? `${appUrl}${toPodcastEpisodePath(topic, podcastEpisode)}`
			: topicUrl
				? `${topicUrl}#${PODCAST_ANCHOR_ID}`
				: undefined

	// the open Inspection Findings in chapter order, with the fields that the email shows and each one's lines on GitHub
	// at the commit that last saw it
	const listedInspectionFindings = toChapterOrderedInspectionFindings(inspectionFindings)
	const emailInspectionFindings = listedInspectionFindings.map(
		({
			id: inspectionFindingId,
			title,
			impact,
			filePath,
			symbolName,
			mechanism,
			startLine,
			endLine,
			lastSeenCommitSha,
		}) => ({
			id: inspectionFindingId,
			fixPromptUrl: toFixPromptUrl(appUrl, topic.id, inspectionFindingId),
			title,
			impact,
			filePath,
			symbolName,
			mechanism,
			permalink: toGitHubPermalink({
				githubOwner,
				githubName,
				commitSha: lastSeenCommitSha,
				filePath,
				startLine,
				endLine,
			}),
		}),
	)

	// the subject and the props that every recipient shares
	return {
		subject: toInspectionEmailSubject({ inspectionKind, githubName, counts }),
		sharedProps: {
			inspectionKind,
			topicName: topic.name,
			githubOwner,
			githubName,
			commitSha,
			commitSubject: commitSubject ?? undefined,
			counts,
			coverage,
			inspectionFindings: emailInspectionFindings,
			podcastEpisodeTitle: podcastEpisode?.title,
			podcastEpisodeDescription: podcastEpisode?.description ?? undefined,
			podcastEpisodeUrl,
			podcastEpisodeCoverUrl: podcastEpisode ? toEmailPodcastCoverUrl(podcastEpisode, topic) : undefined,
			appUrl,
			topicUrl,
		},
	}
}

// Keep a link for every finding while naming only the first five.
export const RESTRICTED_EMAIL_TITLE_LIMIT = 5

/**
 * Builds a restricted report from finding titles or the original selection on a retry.
 */
export function toRestrictedInspectionEmailProps(
	{ topic, podcastEpisode, coverage }: Pick<ToInspectionEmailPropsOptions, "topic" | "podcastEpisode" | "coverage">,
	inspectionFindings: { id?: string; title: string | null }[],
): { subject: string; sharedProps: RestrictedInspectionEmailProps } {
	// a repository name can occur in either slug, so only use the Topic id and a neutral episode slug
	const appUrl = appBaseUrl()
	const episodeLinkTopic = { id: topic.id, name: "inspection" }
	const findingTitles = inspectionFindings.map(({ title }, index) =>
		index < RESTRICTED_EMAIL_TITLE_LIMIT && title?.trim() ? title : `Fix Prompt ${index + 1}`,
	)
	const fixPromptUrls = inspectionFindings.map(({ id: inspectionFindingId }) =>
		toFixPromptUrl(appUrl, topic.id, inspectionFindingId),
	)
	return {
		subject: "Health Code inspection",
		sharedProps: {
			findingTitles,
			fixPromptUrls,
			coverage,
			appUrl,
			topicUrl: appUrl ? `${appUrl}/topics/${topic.id}` : undefined,
			podcastEpisodeTitle: podcastEpisode?.title,
			podcastEpisodeCoverUrl: podcastEpisode ? toEmailPodcastCoverUrl(podcastEpisode, topic) : undefined,
			podcastEpisodeUrl:
				appUrl && podcastEpisode
					? `${appUrl}${toPodcastEpisodePath(episodeLinkTopic, podcastEpisode)}`
					: appUrl
						? `${appUrl}/topics/${topic.id}#${PODCAST_ANCHOR_ID}`
						: undefined,
		},
	}
}

// the recipient, the Topic their unsubscribe link names, and the email's subject and shared props
type ToInspectionMessageOptions = {
	recipient: Pick<Recipient, "userId" | "email">
	topicId: string
	subject: string
	sharedProps: InspectionEmailProps | RestrictedInspectionEmailProps
}

/**
 * Renders one recipient's inspection email, with their own signed unsubscribe link and one-click headers.
 */
export async function toInspectionMessage({
	recipient,
	topicId,
	subject,
	sharedProps,
}: ToInspectionMessageOptions): Promise<EmailMessage> {
	// the recipient's unsubscribe link for the Topic, the same one a topic scan email has
	const appUrl = appBaseUrl()
	const unsubscribeUrl = appUrl ? await toUnsubscribeUrl(appUrl, { userId: recipient.userId, topicId }) : undefined

	// the HTML and its plain-text version, rendered from the same props
	const emailProps = { ...sharedProps, unsubscribeUrl }
	return {
		to: recipient.email,
		subject,
		emailContent: await renderInspectionEmail(emailProps),
		plainTextContent: await renderInspectionEmailText(emailProps),
		emailKind: "inspection",
		headers: unsubscribeUrl ? toUnsubscribeHeaders(unsubscribeUrl) : undefined,
	}
}

// what an Inspection Finding's place in chapter order reads
export type ChapterOrderInspectionFinding = Pick<EmailInspectionFindingRow, "impact" | "status" | "severityRank">

/**
 * Returns the Inspection Findings that the comparison left open or reopened, in chapter order. Severity ranks
 * come first, from 1, then the unranked ones by impact. Unranked Inspection Findings of one impact keep their given
 * order.
 */
export function toChapterOrderedInspectionFindings<InspectionFindingRow extends ChapterOrderInspectionFinding>(
	inspectionFindings: InspectionFindingRow[],
): InspectionFindingRow[] {
	const chapterInspectionFindings = inspectionFindings.filter(
		(inspectionFinding) => inspectionFinding.status === "open" || inspectionFinding.status === "reopened",
	)
	return chapterInspectionFindings.toSorted(
		(first, second) =>
			toRankKey(first) - toRankKey(second) ||
			inspectionFindingImpacts.indexOf(first.impact) - inspectionFindingImpacts.indexOf(second.impact),
	)
}

// Place unranked findings after all ranked findings.
function toRankKey(inspectionFinding: ChapterOrderInspectionFinding): number {
	return inspectionFinding.severityRank ?? Number.MAX_SAFE_INTEGER
}
