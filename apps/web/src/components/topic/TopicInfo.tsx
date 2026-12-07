import { toTopicPath } from "@carlnotes/contracts/seo"
import { toCountLabel } from "@carlnotes/contracts/text"
import type { TopicDetails, TopicResponse } from "@carlnotes/contracts/topics"
import { InspectionRepositoryLine } from "@carlnotes/core/components/InspectionRepositoryLine"
import {
	TopicVideoInfoSection,
	type TopicVideoInfoSectionElements,
} from "@carlnotes/core/components/TopicVideoInfoSection"
import { TOPIC_NOTE_UNAVAILABLE_TEXT, useTopicPopup } from "@carlnotes/core/hooks/useTopicNote"
import {
	isInspectionTopic,
	toTopicInfoTitle,
	toTopicOwnerLabel,
	toTopicRepositoryLine,
} from "@carlnotes/core/lib/inspectionTopicPage"
import { toDollarLabel } from "@carlnotes/core/lib/labels"
import { toTopicPodcastName } from "@carlnotes/core/lib/podcastEpisodeCopy"
import { toTopicFindingUrls } from "@carlnotes/core/lib/topicScanRecap"
import { cn } from "@carlnotes/nightshift/classNames"
import { Download, ExternalLink, Globe, Lock, Mail } from "lucide-react"
import type * as React from "react"
import { CoffeeLoading } from "@/components/branding/CoffeeLoading"
import { AnchorLink } from "@/components/common/AnchorLink"
import { ScrollBox } from "@/components/common/ScrollBox"
import { InspectionReportCardInfoSection } from "@/components/inspection/InspectionReportCard"
import { INSPECTION_REPOSITORY_LINE_ELEMENTS } from "@/components/inspection/InspectionRepositoryLine"
import { PodcastEpisodeRow } from "@/components/podcast/PodcastEpisodeRow"
import { PodcastEpisodeVideoButton } from "@/components/podcast/PodcastEpisodeVideoButton"
import { TOPIC_IMAGE_FRAME_CLASS } from "@/components/primitives/topic-image"
import { ShareTopic } from "@/components/share/ShareTopic"
import { ReactionRow } from "@/components/social/ReactionRow"
import {
	INFO_CARD_SECTIONS_CLASS,
	INFO_SECTION_PAIR_CLASS,
	INFO_SECTION_PAIR_END_CLASS,
	MENU_BUTTON_CLASS,
	POPOVER_HEADING_CLASS,
} from "@/lib/styleClasses"
import { useIsSignedIn } from "@/providers/TopicFeedProvider"
import { TopicByline } from "./TopicByline"
import { TopicImageLink } from "./TopicImageLink"
import { TopicInfoSection as InfoSection } from "./TopicInfoSection"
import { TopicScanFailure } from "./TopicScanFailure"
import { TopicScanNoteSection } from "./TopicScanNoteSection"
import { type AllowedScanNoteUrls, SafeNoteText } from "./TopicScanRecap"
import { TopicSourcesSection } from "./TopicSourcesSection"

// the card variant includes the full topic response for its scan history. an inspection Topic's Clipboard card puts
// its own sections under the owner
type TopicInfoProps = { personalSources?: React.ReactNode; clipboard?: React.ReactNode } & (
	| { topic: TopicDetails; isCard?: false; onMakeTopicPublic?: undefined }
	| { topic: TopicResponse; isCard: true; onMakeTopicPublic?: () => void }
)

// the visibility mapped to its icon and label
const VISIBILITY_METADATA = {
	private: { icon: Lock, label: "private" },
	public: { icon: Globe, label: "public" },
	invite: { icon: Mail, label: "invite" },
}

// the prompt length that fills the scroll box's max-h-72 limit
const SCROLLING_PROMPT_CHARS = 900

// a dashed separator between two sections
const DASHED_SEPARATOR_CLASS = "border-separator-strong border-t border-dashed"

// the film section's elements: the info section, the row at the podcast row's padding, and the Video button
const TOPIC_VIDEO_INFO_SECTION_ELEMENTS: TopicVideoInfoSectionElements = {
	Section: InfoSection,
	Row: (props) => (
		<ul>
			<PodcastEpisodeRow {...props} className="py-1 pl-0 hover:before:bg-transparent" />
		</ul>
	),
	VideoButton: PodcastEpisodeVideoButton,
}

