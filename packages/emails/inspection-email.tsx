// the report email lists the worst issues, links each Fix Prompt, and links the report for the other issues
import type { InspectionKind } from "@carlnotes/contracts/enums"
import {
	INSPECTION_FINDING_IMPACT_LABELS,
	type InspectionFindingCounts,
	type InspectionFindingImpact,
	MODULE_SYMBOL_NAME,
	toInspectionFindingCountsText,
} from "@carlnotes/contracts/inspectionFindings"
import { INSPECTION_KIND_NAMES, INSPECTION_LOG_TITLE } from "@carlnotes/contracts/inspections"
import { FILM_ANCHOR_ID } from "@carlnotes/contracts/podcastEpisodes"
import { toNameListText } from "@carlnotes/contracts/text"
import { TOPIC_KIND_DEFINITIONS } from "@carlnotes/contracts/topicKinds"
import { toCapitalizedRepositoryName } from "@carlnotes/contracts/topics"
import { Link, Section, Text } from "@react-email/components"
import { render } from "@react-email/render"
import type { CSSProperties, ReactElement } from "react"
import {
	bodyLargeText,
	bodyText,
	EmailFooter,
	EmailIntro,
	EmailShell,
	footerBrandLink,
	LinkOrText,
	summaryLink,
} from "./emailShell"
import {
	FindingCards,
	PodcastEpisodeSection,
	summaryCard,
	summaryLabel,
	type TopicScanEmailFinding,
} from "./topic-scan-email"
import { toUnlinkedText } from "./unlinkedText"

// the most issues that one email lists, and the most bytes that their texts and links may take. Gmail cuts off an email
// after about 102 KB, and the unsubscribe link is at its end
const MAX_LISTED_ISSUES = 50
const MAX_LISTED_ISSUE_BYTES = 45_000

// an Inspection Finding as the email lists it, with its GitHub permalink. its text is the model's, written from the
// repository, and its title is null until a model writes one
type EmailInspectionFinding = {
	title: string | null
	impact: InspectionFindingImpact
	filePath: string
	symbolName: string
	mechanism: string
	permalink: string
	id?: string
	fixPromptUrl?: string
}

// the props that every recipient's copy renders from. the app urls are omitted if the app base url isn't configured, and
// the unsubscribe url is the recipient's own
export type InspectionEmailProps = {
	inspectionKind: InspectionKind
	topicName: string
	githubOwner: string
	githubName: string
	commitSha: string
	// the first line of the commit's message, omitted if GitHub did not return it
	commitSubject?: string
	coverage?: string[]
	counts: InspectionFindingCounts | null
	// the open Inspection Findings in chapter order
	inspectionFindings: EmailInspectionFinding[]
	podcastEpisodeTitle?: string
	podcastEpisodeDescription?: string
	podcastEpisodeUrl?: string
	// the podcast episode's cover at email width
	podcastEpisodeCoverUrl?: string
	appUrl?: string
	topicUrl?: string
	unsubscribeUrl?: string
}

// only explicitly permitted fields cross the delivery boundary for non-public repositories
export type RestrictedInspectionEmailProps = Pick<
	InspectionEmailProps,
	| "podcastEpisodeTitle"
	| "podcastEpisodeUrl"
	| "podcastEpisodeCoverUrl"
	| "topicUrl"
	| "appUrl"
	| "unsubscribeUrl"
	| "coverage"
> & { findingTitles: string[]; fixPromptUrls?: (string | undefined)[] }
type InspectionEmailReportProps = InspectionEmailProps | RestrictedInspectionEmailProps

const inspectionLogLinkText = `View all inspections in the ${INSPECTION_LOG_TITLE}`

