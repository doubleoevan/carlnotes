// the topic-scan email: a designed, deliverable summary of a scheduled Scan's new Findings.
// authored as a react-email template, so it can be previewed with `bun run dev:email` and rendered to html at send time
import { PODCAST_NAME, toPodcastEpisodeName } from "@carlnotes/contracts/podcastEpisodes"
import { emailColors, toEmailFontSize } from "@carlnotes/nightshift/email"
import { Img, Link, Section, Text } from "@react-email/components"
import { render } from "@react-email/render"
import Markdown from "markdown-to-jsx"
import type { CSSProperties, ReactElement, ReactNode } from "react"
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

// the urls a recap may link to: this email's own Finding urls
export type AllowedNoteUrls = ReadonlySet<string>

// a new Finding as the email lists it, and the full set of props that the template renders from. the line under a
// Finding's title is its subtitle, or its url's domain if it has none
export type TopicScanEmailFinding = {
	title: string | null
	url: string
	relevanceExplanation: string
	subtitle?: string
}
export type TopicScanEmailProps = {
	topicName: string
	// how many new Findings this scan surfaced. the summary line and the inbox preheader are both written from it
	findingCount: number
	findings: TopicScanEmailFinding[]
	// Carl's recap of this scan as plain text, omitted when the scan never wrote one
	scanSummary?: string
	// the urls the recap may link: the Topic's own Findings, which is a wider set than this scan's new ones
	// because the recap is written before the Topic is trimmed to its result limit. anything else stays plain text
	allowedSummaryUrls?: string[]
	// the app's home and this topic's page. both omitted when the app base url isn't configured, and the labels render as plain text
	appUrl?: string
	topicUrl?: string
	// the recipient's signed one-click unsubscribe link, omitted when the app base url isn't configured
	unsubscribeUrl?: string
	// this scan's podcast episode, omitted if the scan has no podcast episode to show
	podcastEpisode?: TopicScanEmailPodcastEpisode
	// the recipient's Topic Dashboard, on the first topic scan email they get in a UTC month and omitted after it
	topicDashboardUrl?: string
}

// the podcast episode of the Scan as the email shows it. the cover url is at email width
// podcastName is the name of the podcast for the Topic's kind, PODCAST_NAME by default
export type TopicScanEmailPodcastEpisode = {
	title: string
	podcastName?: string
	description?: string
	url?: string
	coverUrl?: string
}

// the template. a header, a one-line summary, spaced Finding cards, and a plain footer
export default function TopicScanEmail({
	topicName,
	findingCount,
	findings,
	scanSummary,
	allowedSummaryUrls,
	appUrl,
	topicUrl,
	unsubscribeUrl,
	podcastEpisode,
	topicDashboardUrl,
}: TopicScanEmailProps): ReactElement {
	// the summary line up to the topic name, shown in the preheader and the intro
	const summaryLeadText = summaryLead({ findingCount, podcastEpisode })
	return (
		// the inbox preheader is the same sentence as the summary line, without the link
		<EmailShell preview={`${summaryLeadText}${topicName}.${closingNote(findingCount)}`} appUrl={appUrl}>
			{/* the topic heading, then Carl's one-line summary with the topic name linking to its page */}
			<EmailIntro heading={`Notes on ${topicName}`}>
				{summaryLeadText}
				<LinkOrText href={topicUrl} style={summaryLink}>
					{topicName}
				</LinkOrText>
				.{closingNote(findingCount)}
			</EmailIntro>

			{/* the podcast episode, the recap, and the findings */}
			<PodcastEpisodeSection podcastEpisode={podcastEpisode} />
			<ScanSummarySection
				scanSummary={scanSummary}
				allowedUrls={new Set(allowedSummaryUrls ?? findings.map((finding) => finding.url))}
			/>
			<FindingCards findings={findings} />

			{/* the month's one line to the recipient's Topic Dashboard */}
			{topicDashboardUrl && (
				<Text style={topicDashboardLine}>
					{"Carl tallied the month's numbers. See how your topics are doing in "}
					<Link href={topicDashboardUrl} style={summaryLink}>
						Topic Specials
					</Link>
					{"."}
				</Text>
			)}

			{/* the footer with the one-click unsubscribe link */}
			<EmailFooter unsubscribeUrl={unsubscribeUrl}>
				{"You're receiving this because you follow "}
				<LinkOrText href={topicUrl} style={footerBrandLink}>
					{topicName}
				</LinkOrText>
				{" on "}
				<LinkOrText href={appUrl} style={footerBrandLink}>
					CarlNotes
				</LinkOrText>
				{"."}
			</EmailFooter>
		</EmailShell>
	)
}