// Mount the page read inside the open popover, never on every row in the feed.
export function TopicPopupContent({ topic }: { topic: TopicDetails }) {
	const popup = useTopicPopup(topic)
	if (popup.topic) {
		return <TopicInfo topic={popup.topic} />
	}
	return popup.isUnavailable ? (
		<p className="text-muted-foreground text-sm">{TOPIC_NOTE_UNAVAILABLE_TEXT}</p>
	) : (
		<CoffeeLoading className="min-h-24 text-base" />
	)
}

/**
 * The topic info content shared by the homepage popovers and the topic page card, isCard is used to distinguish the info variant
 */
export function TopicInfo(props: TopicInfoProps) {
	const { topic } = props
	const isSignedIn = useIsSignedIn()
	const isInspection = isInspectionTopic(topic)

	// an inspection Topic's Clipboard card: the owner, then its own sections, with dashed lines between them and no
	// counts
	if (props.clipboard) {
		return (
			<div className={INFO_CARD_SECTIONS_CLASS}>
				<TopicOwnerSection {...props} />
				{props.clipboard}
			</div>
		)
	}
	return (
		<>
			{/* the card gets its own header from the accordion wrapping it, so this title is popover-only. an inspection
			    Topic's reads as its kind's inspection */}
			{!props.isCard && <h2 className={POPOVER_HEADING_CLASS}>{toTopicInfoTitle(topic)}</h2>}
			{/* the sections run together, with a dashed separator above the popover's visibility and the closing row */}
			<div>
				{/* a failed newest scan is stated plainly, so a topic whose sources are dead doesn't read as one that
				    found nothing. card only, since the feed payload has no scan history */}
				{props.isCard && <FailedBrewSection scans={props.topic.scans} />}

				{/* who owns this topic */}
				<TopicOwnerSection {...props} />

				{/* the topic's image at full width, in the popover only. it is the popover's one link to the topic's page */}
				{!props.isCard && (
					<div className="py-3">
						<TopicImageLink
							image={topic.image}
							size="page"
							name={topic.name}
							className={cn(TOPIC_IMAGE_FRAME_CLASS, "w-full")}
							path={toTopicPath(topic)}
							label={`Open ${topic.name}`}
						/>
					</div>
				)}

				{/* the latest podcast episode's film above its row, in the popover only */}
				{!props.isCard && (
					<TopicVideoInfoSection
						podcastEpisode={topic.latestPodcastEpisode}
						elements={TOPIC_VIDEO_INFO_SECTION_ELEMENTS}
					/>
				)}

				{/* the latest podcast episode's row, in the popover only */}
				{!props.isCard && topic.latestPodcastEpisode?.pagePath && (
					<InfoSection label={toTopicPodcastName(topic)}>
						<ul>
							<PodcastEpisodeRow
								podcastEpisode={topic.latestPodcastEpisode}
								podcastEpisodePath={topic.latestPodcastEpisode.pagePath}
								isLatestPodcastEpisode
								// less padding than the episodes card gives the row, inside the section's own, and no hover highlight
								className="py-1 pl-0 hover:before:bg-transparent"
							/>
						</ul>
					</InfoSection>
				)}

				{/* an inspection Topic's report card, in the popover only */}
				{!props.isCard && isInspection && <InspectionReportCardInfoSection topic={topic} />}

				{/* the topic prompt, which an inspection Topic has none of */}
				<TopicPromptSection topic={topic} />

				{/* the card keeps the opening control above the clipped Topic Findings */}
				<TopicScanNoteSection topic={topic} isCard={Boolean(props.isCard)} isSignedIn={isSignedIn} />

				{/* attachments, one per row. a url links out to its page, a file downloads for the owner */}
				{topic.attachments.length > 0 && (
					<InfoSection label="Attachments">
						<div className="flex flex-col gap-1">
							{topic.attachments.map((attachment) => (
								<AttachmentPill key={attachment.id} attachment={attachment} isDownloadable={topic.isTopicOwner} />
							))}
						</div>
					</InfoSection>
				)}

				{/* the topic sources are only in the popover, and an inspection Topic has none */}
				{!props.isCard && !isInspection && (
					<TopicSourcesSection sources={topic.sources} topic={topic} personalSources={props.personalSources} />
				)}

				{/* the popover's visibility, then the team and follower counts, or an inspection Topic's visibility and cost */}
				<TopicInfoFooter {...props} />
			</div>
		</>
	)
}