// only public reports include counts, summaries and finding details
export default function InspectionEmail(props: InspectionEmailReportProps): ReactElement {
	const reportLinks = (
		<>
			<LinkOrText href={props.topicUrl} style={summaryLink}>
				{inspectionLogLinkText}
			</LinkOrText>
			{props.topicUrl && (
				<>
					{" · "}
					<LinkOrText href={props.podcastEpisodeUrl} style={summaryLink}>
						Episode
					</LinkOrText>
					{" · "}
					<LinkOrText href={`${props.topicUrl}#${FILM_ANCHOR_ID}`} style={summaryLink}>
						Film
					</LinkOrText>
				</>
			)}
			{props.coverage?.map((line) => (
				<span key={line}>
					<br />
					{line}
				</span>
			))}
		</>
	)
	if ("findingTitles" in props) {
		return (
			<EmailShell preview="Your Health Code inspection is ready." appUrl={props.appUrl}>
				<EmailIntro heading="Health Code inspection">{reportLinks}</EmailIntro>
				{props.podcastEpisodeTitle && (
					<PodcastEpisodeSection
						podcastEpisode={{
							podcastName: TOPIC_KIND_DEFINITIONS.inspection.podcastName,
							title: toUnlinkedText(props.podcastEpisodeTitle),
							url: props.podcastEpisodeUrl,
							coverUrl: props.podcastEpisodeCoverUrl,
						}}
					/>
				)}
				{props.findingTitles.slice(0, MAX_LISTED_ISSUES).map((title, index) => (
					<Text key={props.fixPromptUrls?.[index] ?? title} style={bodyText}>
						<LinkOrText href={props.fixPromptUrls?.[index]} style={summaryLink}>
							{toUnlinkedText(title)}
						</LinkOrText>
					</Text>
				))}
				<OtherIssuesLine issueCount={props.findingTitles.length - MAX_LISTED_ISSUES} topicUrl={props.topicUrl} />
				<EmailFooter unsubscribeUrl={props.unsubscribeUrl}>
					You’re receiving this because you follow this Topic on CarlNotes.
				</EmailFooter>
			</EmailShell>
		)
	}

	// the intro's text on each side of the Topic's name
	const leadText = props.counts ? toLeadText(props.counts) : "Carl published a partial report for "
	const closingCountsText = props.counts
		? toClosingCountsText(props.counts)
		: ". A comparison with the previous inspection was unavailable."
	const issueCards = toListedIssueCards(props.inspectionFindings)
	return (
		<EmailShell preview={`${leadText}${props.topicName}${closingCountsText}`} appUrl={props.appUrl}>
			{/* the heading, then the counts with the Topic's name linking to its page */}
			<EmailIntro heading={toInspectionEmailHeading(props)}>
				{leadText}
				<LinkOrText href={props.topicUrl} style={summaryLink}>
					{props.topicName}
				</LinkOrText>
				{closingCountsText} {reportLinks}
			</EmailIntro>

			{/* the podcast episode with its cover, the summary and the Inspection Findings */}
			{props.podcastEpisodeTitle && (
				<PodcastEpisodeSection
					podcastEpisode={{
						podcastName: TOPIC_KIND_DEFINITIONS.inspection.podcastName,
						title: props.podcastEpisodeTitle,
						description: props.podcastEpisodeDescription,
						url: props.podcastEpisodeUrl,
						coverUrl: props.podcastEpisodeCoverUrl,
					}}
				/>
			)}
			<InspectionSummarySection {...props} />
			<FindingCards findings={issueCards} />
			<OtherIssuesLine issueCount={props.inspectionFindings.length - issueCards.length} topicUrl={props.topicUrl} />

			{/* the podcast episode's page */}
			{props.podcastEpisodeTitle && (
				<Text style={lineAfterIssues}>
					{`Carl and Vienna walk through ${INSPECTION_KIND_NAMES[props.inspectionKind].toLowerCase()} issues in `}
					<LinkOrText href={props.podcastEpisodeUrl} style={summaryLink}>
						{props.podcastEpisodeTitle}
					</LinkOrText>
					{"."}
				</Text>
			)}

			{/* the footer with the one-click unsubscribe link */}
			<EmailFooter unsubscribeUrl={props.unsubscribeUrl}>
				{"You're receiving this because you follow "}
				<LinkOrText href={props.topicUrl} style={footerBrandLink}>
					{props.topicName}
				</LinkOrText>
				{" on "}
				<LinkOrText href={props.appUrl} style={footerBrandLink}>
					CarlNotes
				</LinkOrText>
				{"."}
			</EmailFooter>
		</EmailShell>
	)
}

// Keep the first issues that fit into one email. Count the escaped text, because HTML writes a quote with six bytes.
function toListedIssueCards(inspectionFindings: EmailInspectionFinding[]): TopicScanEmailFinding[] {
	let listedIssueBytes = 0
	const issueCards = inspectionFindings.slice(0, MAX_LISTED_ISSUES).map(toIssueCard)
	return issueCards.filter((issueCard) => {
		// a card links its url twice
		const cardText = Object.values(issueCard).join("") + issueCard.url
		listedIssueBytes += Buffer.byteLength(Bun.escapeHTML(cardText))
		return listedIssueBytes <= MAX_LISTED_ISSUE_BYTES
	})
}