/**
 * AI recap of a scan, rendered above the findings.
 * It renders through the sanitized Markdown subset: formatting survives, but a link only works when it cites
 * one of this email's own Finding urls — everything else renders as inert text.
 */
export function ScanSummarySection({
	scanSummary,
	allowedUrls,
}: {
	scanSummary?: string
	allowedUrls?: AllowedNoteUrls
}): ReactElement | null {
	// a scan that failed to summarize is sent without the block instead of an empty one
	if (!scanSummary) {
		return null
	}
	return (
		<Section style={summaryCard}>
			<Text style={summaryLabel}>{"Carl's notes"}</Text>
			<Markdown options={toSummaryMarkdownOptions(allowedUrls)}>{scanSummary}</Markdown>
		</Section>
	)
}

/**
 * Renders the scan's podcast episode section, with its heading, its linked title and cover, and its description.
 */
export function PodcastEpisodeSection({
	podcastEpisode,
}: {
	podcastEpisode?: TopicScanEmailPodcastEpisode
}): ReactElement | null {
	// a scan with no podcast episode is sent without the section
	if (!podcastEpisode) {
		return null
	}
	return (
		<Section style={summaryCard}>
			{/* the heading and the title line */}
			<Text style={summaryLabel}>{`${podcastEpisode.podcastName ?? PODCAST_NAME} with Carl and Vienna`}</Text>
			<Text style={podcastEpisodeTitleLine}>
				{"Today's episode: "}
				<LinkOrText href={podcastEpisode.url} style={summaryLink}>
					{podcastEpisode.title}
				</LinkOrText>
			</Text>

			{/* the cover, linked to the podcast episode */}
			{podcastEpisode.coverUrl && podcastEpisode.url ? (
				<Link href={podcastEpisode.url} style={podcastEpisodeCoverLink}>
					<Img
						src={podcastEpisode.coverUrl}
						width="600"
						alt={`Cover of ${podcastEpisode.title}`}
						style={podcastEpisodeCover}
					/>
				</Link>
			) : null}

			{/* the description under its heading, if the podcast episode has a description */}
			{podcastEpisode.description ? (
				<>
					<Text style={podcastEpisodeSummaryLabel}>Episode summary</Text>
					<Text style={podcastEpisodeDescriptionText}>{podcastEpisode.description}</Text>
				</>
			) : null}
		</Section>
	)
}

// a finding link in a note. it renders as an anchor only for this email's own Finding urls,
// and otherwise prints its label and destination as plain text
function FindingLink({
	children,
	href,
	allowedUrls,
}: {
	children?: ReactNode
	href?: string
	allowedUrls?: AllowedNoteUrls
}): ReactElement {
	// an allowed url renders as a link
	if (href && allowedUrls?.has(href)) {
		return (
			<Link href={href} style={summaryLink}>
				{children}
			</Link>
		)
	}

	// anything else prints its label and destination as plain text
	// markdown-to-jsx hands the label over as a one-string array, but a bare string reads the same way here
	const [firstChild] = Array.isArray(children) ? children : [children]
	const label = typeof firstChild === "string" ? firstChild : null
	return (
		<span>
			{children}
			{href && href !== label ? ` (${href})` : ""}
		</span>
	)
}

/**
 * One card per new Finding, numbered by the rank the caller's query already sorted them in.
 */
