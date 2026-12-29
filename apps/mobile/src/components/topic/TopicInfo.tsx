import { authClient } from "@carlnotes/client/authClient"
import { toProfilePath, toTopicPath } from "@carlnotes/contracts/seo"
import { SITE_URL } from "@carlnotes/contracts/site"
import { toCountLabel } from "@carlnotes/contracts/text"
import type { TopicDetails, TopicResponse } from "@carlnotes/contracts/topics"
import { MAX_TOPIC_SOURCES } from "@carlnotes/contracts/topics"
import { InspectionRepositoryLine } from "@carlnotes/core/components/InspectionRepositoryLine"
import {
	TopicVideoInfoSection,
	type TopicVideoInfoSectionElements,
} from "@carlnotes/core/components/TopicVideoInfoSection"
import { TOPIC_NOTE_UNAVAILABLE_TEXT, useTopicPopup } from "@carlnotes/core/hooks/useTopicNote"
import { useTopicScanNotePlayback } from "@carlnotes/core/hooks/useTopicScanNotePlayback"
import { toInspectionRepositoryLine } from "@carlnotes/core/lib/inspectionRepositoryLine"
import { isInspectionTopic, toTopicInfoTitle, toTopicOwnerLabel } from "@carlnotes/core/lib/inspectionTopicPage"
import { toDollarLabel } from "@carlnotes/core/lib/labels"
import { toTopicPodcastName } from "@carlnotes/core/lib/podcastEpisodeCopy"
import {
	toNotesMarkdown,
	toTopicFindingUrls,
	toTopicScanNoteLabel,
	toTopicScanNoteMarkdownOptions,
} from "@carlnotes/core/lib/topicScanRecap"
import { usePurchaseOffers } from "@carlnotes/core/stores/purchaseOffersStore"
import { useRecyclingState } from "@shopify/flash-list"
import { Globe, Lock, Mail } from "lucide-react-native"
import { type ComponentRef, type ReactNode, useRef, useState } from "react"
import { type LayoutChangeEvent, Text, View } from "react-native"
import { toUserAvatarImagePath } from "@/apiImages"
import { Avatar } from "@/components/branding/Avatar"
import { CoffeeLoading } from "@/components/branding/CoffeeLoading"
import { NoteIconButton } from "@/components/branding/NoteIconButton"
import { SpeechPlaybackButton } from "@/components/chat/SpeechPlaybackButton"
import { AnchorLink } from "@/components/common/AnchorLink"
import { DashedDividers } from "@/components/common/DashedDividers"
import { ScrollBox } from "@/components/common/ScrollBox"
import { Sheet, type SheetProps } from "@/components/common/Sheet"
import { InspectionReportCardInfoSection } from "@/components/inspection/InspectionReportCard"
import { INSPECTION_REPOSITORY_LINE_ELEMENTS } from "@/components/inspection/InspectionRepositoryLine"
import { PodcastEpisodeRow } from "@/components/podcast/PodcastEpisodeRow"
import { PodcastEpisodeVideoButton } from "@/components/podcast/PodcastEpisodeVideoButton"
import { Button } from "@/components/primitives/button"
import { Icon } from "@/components/primitives/icon"
import { ShareTopic } from "@/components/share/ShareTopic"
import { ReactionRow } from "@/components/social/ReactionRow"
import { SHEET_TOPIC_IMAGE_CLASS } from "@/topicImageClasses"
import { toTypeRoleStyle } from "@/typeRoleStyles"
import { TopicAttachmentLink } from "./TopicAttachmentLink"
import { TopicImageLink } from "./TopicImageLink"
import { TopicInfoSection as InfoSection } from "./TopicInfoSection"
import { TopicPersonalSourcesSection } from "./TopicPersonalSourcesSection"
import { NumberedTopicFindingList, SafeNoteText, TopicScanFailure } from "./TopicScanRecap"
import { TopicSources } from "./TopicSources"

// the note button's name for a screen reader
export const TOPIC_NOTE_BUTTON_LABEL = "Topic details"

// a topic note follows the same fields as the web's home popover
type TopicInfoProps = { topic: TopicDetails } & Pick<SheetProps, "onClose" | "triggerRef">

// each visibility's icon, in the Topic roast, the Clipboard, and the visibility select
export const VISIBILITY_ICONS = { private: Lock, public: Globe, invite: Mail }

// the film section's elements: the info section, the podcast episode row, and the Video button
const TOPIC_VIDEO_INFO_SECTION_ELEMENTS: TopicVideoInfoSectionElements = {
	Section: InfoSection,
	Row: PodcastEpisodeRow,
	VideoButton: PodcastEpisodeVideoButton,
}

/**
 * Opens the Topic roast sheet from the web's note icon beside the title.
 */