// Show an issue by its title, or by its symbol or file until a model writes one.
function toIssueCard(inspectionFinding: EmailInspectionFinding): TopicScanEmailFinding {
	const { title, symbolName, filePath, impact, fixPromptUrl, permalink, mechanism } = inspectionFinding
	return {
		title: toUnlinkedText(title ?? (symbolName === MODULE_SYMBOL_NAME ? filePath : symbolName)),
		url: fixPromptUrl ?? permalink,
		subtitle: `${fixPromptUrl ? "Fix Prompt · " : ""}${filePath} · ${INSPECTION_FINDING_IMPACT_LABELS[impact]}`,
		relevanceExplanation: toUnlinkedText(mechanism),
	}
}

// Count the issues that the email leaves out, and link the report that lists them all.
function OtherIssuesLine({ issueCount, topicUrl }: { issueCount: number; topicUrl?: string }): ReactElement | null {
	return issueCount > 0 ? (
		<Text style={lineAfterIssues}>
			{`${issueCount.toLocaleString("en-US")} more ${issueCount === 1 ? "issue is" : "issues are"} in the `}
			<LinkOrText href={topicUrl} style={summaryLink}>
				report
			</LinkOrText>
			{"."}
		</Text>
	) : null
}

// Link the repository and commit on GitHub while leaving the subject as plain text.
function InspectionSummarySection({
	githubOwner,
	githubName,
	commitSha,
	commitSubject,
}: InspectionEmailProps): ReactElement {
	const githubRepositoryUrl = `https://github.com/${githubOwner}/${githubName}`
	return (
		<Section style={summaryCard}>
			<Text style={summaryLabel}>{"Carl's notes"}</Text>
			<Text style={summaryLine}>
				{"Carl inspected "}
				<Link href={githubRepositoryUrl} style={summaryLink}>
					{toCapitalizedRepositoryName(githubName)}
				</Link>
				{" at commit "}
				<Link href={`${githubRepositoryUrl}/commit/${commitSha}`} style={summaryLink}>
					{commitSha.slice(0, 7)}
				</Link>
				{commitSubject ? `: ${toUnlinkedText(commitSubject)}` : "."}
			</Text>
		</Section>
	)
}

// sample data the `dev:email` preview renders
InspectionEmail.PreviewProps = {
	inspectionKind: "performance",
	topicName: "Carlnotes Performance inspection",
	githubOwner: "doubleoevan",
	githubName: "carlnotes",
	commitSha: "d68c6d2f6f1ed58098915f82b55ae54c039477eb",
	commitSubject: "docs: show fixed issues in the Health Code release",
	counts: { newCount: 11, fixedCount: 38, stillOpenCount: 10, reopenedCount: 0 },
	inspectionFindings: [
		{
			title: "Topic page loads every podcast episode row",
			impact: "high",
			filePath: "apps/api/podcast/podcastEpisodeRows.ts",
			symbolName: "loadPublishedAndNewestPodcastEpisodeRows",
			mechanism:
				"Every topic page read selects, with no limit, all full episode rows of the latest season plus every episode that ever got a ready film, so the rows grow for the Topic's life.",
			permalink:
				"https://github.com/doubleoevan/carlnotes/blob/d68c6d2f6f1ed58098915f82b55ae54c039477eb/apps/api/podcast/podcastEpisodeRows.ts#L314-L328",
		},
		{
			title: "Topic page loads every scan ever recorded",
			impact: "high",
			filePath: "apps/api/topic/topicScanRows.ts",
			symbolName: "toTopicScanRowsQuery",
			mechanism:
				"When no scans page is passed, the query selects every scan row of the topic with no limit, and a scheduled topic adds a scan on every run.",
			permalink:
				"https://github.com/doubleoevan/carlnotes/blob/b9b3b8fc29304a49d360601053b0666f39e129c4/apps/api/topic/topicScanRows.ts#L193-L207",
		},
		{
			title: null,
			impact: "high",
			filePath: "apps/api/chat/chatTurns.ts",
			symbolName: "loadChatTurns",
			mechanism:
				"Without the paged query, loadChatTurns selects every stored turn of the conversation with no limit, then decrypts each question, answer, and tool call.",
			permalink:
				"https://github.com/doubleoevan/carlnotes/blob/d68c6d2f6f1ed58098915f82b55ae54c039477eb/apps/api/chat/chatTurns.ts#L172-L186",
		},
		{
			title: "Topic feed loads every followed topic",
			impact: "high",
			filePath: "apps/api/topic/feeds.ts",
			symbolName: "buildTopicFeeds",
			mechanism:
				"The topic feed selects every topic a signed-in user follows with no limit, then reads findings, sources, and scans for all of them.",
			permalink:
				"https://github.com/doubleoevan/carlnotes/blob/b9b3b8fc29304a49d360601053b0666f39e129c4/apps/api/topic/feeds.ts#L150-L164",
		},
		{
			title: "Chat reads every topic per reply",
			impact: "high",
			filePath: "packages/pipeline/chat/retrieveTeam.ts",
			symbolName: "retrieveTeamChatContext",
			mechanism:
				"Every team chat reply reads all topics the team owns or shares with full prompts, then every ready source of those topics, with no limit.",
			permalink:
				"https://github.com/doubleoevan/carlnotes/blob/d68c6d2f6f1ed58098915f82b55ae54c039477eb/packages/pipeline/chat/retrieveTeam.ts#L32-L46",
		},
	],
	podcastEpisodeTitle: "Topic Pages Load Every Episode and Every Scan",
	podcastEpisodeDescription:
		"Carl and Vienna talk about topic pages that load every episode and chat reads that decrypt whole conversations.",
	podcastEpisodeUrl:
		"https://carlnotes.com/topics/157298c3-0f85-4acf-9ca0-b667da96f24d/carlnotes-performance-inspection/episodes/2026/2",
	podcastEpisodeCoverUrl:
		"https://carlnotes.com/api/podcast-covers/episode/32cccf8e-2813-461b-8423-13e90760a198/f0f6313683c6b19c098590d4fc77b36a-600.jpg",
	appUrl: "https://carlnotes.com",
	topicUrl: "https://carlnotes.com/topics/157298c3-0f85-4acf-9ca0-b667da96f24d/carlnotes-performance-inspection",
	unsubscribeUrl: "https://carlnotes.com/api/unsubscribe?token=preview",
} satisfies InspectionEmailProps