export function FindingCards({ findings }: { findings: TopicScanEmailFinding[] }): ReactElement {
	return (
		<Section>
			{findings.map((finding, index) => (
				<Section key={finding.url} style={card}>
					<Link href={finding.url} style={cardTitle}>
						<span style={cardNumber}>{index + 1}. </span>
						{finding.title ?? finding.url}
					</Link>
					{/* link the domain instead of leaving it as text, which a mail client would link to its front page */}
					<Text style={cardHost}>
						<Link href={finding.url} style={cardHostLink}>
							{finding.subtitle ?? hostOf(finding.url)}
						</Link>
					</Text>
					{finding.relevanceExplanation ? <Text style={cardNote}>{finding.relevanceExplanation}</Text> : null}
				</Section>
			))}
		</Section>
	)
}

// sample data the `dev:email` preview renders, so the template shows real-looking content while you design
TopicScanEmail.PreviewProps = {
	topicName: "LLM tooling",
	findingCount: 3,
	findings: [
		{
			title: "Things I've learned building LLM apps",
			url: "https://simonwillison.net/2026/Jan/12/building-with-llms/",
			relevanceExplanation:
				"A practical retrospective on shipping LLM features — prompt versioning, eval harnesses, and cost controls — arguing embeddings-based retrieval beats fine-tuning for most apps.",
		},
		{
			title: "Structured output is finally reliable",
			url: "https://simonwillison.net/2026/Jan/9/structured-output/",
			relevanceExplanation:
				"Benchmarks the new JSON-schema output modes across Claude and GPT with near-total schema adherence, relevant to the retrieval and agents angle.",
		},
		{
			title: null,
			url: "https://simonwillison.net/2026/Jan/5/embeddings/",
			relevanceExplanation: "A deep dive on embedding models and the dimensionality trade-offs behind them.",
		},
	],
	scanSummary:
		"Structured output finally landed, and the eval tooling caught up with it.\n\n**The numbers:** $0.04 spent, 1 near-duplicate filtered, 20 read and 3 kept.\n\nWhat earned their spots: Simon's retrospective is the practical one — prompt versioning and cost controls you can copy today. The structured-output benchmarks matter because they close the loop on schema adherence, which is what made the old parsing workarounds necessary.\n\nFindings:\n\n- [Building software on top of Large Language Models](https://simonwillison.net/2026/Jan/12/building-with-llms/)",
	appUrl: "https://carlnotes.example.com",
	topicUrl: "https://carlnotes.example.com/topics/preview-topic",
	unsubscribeUrl: "https://carlnotes.example.com/api/unsubscribe?token=preview",
	podcastEpisode: {
		title: "Structured output grows up, and the evals follow",
		description:
			"Carl and Vienna talk about structured output that finally holds its schema, and the evals that check it.",
		url: "https://carlnotes.example.com/topics/preview-topic?episode=preview-episode",
		coverUrl: "https://carlnotes.example.com/api/podcast-covers/episode/preview-episode/preview-key-600.jpg",
	},
	topicDashboardUrl: "https://carlnotes.example.com/profiles/preview-user/specials/topics",
} satisfies TopicScanEmailProps

// render the template to an HTML string for sending. the worker calls this at send-email time
export function renderTopicScanEmail(props: TopicScanEmailProps): Promise<string> {
	return render(<TopicScanEmail {...props} />)
}

// the same email message as text, sent with the HTML. a message with no text part reads as machine-generated and goes to a spam filter.
// also, some clients and screen readers show this instead of HTML
export function renderTopicScanEmailText(props: TopicScanEmailProps): Promise<string> {
	return render(<TopicScanEmail {...props} />, { plainText: true })
}

// summary line up to the topic name that closes it. the visible line links that name, the preheader does not.
// with findings and a podcast episode, the line names the podcast episode too
function summaryLead({
	findingCount,
	podcastEpisode,
}: Pick<TopicScanEmailProps, "findingCount" | "podcastEpisode">): string {
	if (findingCount === 0) {
		return "Carl brewed a fresh pot and found nothing new worth your time on "
	}
	// count the findings, and name the podcast episode if there is one
	const noun = findingCount === 1 ? "finding" : "findings"
	return `Carl brewed a fresh pot of ${findingCount} new ${noun} worth your time${toPodcastEpisodeNote(podcastEpisode)} on `
}

/**
 * Returns the end of a Scan email's first line, which names the new podcast episode, or an empty string without one.
 */
