// Explain GitHub access changes, pauses and skipped Inspections to the owner.

import type { InspectionProviderPause } from "@carlnotes/contracts/inspectionProviders"
import {
	INSPECTION_SIZE_LIMIT_BYTES,
	type InspectionPauseReason,
	toMegabyteText,
} from "@carlnotes/contracts/inspections"
import { Text } from "@react-email/components"
import { render } from "@react-email/render"
import type { CSSProperties, ReactElement } from "react"
import { bodyLargeText, EmailFooter, EmailIntro, EmailShell, LinkOrText, summaryLink } from "./emailShell"

// Keep size and provider details specific to the notice that needs them.
export type InspectionNotice =
	| { noticeKind: Exclude<InspectionPauseReason, "oversized"> }
	| { noticeKind: "oversized"; hasModulePaths: boolean; inspectableBytes: number }
	| { noticeKind: "moved" | "removed" | "lost" | "private" | "deleted" }
	| { noticeKind: "budgetSkipped" }
	| { noticeKind: "fullRead" }
	| { noticeKind: "providerPaused"; reason: InspectionProviderPause; platform?: boolean }

// the repository as `owner/name`, the Topic's page, and the notice. the url is omitted if the app base url isn't
// configured
export type InspectionNoticeEmailProps = {
	githubOwner: string
	githubName: string
	topicUrl?: string
	notice: InspectionNotice
}

// the template. the heading, what happened to the repository, the one link to the Topic's page, and a footer
export default function InspectionNoticeEmail(props: InspectionNoticeEmailProps): ReactElement {
	const noticeText = toNoticeText(props)
	return (
		<EmailShell preview={noticeText}>
			{/* the heading, then what happened and what the owner can do */}
			<EmailIntro heading={toHeading(props.notice)}>{noticeText}</EmailIntro>

			{/* the one link, to the Topic's page */}
			<Text style={topicLinkLine}>
				<LinkOrText href={props.topicUrl} style={summaryLink}>
					Open the Health Code Inspection
				</LinkOrText>
			</Text>

			{/* no unsubscribe link. this email reports on a Topic the owner runs */}
			<EmailFooter>
				{["providerPaused", "lost", "private", "deleted", "removed"].includes(props.notice.noticeKind)
					? "You're receiving this because you own this Health Code Inspection on CarlNotes."
					: `You're receiving this because you own the Health Code Inspection of ${toRepositoryName(props)} on CarlNotes.`}
			</EmailFooter>
		</EmailShell>
	)
}

// sample data the `dev:email` preview renders
InspectionNoticeEmail.PreviewProps = {
	githubOwner: "acme",
	githubName: "shop",
	topicUrl: "https://carlnotes.example.com/topics/preview-topic",
	notice: { noticeKind: "oversized", hasModulePaths: true, inspectableBytes: 41_200_000 },
} satisfies InspectionNoticeEmailProps

/**
 * Renders the notice to an HTML string for sending.
 */
export function renderInspectionNoticeEmail(props: InspectionNoticeEmailProps): Promise<string> {
	return render(<InspectionNoticeEmail {...props} />)
}

/**
 * Renders the same notice as plain text, sent with the HTML.
 */
export function renderInspectionNoticeEmailText(props: InspectionNoticeEmailProps): Promise<string> {
	return render(<InspectionNoticeEmail {...props} />, { plainText: true })
}

/**
 * Name public repositories only when the notice needs their identity.
 */
export function toInspectionNoticeSubject(props: InspectionNoticeEmailProps): string {
	const repositoryName = toRepositoryName(props)
	if (props.notice.noticeKind === "moved") {
		return "Reconnect GitHub to start Inspections on push"
	}
	if (["removed", "lost", "private", "deleted"].includes(props.notice.noticeKind)) {
		return "Health Code Inspections paused"
	}
	if (props.notice.noticeKind === "providerPaused") {
		return "Health Code paused your inspection"
	}
	if (props.notice.noticeKind === "fullRead") {
		return "Health Code started a full inspection"
	}
	return props.notice.noticeKind === "budgetSkipped"
		? `Health Code Inspection skipped for ${repositoryName}`
		: `Health Code Inspection paused for ${repositoryName}`
}