/**
 * Renders the email to an HTML string for sending.
 */
export function renderInspectionEmail(props: InspectionEmailReportProps): Promise<string> {
	return render(<InspectionEmail {...props} />)
}

/**
 * Renders the same email as plain text, sent with the HTML.
 */
export function renderInspectionEmailText(props: InspectionEmailReportProps): Promise<string> {
	return render(<InspectionEmail {...props} />, { plainText: true })
}

// the heading and subject share the inspection kind and the repository's name as capitalized words
function toInspectionEmailHeading(props: Pick<InspectionEmailProps, "inspectionKind" | "githubName">): string {
	return `Health Code ${INSPECTION_KIND_NAMES[props.inspectionKind]} Inspection of ${toCapitalizedRepositoryName(props.githubName)}`
}

/**
 * Returns the email's subject, which names the inspection kind, the repository's name, and the new and fixed
 * counts.
 */
export function toInspectionEmailSubject(
	props: Pick<InspectionEmailProps, "inspectionKind" | "githubName" | "counts">,
): string {
	if (!props.counts) {
		return toInspectionEmailHeading(props)
	}
	const { newCount, fixedCount } = props.counts
	const counts = toInspectionFindingCountsText({ newCount, fixedCount }, ", ")
	const subject = toInspectionEmailHeading(props)
	return counts ? `${subject}: ${counts}` : subject
}

// Share the lead between the linked introduction and the plain preheader.
function toLeadText({ newCount }: InspectionFindingCounts): string {
	const newCountText = newCount === 0 ? "nothing new" : `${newCount} new ${newCount === 1 ? "issue" : "issues"}`
	return `Carl's inspection found ${newCountText} worth your time on `
}

// the intro's text after the Topic's name, as " with 2 still open, 1 reopened and 3 fixed." or "." with none
function toClosingCountsText({ stillOpenCount, reopenedCount, fixedCount }: InspectionFindingCounts): string {
	const countTexts = [
		stillOpenCount && `${stillOpenCount} still open`,
		reopenedCount && `${reopenedCount} reopened`,
		fixedCount && `${fixedCount} fixed`,
	].filter((countText) => typeof countText === "string")
	return countTexts.length > 0 ? ` with ${toNameListText(countTexts)}.` : "."
}

// Style the summary and the lines after the issues.
const summaryLine: CSSProperties = { ...bodyText, margin: "0" }
const lineAfterIssues: CSSProperties = { ...bodyLargeText, margin: "20px 0 0" }