export function TopicInfoButton({ topic, children }: { topic: TopicDetails; children?: ReactNode }) {
	// close a topic's note when its feed cell is recycled
	const [isOpen, setIsOpen] = useRecyclingState(false, [topic.id])
	const triggerRef = useRef<ComponentRef<typeof View>>(null)
	return (
		<>
			<NoteIconButton
				ref={triggerRef}
				label={TOPIC_NOTE_BUTTON_LABEL}
				hint={`A topic note from Carl about ${topic.name}`}
				isOpen={isOpen}
				onPress={() => setIsOpen(true)}
			>
				{children}
			</NoteIconButton>
			{isOpen ? (
				<TopicInfo key={topic.id} topic={topic} triggerRef={triggerRef} onClose={() => setIsOpen(false)} />
			) : null}
		</>
	)
}

/**
 * Presents the web's Topic roast content in a dismissible native sheet, titled as an inspection Topic's kind's
 * inspection on an inspection Topic.
 */
function TopicInfo({ topic, triggerRef, onClose }: TopicInfoProps) {
	const popup = useTopicPopup(topic)
	return (
		<Sheet title={toTopicInfoTitle(popup.topic ?? topic)} triggerRef={triggerRef} onClose={onClose}>
			{popup.topic ? (
				<TopicInfoContent topic={popup.topic} onClose={onClose} />
			) : popup.isUnavailable ? (
				<Text className="text-sm text-muted-foreground">{TOPIC_NOTE_UNAVAILABLE_TEXT}</Text>
			) : (
				<CoffeeLoading className="py-16" />
			)}
		</Sheet>
	)
}

/**
 * Shares the Topic roast's content between its sheet and page card.
 */
export function TopicInfoContent({
	topic,
	isCard = false,
	personalSources,
	clipboard,
	onClose,
}: {
	topic: TopicDetails
	isCard?: boolean
	personalSources?: ReactNode
	// an inspection Topic's Clipboard card's own sections, under the owner
	clipboard?: ReactNode[]
	// closes the sheet around the content on a press of the image's link
	onClose?: () => void
}) {
	// include scan details if the topic response provides them, and a budget failure's Upgrade where the store sells
	const latestScan = isCard && "scans" in topic ? (topic as TopicResponse).scans[0] : null
	const { canPurchase } = usePurchaseOffers()
	// an inspection Topic's Clipboard card: the owner, then its own sections, with dashed lines between them and no
	// counts
	if (clipboard) {
		return (
			<DashedDividers>
				{topic.owner ? <TopicBarista key="owner" topic={topic} isCard={isCard} /> : null}
				{clipboard}
			</DashedDividers>
		)
	}
	return (
		<>
			{/* preserve the web's section order and labels */}
			{latestScan?.status === "failed" ? (
				<InfoSection label="Last brew failed" isFirst>
					<TopicScanFailure error={latestScan.error} canPurchase={canPurchase} />
					<Text style={toTypeRoleStyle("caption")} className="text-muted-foreground">
						Carl will keep trying. Check this topic's sources if it keeps failing.
					</Text>
				</InfoSection>
			) : null}
			<TopicBarista topic={topic} isCard={isCard} />
			{/* the topic's image at full width, in the sheet only. it is the sheet's one link to the topic's screen */}
			{!isCard && <TopicInfoImage topic={topic} onClose={onClose} />}
			<TopicPrompt topic={topic} isCard={isCard} />
			{/* an inspection Topic's report card, in the sheet only */}
			{!isCard && isInspectionTopic(topic) ? <InspectionReportCardInfoSection topic={topic} /> : null}
			<TopicScanNoteSection topic={topic} isCard={isCard} />
			{topic.attachments.length > 0 ? (
				<InfoSection label="Attachments">
					{topic.attachments.map((attachment) => (
						<TopicAttachmentLink key={attachment.id} attachment={attachment} isTopicOwner={topic.isTopicOwner} />
					))}
				</InfoSection>
			) : null}
			{/* the Sources, in the sheet only, and never for an inspection Topic */}
			{!isCard && !isInspectionTopic(topic) ? (
				<>
					<InfoSection label={`Sources · ${topic.sources.length} of ${MAX_TOPIC_SOURCES}`}>
						<TopicSources sources={topic.sources} />
					</InfoSection>
					{personalSources ?? (
						<TopicPersonalSourcesSection topic={topic} className="border-t border-dashed border-separator-strong" />
					)}
				</>
			) : null}
			{(isCard || !isInspectionTopic(topic)) && <TopicInfoFooter topic={topic} isCard={isCard} />}
		</>
	)
}