// the heading over the body
function toHeading(notice: InspectionNotice): string {
	if (notice.noticeKind === "moved") {
		return "Your repository moved"
	}
	if (notice.noticeKind === "providerPaused") {
		return notice.platform ? "Carl is waiting for the model provider" : "Check your model connection"
	}
	if (notice.noticeKind === "fullRead") {
		return "Full inspection started"
	}
	return notice.noticeKind === "budgetSkipped" ? "Health Code Inspection skipped" : "Health Code Inspections paused"
}

// what happened to the repository and what the owner can do, one sentence each
function toNoticeText(props: InspectionNoticeEmailProps): string {
	const repositoryName = toRepositoryName(props)
	const { notice } = props
	switch (notice.noticeKind) {
		case "providerPaused":
			if (notice.platform) {
				return "Carl saved the report so far and will retry automatically. You don’t need to change anything."
			}
			return `${providerPauseText[notice.reason]} Carl saved your progress. Check your connection in Account to resume with your own model.`
		case "moved":
			return `${repositoryName} moved on GitHub. Choose Connect GitHub to start Inspections on push again. Until then, Carl uses your plan’s schedule unless you paused it.`
		case "removed":
			return "GitHub App access was removed. Carl won’t start new Inspections until you choose Connect GitHub. Your existing reports are still available."
		case "lost":
			return "GitHub App access was removed from this private repository. Choose Connect GitHub to restore access."
		case "private":
			return "The repository became private. Carl made the Topic private and paused Inspections. Choose Connect GitHub to restore access."
		case "deleted":
			return "GitHub reported that the repository was deleted. Carl made the Topic private and paused Inspections."
		case "archived":
			return `${repositoryName} was archived on GitHub, so Carl paused its Health Code Inspections. Once the repository is unarchived, open the Health Code Inspection and choose Check again.`
		case "unavailable":
			return `${repositoryName} is private or was deleted, so Carl paused its Health Code Inspections and made the topic private. Once the repository is public again, open the Health Code Inspection and choose Check again.`
		case "oversized":
			return `${toOversizedText({ repositoryName, notice })} Choose Check again to read what fits. You can also select workspaces.`
		case "fullRead":
			return "The changes affect more code than an incremental inspection can cover. Carl started a full read."
		case "budgetSkipped":
			return `Carl couldn’t reserve the cost of the scheduled Health Code Inspection of ${repositoryName}. Check your remaining Budget or your connected model’s spending limit.`
	}
}

// Only predefined copy leaves the worker, even when the provider echoes a request.
const providerPauseText: Record<InspectionProviderPause, string> = {
	access: "Your model provider rejected the key.",
	credit: "Your model account needs more credit.",
	rate: "Your model provider asked Carl to slow down.",
	entitlement: "Your account can no longer use the selected model.",
	unconfirmed: "Carl needs to confirm the cost of the last request before continuing.",
	limit: "The next request would exceed your model budget.",
}
// the measured size of the picked modules or of the whole repository against the size limit
function toOversizedText({
	repositoryName,
	notice,
}: {
	repositoryName: string
	notice: Extract<InspectionNotice, { noticeKind: "oversized" }>
}): string {
	const sizeText = `${toMegabyteText(notice.inspectableBytes)}, over the ${toMegabyteText(INSPECTION_SIZE_LIMIT_BYTES)} size limit.`
	return notice.hasModulePaths
		? `The workspaces picked in ${repositoryName} are now ${sizeText}`
		: `${repositoryName} is now ${sizeText}`
}

// the repository as `owner/name`
function toRepositoryName({ githubOwner, githubName }: InspectionNoticeEmailProps): string {
	return `${githubOwner}/${githubName}`
}

// the line that holds the link to the Topic's page
const topicLinkLine: CSSProperties = { ...bodyLargeText, margin: "20px 0 0" }
