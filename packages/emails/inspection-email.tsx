// the inspection email: an Inspection's result to the subscribers of its Topic, sent once its podcast episode
// publishes. it names the repository and the commit, gives the nonzero counts, lists up to three Inspection Findings with
// their text unlinked, and links the podcast episode's page and no media
import type { InspectionKind } from "@carlnotes/contracts/enums"
import {
	INSPECTION_FINDING_IMPACT_LABELS,
	INSPECTION_KIND_NAMES,
	type InspectionFindingCounts,
	type InspectionFindingImpact,
	toInspectionFindingCountsText,
} from "@carlnotes/contracts/inspections"
import { emailColors, toEmailFontSize } from "@carlnotes/nightshift/email"
import { Section, Text } from "@react-email/components"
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
import { toUnlinkedText } from "./unlinkedText"

// an Inspection Finding as the email lists it. its text is the model's, written from the repository
type InspectionEmailFinding = {
	impact: InspectionFindingImpact
	filePath: string
	symbolName: string
	mechanism: string
}

// the props every recipient's copy renders from. the urls are omitted if the app base url isn't configured, and the
// unsubscribe url is the recipient's own
export type InspectionEmailProps = {
	inspectionKind: InspectionKind
	topicName: string
	githubOwner: string
	githubName: string
	commitSha: string
	counts: InspectionFindingCounts
	// the first three Inspection Findings in chapter order
	findings: InspectionEmailFinding[]
	podcastEpisodeTitle: string
	podcastEpisodeUrl?: string
	appUrl?: string
	topicUrl?: string
	unsubscribeUrl?: string
}

// the template. the heading, the counts, the findings, the podcast episode's link, and the footer with the unsubscribe
// link
export default function InspectionEmail(props: InspectionEmailProps): ReactElement {
	return (
		<EmailShell preview={toLeadText(props)} appUrl={props.appUrl}>
			{/* the heading, then the repository, the commit, and the counts */}
			<EmailIntro heading={toInspectionEmailHeading(props)}>{toLeadText(props)}</EmailIntro>

			{/* up to three Inspection Findings, each line unlinked and escaped */}
			{props.findings.map((finding, index) => (
				<Section key={`${finding.filePath}:${finding.symbolName}`} style={findingCard}>
					<Text style={findingTitle}>
						{`${index + 1}. ${toUnlinkedText(finding.symbolName)} in ${toUnlinkedText(finding.filePath)}`}
					</Text>
					<Text style={findingImpact}>{INSPECTION_FINDING_IMPACT_LABELS[finding.impact]}</Text>
					<Text style={findingMechanism}>{toUnlinkedText(finding.mechanism)}</Text>
				</Section>
			))}

			{/* the podcast episode's page */}
			<Text style={podcastEpisodeLine}>
				{`Carl and Vienna walk through ${INSPECTION_KIND_NAMES[props.inspectionKind].toLowerCase()} issues in `}
				<LinkOrText href={props.podcastEpisodeUrl} style={summaryLink}>
					{props.podcastEpisodeTitle}
				</LinkOrText>
				{"."}
			</Text>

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

// sample data the `dev:email` preview renders
InspectionEmail.PreviewProps = {
	inspectionKind: "performance",
	topicName: "acme/shop Performance",
	githubOwner: "acme",
	githubName: "shop",
	commitSha: "abc1234def5678",
	counts: { newCount: 1, fixedCount: 3, stillOpenCount: 2, reopenedCount: 0 },
	findings: [
		{
			impact: "high",
			filePath: "src/orders.ts",
			symbolName: "loadOrders",
			mechanism: "Each order loads its lines with its own query, so a page of 500 orders makes 501 queries.",
		},
		{
			impact: "medium",
			filePath: "src/search.ts",
			symbolName: "searchProducts",
			mechanism: "The product search reads every row and filters in memory, with no limit on the query.",
		},
	],
	podcastEpisodeTitle: "Five hundred queries for one page",
	podcastEpisodeUrl: "https://carlnotes.example.com/topics/preview-topic/episodes/2026/3",
	appUrl: "https://carlnotes.example.com",
	topicUrl: "https://carlnotes.example.com/topics/preview-topic",
	unsubscribeUrl: "https://carlnotes.example.com/api/unsubscribe?token=preview",
} satisfies InspectionEmailProps

/**
 * Renders the email to an HTML string for sending.
 */
export function renderInspectionEmail(props: InspectionEmailProps): Promise<string> {
	return render(<InspectionEmail {...props} />)
}

/**
 * Renders the same email as plain text, sent with the HTML.
 */
export function renderInspectionEmailText(props: InspectionEmailProps): Promise<string> {
	return render(<InspectionEmail {...props} />, { plainText: true })
}

// the heading and subject share the inspection kind and repository
function toInspectionEmailHeading(
	props: Pick<InspectionEmailProps, "inspectionKind" | "githubOwner" | "githubName">,
): string {
	return `Health Code ${INSPECTION_KIND_NAMES[props.inspectionKind]} Inspection of ${toRepositoryName(props)}`
}

/**
 * Returns the email's subject, which names the inspection kind, the repository as `owner/name`, and the new and
 * fixed counts.
 */
export function toInspectionEmailSubject(
	props: Pick<InspectionEmailProps, "inspectionKind" | "githubOwner" | "githubName" | "counts">,
): string {
	const { newCount, fixedCount } = props.counts
	const counts = toInspectionFindingCountsText({ newCount, fixedCount }, ", ")
	const subject = toInspectionEmailHeading(props)
	return counts ? `${subject}: ${counts}` : subject
}

// the repository and commit, followed by any nonzero counts
function toLeadText(props: InspectionEmailProps): string {
	const counts = toInspectionFindingCountsText(props.counts, ", ")
	const lead = `Carl checked ${toRepositoryName(props)} at commit ${props.commitSha.slice(0, 7)}.`
	return counts ? `${lead} Issues: ${counts}.` : lead
}

// the repository as `owner/name`
function toRepositoryName({
	githubOwner,
	githubName,
}: Pick<InspectionEmailProps, "githubOwner" | "githubName">): string {
	return `${githubOwner}/${githubName}`
}

// one Inspection Finding's card: its title line, its impact, and its mechanism
const findingCard: CSSProperties = {
	backgroundColor: emailColors.card,
	border: `1px solid ${emailColors.secondary}`,
	borderRadius: "10px",
	marginTop: "12px",
	padding: "14px 16px",
}
const findingTitle: CSSProperties = { ...bodyLargeText, fontWeight: 600, margin: "0" }
const findingImpact: CSSProperties = {
	color: emailColors.mutedForeground,
	fontSize: toEmailFontSize("caption"),
	margin: "2px 0 0",
}
const findingMechanism: CSSProperties = { ...bodyText, margin: "8px 0 0" }
// the line that links the podcast episode's page
const podcastEpisodeLine: CSSProperties = { ...bodyLargeText, margin: "20px 0 0" }