// The popup shows the inspection repository above the owner and reactions. The page card omits the repository.
function TopicOwnerSection(props: TopicInfoProps) {
	const { topic } = props
	const isSignedIn = useIsSignedIn()
	const topicRepository = props.isCard ? null : toTopicRepositoryLine(topic)
	if (!topic.owner) {
		return null
	}
	return (
		<InfoSection label={toTopicOwnerLabel(topic)} className={topicRepository ? "@container" : undefined}>
			{/* Share sits beside the repository, then beside the owner, then alone at the left. */}
			<div
				className={cn(
					"flex items-center justify-between gap-x-3 gap-y-1",
					topicRepository && "flex-wrap @md:items-start",
				)}
			>
				<div
					className={topicRepository ? "contents @md:flex @md:min-w-0 @md:flex-1 @md:flex-col @md:gap-1" : "min-w-0"}
				>
					{topicRepository && (
						<div className="w-full">
							<InspectionRepositoryLine
								topicRepository={topicRepository}
								elements={INSPECTION_REPOSITORY_LINE_ELEMENTS}
							/>
						</div>
					)}
					<div className="flex min-w-0 flex-wrap items-center gap-x-3">
						<TopicByline
							topic={{ owner: topic.owner, teamLink: null, topicRepository: toTopicRepositoryLine(topic) }}
							label=""
						/>
						{!props.isCard && (
							<ReactionRow target={{ kind: "topic", id: topic.id }} summary={topic.reactions} isSignedIn={isSignedIn} />
						)}
					</div>
				</div>
				<ShareTopic
					topic={topic}
					// the card is already bg-card, so the button takes the muted surface to stand off it
					className={cn(MENU_BUTTON_CLASS, "bg-muted hover:bg-accent")}
					onMakeTopicPublic={props.onMakeTopicPublic}
				/>
			</div>
		</InfoSection>
	)
}

// the topic prompt, through the same sanitized subset the recap uses. a url the owner typed can only become a link if
// the scan kept it as a finding. an inspection Topic has no prompt, so it shows no row
function TopicPromptSection({ topic }: { topic: TopicDetails }) {
	if (isInspectionTopic(topic)) {
		return null
	}
	return (
		<InfoSection label="Carl's Prompt">
			<TopicPrompt prompt={topic.prompt} allowedUrls={toTopicFindingUrls(topic)} />
		</InfoSection>
	)
}

// the newest scan's failure called out plainly, whatever came before it
function FailedBrewSection({ scans }: { scans: TopicResponse["scans"] }) {
	// the newest scan whatever its outcome, so a failed one can be called out
	const latestScan = scans[0]
	if (latestScan?.status !== "failed") {
		return null
	}
	return (
		<InfoSection label="Last brew failed">
			<TopicScanFailure error={latestScan.error} />
			<p className="text-muted-foreground mt-1 text-xs">
				Carl will keep trying. Check this topic's sources if it keeps failing.
			</p>
		</InfoSection>
	)
}

