// what an Inspection's email says: the subject and the props every recipient renders from, with the first three
// Inspection Findings in chapter order and the podcast episode's page, and one recipient's rendered message with their
// own unsubscribe link and headers

import {
	type InspectionFinding,
	type InspectionFindingCounts,
	inspectionFindingImpacts,
} from "@carlnotes/contracts/inspections"
import { toPodcastEpisodePath, toTopicPath } from "@carlnotes/contracts/seo"
import type { EmailMessage } from "@carlnotes/emails/email"
import {
	type InspectionEmailProps,
	renderInspectionEmail,
	renderInspectionEmailText,
	toInspectionEmailSubject,
} from "@carlnotes/emails/inspection-email"
import { toUnsubscribeHeaders, toUnsubscribeUrl } from "@carlnotes/emails/unsubscribe"
import { appBaseUrl } from "@carlnotes/server/appUrl"
import type { Recipient } from "../scanEmailContent"

// how many Inspection Findings the email lists
const LISTED_FINDING_COUNT = 3

// an Inspection Finding as the comparison and the ranking left it, with the fields its chapter order and the email read
export type InspectionEmailFindingRow = Pick<
	InspectionFinding,
	"impact" | "status" | "filePath" | "symbolName" | "mechanism"
> & { severityRank: number | null }

// the Topic, the repository and the pinned commit, the comparison's counts and findings, and the published podcast
// episode
export type ToInspectionEmailPropsOptions = {
	topic: { id: string; name: string }
	inspectionKind: InspectionEmailProps["inspectionKind"]
	githubOwner: string
	githubName: string
	commitSha: string
	// the comparison's counts, and the Topic's Inspection Findings as it left them
	counts: InspectionFindingCounts
	findings: InspectionEmailFindingRow[]
	podcastEpisode: { title: string; season: number; episodeNumber: number }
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
	counts,
	findings,
	podcastEpisode,
}: ToInspectionEmailPropsOptions): { subject: string; sharedProps: InspectionEmailProps } {
	// the links back into the app, all undefined if no app base url is configured
	const appUrl = appBaseUrl()
	const topicUrl = appUrl ? `${appUrl}${toTopicPath(topic)}` : undefined
	const podcastEpisodeUrl = appUrl ? `${appUrl}${toPodcastEpisodePath(topic, podcastEpisode)}` : undefined

	// the first Inspection Findings in chapter order, with the fields the email shows
	const listedFindings = toChapterOrderedFindings(findings).slice(0, LISTED_FINDING_COUNT)
	const emailFindings = listedFindings.map(({ impact, filePath, symbolName, mechanism }) => ({
		impact,
		filePath,
		symbolName,
		mechanism,
	}))
	return {
		subject: toInspectionEmailSubject({ inspectionKind, githubOwner, githubName, counts }),
		sharedProps: {
			inspectionKind,
			topicName: topic.name,
			githubOwner,
			githubName,
			commitSha,
			counts,
			findings: emailFindings,
			podcastEpisodeTitle: podcastEpisode.title,
			podcastEpisodeUrl,
			appUrl,
			topicUrl,
		},
	}
}

// the recipient, the Topic their unsubscribe link names, and the email's subject and shared props
type ToInspectionMessageOptions = {
	recipient: Pick<Recipient, "userId" | "email">
	topicId: string
	subject: string
	sharedProps: InspectionEmailProps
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

// what a finding's place in chapter order reads
export type ChapterOrderFinding = Pick<InspectionEmailFindingRow, "impact" | "status" | "severityRank">

/**
 * Returns the findings the comparison left open or reopened in chapter order: Carl's severity ranks, 1 first, then
 * the unranked ones by impact. Unranked findings of one impact keep their given order.
 */
export function toChapterOrderedFindings<Finding extends ChapterOrderFinding>(findings: Finding[]): Finding[] {
	const chapterFindings = findings.filter((finding) => finding.status === "open" || finding.status === "reopened")
	return chapterFindings.toSorted(
		(first, second) =>
			toRankKey(first) - toRankKey(second) ||
			inspectionFindingImpacts.indexOf(first.impact) - inspectionFindingImpacts.indexOf(second.impact),
	)
}

// a finding's rank, or a place after every rank if Carl did not rank it
function toRankKey(finding: ChapterOrderFinding): number {
	return finding.severityRank ?? Number.MAX_SAFE_INTEGER
}