export function toPodcastEpisodeNote(podcastEpisode?: TopicScanEmailPodcastEpisode): string {
	return podcastEpisode ? ` and a new ${toPodcastEpisodeName(podcastEpisode.podcastName ?? PODCAST_NAME)}` : ""
}

// a scan that came up empty gets Carl's aside in his own voice, so an empty email still reads as intentional
function closingNote(findingCount: number): string {
	return findingCount === 0 ? " Carl has high standards." : ""
}

// the root domain of a url for the muted line under each title, falling back to the url itself
function hostOf(url: string): string {
	try {
		return new URL(url).hostname.replace(/^www\./, "")
	} catch {
		return url
	}
}

// the block for the recap and the podcast episode.
// it is tinted a shade warmer than the finding cards so it reads as Carl's voice instead of another link
export const summaryCard: CSSProperties = {
	backgroundColor: emailColors.secondary,
	border: `1px solid ${emailColors.muted}`,
	borderRadius: "10px",
	marginTop: "16px",
	padding: "14px 16px",
}
export const summaryLabel: CSSProperties = {
	color: emailColors.mutedForeground,
	fontSize: toEmailFontSize("caption"),
	letterSpacing: "0.06em",
	margin: "0 0 6px",
	textTransform: "uppercase",
}
const summaryBody: CSSProperties = { ...bodyText, margin: "6px 0" }
const topicDashboardLine: CSSProperties = { ...bodyText, margin: "24px 0 0" }
// the model picks its own heading levels, so every one is pinned to the same compact inline-styled scale
const summaryHeading: CSSProperties = {
	color: emailColors.foreground,
	fontSize: toEmailFontSize("bodyLarge"),
	fontWeight: 700,
	margin: "10px 0 4px",
}
function toSummaryMarkdownOptions(allowedUrls?: AllowedNoteUrls) {
	return {
		disableParsingRawHTML: true,
		overrides: {
			h1: { props: { style: summaryHeading } },
			h2: { props: { style: summaryHeading } },
			h3: { props: { style: summaryHeading } },
			h4: { props: { style: summaryHeading } },
			p: { props: { style: summaryBody } },
			ul: { props: { style: { ...summaryBody, paddingLeft: "18px" } } },
			ol: { props: { style: { ...summaryBody, paddingLeft: "18px" } } },
			li: { props: { style: { margin: "2px 0" } } },
			strong: { props: { style: { color: emailColors.foreground, fontWeight: 600 } } },
			a: { component: FindingLink, props: { allowedUrls } },
			img: { component: (): null => null },
		},
	}
}
// the podcast episode's title line, the description's heading and text, and the cover with its link, which takes the
// link color in place of react-email's default.
// the cover fills the section's width up to the 600 pixels that the cover is served at
const podcastEpisodeTitleLine: CSSProperties = { ...bodyLargeText, margin: "0 0 10px" }
const podcastEpisodeSummaryLabel: CSSProperties = { ...summaryLabel, margin: "14px 0 6px" }
const podcastEpisodeDescriptionText: CSSProperties = { ...bodyText, margin: "0" }
const podcastEpisodeCover: CSSProperties = { borderRadius: "8px", display: "block", height: "auto", width: "100%" }
const podcastEpisodeCoverLink: CSSProperties = { color: emailColors.link }
const card: CSSProperties = {
	backgroundColor: emailColors.card,
	border: `1px solid ${emailColors.secondary}`,
	borderRadius: "10px",
	marginTop: "12px",
	padding: "14px 16px",
}
const cardTitle: CSSProperties = {
	color: emailColors.link,
	fontSize: toEmailFontSize("bodyLarge"),
	fontWeight: 600,
	textDecoration: "none",
}
// the same muted tone as cardHost, so the rank reads as a label instead of part of the link itself
const cardNumber: CSSProperties = { color: emailColors.mutedForeground, fontWeight: 400 }
const cardHost: CSSProperties = {
	color: emailColors.mutedForeground,
	fontSize: toEmailFontSize("caption"),
	margin: "2px 0 0",
}
const cardHostLink: CSSProperties = { color: emailColors.mutedForeground, textDecoration: "none" }
const cardNote: CSSProperties = { ...bodyText, margin: "8px 0 0" }