// Regular topics show visibility and counts. Inspections keep visibility and spend on the Clipboard.
function TopicInfoFooter({ topic, isCard }: { topic: TopicDetails; isCard: boolean }) {
	return (
		<>
			{!isCard && topic.visibility !== "public" ? (
				<View className="border-t border-dashed border-separator-strong">
					<InfoSection label="Visibility">
						<TopicVisibility visibility={topic.visibility} />
					</InfoSection>
				</View>
			) : null}
			<View className="flex-row justify-between gap-3 border-t border-dashed border-separator-strong pt-3">
				<Text style={toTypeRoleStyle("body")} className="text-foreground">
					{toCountLabel(topic.teamCount, "team")}
				</Text>
				<Text style={toTypeRoleStyle("body")} className="text-foreground">
					{toCountLabel(topic.subscriberCount, "follower")}
				</Text>
			</View>
		</>
	)
}

/**
 * The topic's visibility at the left and, for its owner or an admin, the month's cost at the right, in an inspection
 * Topic's Clipboard card.
 */
export function TopicVisibilityCostRow({ topic }: { topic: Pick<TopicDetails, "visibility" | "monthCostDollars"> }) {
	return (
		<View className="flex-row justify-between gap-3">
			<InfoSection label="Visibility">
				<TopicVisibility visibility={topic.visibility} />
			</InfoSection>
			{topic.monthCostDollars !== null ? (
				<InfoSection label="Cost this month">
					<Text style={toTypeRoleStyle("body")} className="text-right text-foreground">
						{toDollarLabel(topic.monthCostDollars)}
					</Text>
				</InfoSection>
			) : null}
		</View>
	)
}

/**
 * Shares the web's visibility icon and label between Topic roast, Artisanal Blend, and the Clipboard.
 */
export function TopicVisibility({ visibility }: Pick<TopicDetails, "visibility">) {
	return (
		<View className="flex-row items-center gap-1.5">
			<Icon as={VISIBILITY_ICONS[visibility]} className="size-3.5 text-foreground" />
			<Text style={toTypeRoleStyle("body")} className="text-foreground">
				{visibility}
			</Text>
		</View>
	)
}

// show the latest episode's film and its row above the owner's complete prompt
function TopicPrompt({ topic, isCard }: { topic: TopicDetails; isCard: boolean }) {
	// the urls the prompt may link, and whether the film's section leads the podcast's
	const allowedUrls = toTopicFindingUrls(topic)
	const hasTopicVideo = Boolean(topic.latestPodcastEpisode?.video)
	return (
		<>
			{!isCard ? (
				<TopicVideoInfoSection
					podcastEpisode={topic.latestPodcastEpisode}
					isFirst={!topic.owner}
					elements={TOPIC_VIDEO_INFO_SECTION_ELEMENTS}
				/>
			) : null}
			{!isCard && topic.latestPodcastEpisode?.pagePath ? (
				<InfoSection label={toTopicPodcastName(topic)} isFirst={!topic.owner && !hasTopicVideo}>
					<PodcastEpisodeRow
						podcastEpisode={topic.latestPodcastEpisode}
						podcastEpisodePath={topic.latestPodcastEpisode.pagePath}
						isLatestPodcastEpisode
					/>
				</InfoSection>
			) : null}
			{/* the prompt, which an inspection Topic has none of */}
			{!isInspectionTopic(topic) && (
				<InfoSection label="Carl's Prompt" isFirst={!topic.owner && !topic.latestPodcastEpisode?.pagePath}>
					{topic.prompt.length > 900 ? (
						<ScrollBox>
							<SafeNoteText note={topic.prompt} allowedUrls={allowedUrls} />
						</ScrollBox>
					) : (
						<SafeNoteText note={topic.prompt || "—"} allowedUrls={allowedUrls} />
					)}
				</InfoSection>
			)}
		</>
	)
}

