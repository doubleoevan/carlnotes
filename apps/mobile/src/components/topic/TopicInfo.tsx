import { authClient } from "@carlnotes/client/authClient"
import { toAvatarImagePath } from "@carlnotes/contracts/avatars"
import { PODCAST_NAME } from "@carlnotes/contracts/podcastEpisodes"
import { toProfilePath, toTopicPath } from "@carlnotes/contracts/seo"
import { SITE_URL } from "@carlnotes/contracts/site"
import { toCountLabel } from "@carlnotes/contracts/text"
import type { TopicDetails, TopicResponse } from "@carlnotes/contracts/topics"
import { MAX_TOPIC_SOURCES } from "@carlnotes/contracts/topics"
import {
	TopicVideoInfoSection,
	type TopicVideoInfoSectionElements,
} from "@carlnotes/core/components/TopicVideoInfoSection"
import { useTopicScanNotePlayback } from "@carlnotes/core/hooks/useTopicScanNotePlayback"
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
import { Avatar } from "@/components/branding/Avatar"
import { NoteIconButton } from "@/components/branding/NoteIconButton"
import { SpeechPlaybackButton } from "@/components/chat/SpeechPlaybackButton"
import { AnchorLink } from "@/components/common/AnchorLink"
import { ScrollBox } from "@/components/common/ScrollBox"
import { Sheet, type SheetProps } from "@/components/common/Sheet"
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

// the title of the sheet and the section that hold a Topic's note, and the note button's name for a screen reader
export const TOPIC_ROAST_TITLE = "Topic roast"
export const TOPIC_NOTE_BUTTON_LABEL = "Topic details"

// a topic note follows the same fields as the web's home popover
type TopicInfoProps = { topic: TopicDetails } & Pick<SheetProps, "onClose" | "triggerRef">
const VISIBILITY_ICONS = { private: Lock, public: Globe, invite: Mail }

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
 * Presents the web's Topic roast content in a dismissible native sheet.
 */
function TopicInfo({ topic, triggerRef, onClose }: TopicInfoProps) {
	return (
		<Sheet title={TOPIC_ROAST_TITLE} triggerRef={triggerRef} onClose={onClose}>
			<TopicInfoContent topic={topic} onClose={onClose} />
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
	onClose,
}: {
	topic: TopicDetails
	isCard?: boolean
	personalSources?: ReactNode
	// closes the sheet around the content on a press of the image's link
	onClose?: () => void
}) {
	// include scan details if the topic response provides them, and a budget failure's Upgrade where the store sells
	const latestScan = isCard && "scans" in topic ? (topic as TopicResponse).scans[0] : null
	const { canPurchase } = usePurchaseOffers()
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
			{!isCard && (
				<View className="py-3">
					<TopicImageLink
						image={topic.image}
						size="page"
						name={topic.name}
						className={SHEET_TOPIC_IMAGE_CLASS}
						path={toTopicPath(topic)}
						label={`Open ${topic.name}`}
						onOpen={onClose}
					/>
				</View>
			)}
			<TopicPrompt topic={topic} isCard={isCard} />
			<TopicScanNoteSection topic={topic} isCard={isCard} />
			{topic.attachments.length > 0 ? (
				<InfoSection label="Attachments">
					{topic.attachments.map((attachment) => (
						<TopicAttachmentLink key={attachment.id} attachment={attachment} isTopicOwner={topic.isTopicOwner} />
					))}
				</InfoSection>
			) : null}
			{!isCard ? (
				<>
					<InfoSection label={`Sources · ${topic.sources.length} of ${MAX_TOPIC_SOURCES}`}>
						<TopicSources sources={topic.sources} />
					</InfoSection>
					{personalSources ?? (
						<TopicPersonalSourcesSection topic={topic} className="border-t border-dashed border-separator-strong" />
					)}
				</>
			) : null}
			<TopicInfoFooter topic={topic} isCard={isCard} />
		</>
	)
}

// state private and invite visibility above the closing counts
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
 * Shares the web's visibility icon and label between Topic roast and Artisanal Blend.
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
				<InfoSection label={PODCAST_NAME} isFirst={!topic.owner && !hasTopicVideo}>
					<PodcastEpisodeRow
						podcastEpisode={topic.latestPodcastEpisode}
						podcastEpisodePath={topic.latestPodcastEpisode.pagePath}
						isLatestPodcastEpisode
					/>
				</InfoSection>
			) : null}
			<InfoSection label="Carl's Prompt" isFirst={!topic.owner && !topic.latestPodcastEpisode?.pagePath}>
				{topic.prompt.length > 900 ? (
					<ScrollBox>
						<SafeNoteText note={topic.prompt} allowedUrls={allowedUrls} />
					</ScrollBox>
				) : (
					<SafeNoteText note={topic.prompt || "—"} allowedUrls={allowedUrls} />
				)}
			</InfoSection>
		</>
	)
}

// identify the owner even when the feed's byline names a team
function TopicBarista({ topic, isCard }: { topic: TopicDetails; isCard: boolean }) {
	const owner = topic.owner
	const { data: session } = authClient().useSession()
	if (!owner) {
		return null
	}
	return (
		<InfoSection label="Carl's Barista" isFirst>
			<View className="flex-row items-center justify-between gap-3">
				{/* the sheet's reactions right after the barista, as on the topic page */}
				<View className="min-w-0 shrink flex-row flex-wrap items-center gap-x-3">
					<AnchorLink
						href={`${SITE_URL}${toProfilePath(owner.userId)}`}
						accessibilityLabel={owner.username}
						className="min-h-11 shrink flex-row items-center gap-2 active:opacity-75"
					>
						<Avatar
							ownerId={owner.userId}
							name={owner.username}
							imageUrl={owner.avatarVersion ? toAvatarImagePath(owner.userId, owner.avatarVersion) : null}
						/>
						<Text style={toTypeRoleStyle("body")} className="shrink text-link">
							{owner.username}
						</Text>
					</AnchorLink>
					{!isCard && (
						<ReactionRow
							target={{ kind: "topic", id: topic.id }}
							summary={topic.reactions}
							isSignedIn={Boolean(session)}
						/>
					)}
				</View>
				<ShareTopic topic={topic} isLabeled />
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