// one attachment row
function AttachmentPill({
	attachment,
	isDownloadable,
}: {
	attachment: TopicDetails["attachments"][number]
	isDownloadable: boolean
}) {
	// a failed attachment's object was cleaned up, so there is nothing to link to. show a plain failed marker
	if (attachment.status === "failed") {
		return <span className="text-muted-foreground truncate text-xs">{attachment.filename} · failed</span>
	}

	// a muted suffix while the attachment processing workflow is still running, so the user knows its context isn't ready yet
	const isProcessing = attachment.status === "pending"
	const processing = isProcessing ? <span className="text-muted-foreground shrink-0"> · processing</span> : null

	// a pending attachment's processing may still fail, so its url shows as plain text until it is ready
	if (attachment.sourceUrl && isProcessing) {
		return (
			<span className="text-secondary-foreground flex min-w-0 items-center truncate text-xs">
				{attachment.sourceUrl}
				{processing}
			</span>
		)
	}

	// a url attachment links out to its origin page, its url truncated and underlining on hover
	if (attachment.sourceUrl) {
		return (
			<AnchorLink
				href={attachment.sourceUrl}
				className="group text-secondary-foreground hover:text-foreground flex min-w-0 items-center gap-1 text-xs"
			>
				<span className="min-w-0 truncate group-hover:underline">{attachment.sourceUrl}</span>
				<ExternalLink aria-hidden="true" className="size-3 shrink-0" />
				{processing}
			</AnchorLink>
		)
	}

	// a file download, which the api answers as a full request
	if (isDownloadable) {
		return (
			<AnchorLink
				href={`/api/attachments/${attachment.id}/download`}
				download={attachment.filename}
				className="group text-secondary-foreground hover:text-foreground flex min-w-0 items-center gap-1 text-xs"
			>
				<span className="min-w-0 truncate group-hover:underline">{attachment.filename}</span>
				<Download aria-hidden="true" className="size-3 shrink-0" />
				{processing}
			</AnchorLink>
		)
	}

	// a non-owner sees a plain, non-downloadable file name
	return (
		<span className="text-secondary-foreground flex items-center truncate text-xs">
			{attachment.filename}
			{processing}
		</span>
	)
}

// the end of the topic info. the popover's visibility for a topic that is not public,
// then the closing row, each under a dashed separator. an inspection Topic's popover ends on its visibility and the
// month's cost instead, as its Clipboard card does, with no counts
function TopicInfoFooter(props: TopicInfoProps) {
	const { topic } = props
	if (!props.isCard && isInspectionTopic(topic)) {
		return (
			<>
				<div className={DASHED_SEPARATOR_CLASS} />
				<TopicVisibilityCostRow topic={topic} />
			</>
		)
	}
	return (
		<>
			{/* who may see the topic, in the popover of a topic that is not public */}
			{!props.isCard && topic.visibility !== "public" && (
				<>
					<div className={DASHED_SEPARATOR_CLASS} />
					<InfoSection label="Visibility">
						<TopicVisibility visibility={topic.visibility} />
					</InfoSection>
				</>
			)}

			{/* the closing row, with the team count on the left and the follower count on the right */}
			<div className={DASHED_SEPARATOR_CLASS} />
			<div className="flex items-center justify-between gap-3 pt-3 text-sm">
				<span>{toCountLabel(topic.teamCount, "team")}</span>
				<span>{toCountLabel(topic.subscriberCount, "follower")}</span>
			</div>
		</>
	)
}

/**
 * The topic's visibility at the left and, for its owner or an admin, the month's cost at the right, in an inspection
 * Topic's Clipboard card and info popover.
 */
export function TopicVisibilityCostRow({ topic }: { topic: Pick<TopicDetails, "visibility" | "monthCostDollars"> }) {
	return (
		<div className={INFO_SECTION_PAIR_CLASS}>
			<InfoSection label="Visibility" className="py-0">
				<TopicVisibility visibility={topic.visibility} />
			</InfoSection>
			{topic.monthCostDollars !== null && (
				<InfoSection label="Cost this month" className={INFO_SECTION_PAIR_END_CLASS}>
					{toDollarLabel(topic.monthCostDollars)}
				</InfoSection>
			)}
		</div>
	)
}

/**
 * The topic's visibility, with its icon.
 */
export function TopicVisibility({ visibility }: { visibility: TopicResponse["visibility"] }) {
	const visibilityMetadata = VISIBILITY_METADATA[visibility]
	return (
		<span className="inline-flex items-center gap-1.5">
			<visibilityMetadata.icon className="size-3.5" />
			{visibilityMetadata.label}
		</span>
	)
}

/**
 * The topic's prompt. A prompt long enough to run past the scroll box's limit scrolls inside one instead.
 */
export function TopicPrompt({ prompt, allowedUrls }: { prompt: string | null; allowedUrls?: AllowedScanNoteUrls }) {
	if (!prompt) {
		return "—"
	}

	// a short prompt reads as its own paragraph. only a long one earns the box's border and scrollbar
	const promptText = <SafeNoteText note={prompt} allowedUrls={allowedUrls} />
	return prompt.length > SCROLLING_PROMPT_CHARS ? <ScrollBox>{promptText}</ScrollBox> : promptText
}