// an inspection Topic's repository line over the owner and reactions, as its screen's header shows it, in the sheet
// only, if the Topic's read holds one, then the owner even if the feed's byline names a team
function TopicBarista({ topic, isCard }: { topic: TopicDetails; isCard: boolean }) {
	const owner = topic.owner
	const { data: session } = authClient().useSession()
	const inspectionRepository = isCard ? null : toInspectionRepositoryLine(topic)
	const [isWide, setIsWide] = useState(false)
	if (!owner) {
		return null
	}

	// Keep the repository and owner together beside Share only when the sheet has room for both.
	const repository = inspectionRepository && (
		<InspectionRepositoryLine
			inspectionRepository={inspectionRepository}
			elements={INSPECTION_REPOSITORY_LINE_ELEMENTS}
		/>
	)
	const byline = (
		<View className="min-w-0 shrink flex-row flex-wrap items-center gap-x-3">
			<AnchorLink
				href={`${SITE_URL}${toProfilePath(owner.userId)}`}
				accessibilityLabel={owner.username}
				className="min-h-11 shrink flex-row items-center gap-2 active:opacity-75"
			>
				<Avatar
					size={toInspectionRepositoryLine(topic) ? 16 : undefined}
					ownerId={owner.userId}
					name={owner.username}
					imageUrl={toUserAvatarImagePath(owner.userId, owner.avatarVersion)}
				/>
				<Text style={toTypeRoleStyle("body")} className="shrink text-link">
					{owner.username}
				</Text>
			</AnchorLink>
			{!isCard && (
				<ReactionRow target={{ kind: "topic", id: topic.id }} summary={topic.reactions} isSignedIn={Boolean(session)} />
			)}
		</View>
	)
	return (
		<InfoSection label={toTopicOwnerLabel(topic)} isFirst>
			<View onLayout={inspectionRepository ? (event) => setIsWide(event.nativeEvent.layout.width >= 448) : undefined}>
				{!isWide && repository}
				<View
					className={
						inspectionRepository
							? "flex-row flex-wrap items-center justify-between gap-x-3 gap-y-1"
							: "flex-row items-center justify-between gap-3"
					}
				>
					{isWide && repository ? (
						<View className="min-w-0 flex-1 self-start">
							{repository}
							{byline}
						</View>
					) : (
						byline
					)}
					<ShareTopic topic={topic} isLabeled />
				</View>
			</View>
		</InfoSection>
	)
}

// bound expanded notes and keep the page card's short preview above its toggle
function TopicScanNoteSection({ topic, isCard }: { topic: TopicDetails; isCard: boolean }) {
	// use one body for the short preview and the scrollbox
	const { data: session } = authClient().useSession()
	const { topicScanNotePlayback, topicSpeechPage } = useTopicScanNotePlayback(topic, Boolean(session))
	const [isExpanded, setIsExpanded] = useState(false)
	const [isOverflowing, setIsOverflowing] = useState(false)
	const handleMeasure = (event: LayoutChangeEvent): void => setIsOverflowing(event.nativeEvent.layout.height > 136)
	const allowedUrls = toTopicFindingUrls(topic)
	const copyMarkdown = toNotesMarkdown({ ...toTopicScanNoteMarkdownOptions(topic), origin: SITE_URL })
	if (!topic.scanSummary && topic.findings.length === 0) {
		return null
	}
	const notes = (
		<>
			{topic.scanSummary ? <SafeNoteText note={topic.scanSummary} allowedUrls={allowedUrls} /> : null}
			<NumberedTopicFindingList topicFindings={topic.findings} topicSpeechPage={topicSpeechPage} />
		</>
	)
	return (
		<InfoSection
			label={toTopicScanNoteLabel(topic.findings.length)}
			labelAction={topicScanNotePlayback && <SpeechPlaybackButton {...topicScanNotePlayback} />}
		>
			{/* the page preview expands into the same bounded note as the sheet */}
			{isCard && !isExpanded ? (
				<View className="overflow-hidden" style={{ maxHeight: 132 }}>
					<View
						onLayout={handleMeasure}
						style={{ flexShrink: 0 }}
						accessibilityElementsHidden={isOverflowing}
						importantForAccessibility={isOverflowing ? "no-hide-descendants" : "auto"}
					>
						{notes}
					</View>
				</View>
			) : (
				<ScrollBox copyMarkdown={copyMarkdown} scrollToTopOn={topic.id}>
					{notes}
				</ScrollBox>
			)}
			{isCard && isOverflowing ? (
				<Button
					variant="link"
					className="self-start px-0"
					accessibilityLabel={isExpanded ? "Read less" : "Read more"}
					onPress={() => setIsExpanded(!isExpanded)}
				>
					<Text style={toTypeRoleStyle("body")} className="text-link">
						{isExpanded ? "Read less" : "Read more"}
					</Text>
				</Button>
			) : null}
		</InfoSection>
	)
}

// The sheet opens the Topic and shows progress while its inspection runs.
function TopicInfoImage({ topic, onClose }: { topic: TopicDetails; onClose?: () => void }) {
	return (
		<View className="py-3">
			<TopicImageLink
				inspectionKind={topic.inspectionKind}
				packageSkill={topic.packageSkill}
				image={topic.image}
				size="page"
				name={topic.name}
				className={SHEET_TOPIC_IMAGE_CLASS}
				path={toTopicPath(topic)}
				label={`Open ${topic.name}`}
				onOpen={onClose}
			/>
			{toInspectionRepositoryLine(topic)?.inspectionStatus === "running" && <CoffeeLoading className="py-3" isSmall />}
		</View>
	)
}
