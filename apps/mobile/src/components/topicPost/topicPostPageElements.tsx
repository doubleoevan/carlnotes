// the app's elements of a Topic Post's screen and of its loading state: the header's layout, the note's typography on
// a card, a link Topic Post's article card, the card of the takes, and the app's editor
import type { TopicPostPageElements, TopicPostTakesProps } from "@carlnotes/core/components/TopicPostPage"
import { EDIT_IMAGE_DIALOG_TITLES } from "@carlnotes/core/lib/topicImageEditor"
import { cn } from "@carlnotes/nightshift/classNames"
import { RefreshCw } from "lucide-react-native"
import type { ReactNode } from "react"
import { View } from "react-native"
import { toUserAvatarImagePath } from "@/apiImages"
import { Avatar } from "@/components/branding/Avatar"
import { HostAvatar } from "@/components/branding/HostAvatar"
import { SpeechPlaybackButton } from "@/components/chat/SpeechPlaybackButton"
import { AnchorLink } from "@/components/common/AnchorLink"
import { DetailsLine } from "@/components/common/DetailsLine"
import { LinkPreviewCard } from "@/components/common/LinkPreviewCard"
import { ShimmerText } from "@/components/common/ShimmerText"
import { WordByWordText } from "@/components/common/WordByWordText"
import { Button } from "@/components/primitives/button"
import { Icon } from "@/components/primitives/icon"
import { Text } from "@/components/primitives/text"
import { CommentMentionBadge } from "@/components/social/CommentMentionBadge"
import { ReactionRow } from "@/components/social/ReactionRow"
import { CollapsibleSectionSkeleton } from "@/components/topic/CollapsibleSectionSkeleton"
import { TopicByline } from "@/components/topic/TopicByline"
import { TopicHeaderImage } from "@/components/topic/TopicImageButton"
import { CARD_CLASS, INFO_CARD_CLASS } from "@/sectionClasses"
import { toTypeRoleStyle } from "@/typeRoleStyles"
import { TOPIC_POST_ACTION_BAR_ELEMENTS } from "./TopicPostActionBar"
import { TOPIC_POST_BODY_CARD_CLASS, TopicPostBody } from "./TopicPostBody"
import { TOPIC_POST_DISCUSSION_CARD_ELEMENTS } from "./TopicPostDiscussionCard"
import { TopicPostEditor } from "./TopicPostEditor"

// the cards of a link Topic Post's article and of the takes, which the screen's skeleton draws too
const TOPIC_POST_LINK_CARD_CLASS = cn(CARD_CLASS, "my-3 overflow-hidden p-0")
const TOPIC_POST_TAKES_CARD_CLASS = cn(CARD_CLASS, "my-3 gap-5")

// the app's elements: the image beside the title with the byline and the details line under it at full width, as on
// the podcast episode screen and the web at phone width, the note's typography on a card, a link Topic Post's article
// card, the takes card, and the app's editor
export const TOPIC_POST_PAGE_ELEMENTS: TopicPostPageElements = {
	Header: ({ image, title, children }) => (
		<View className="mt-4">
			<View className="flex-row items-start gap-4">
				{image}
				<View className="min-w-0 flex-1">{title}</View>
			</View>
			{children}
		</View>
	),
	Image: ({ image, name, isPending, onEdit }) => (
		<TopicHeaderImage
			image={image}
			name={name}
			isPending={isPending}
			editLabel={EDIT_IMAGE_DIALOG_TITLES.topicPost}
			onEdit={onEdit}
		/>
	),
	Title: ({ mentionBadge, children }) => (
		<View className="min-w-0 flex-row items-start gap-2">
			<Text accessibilityRole="header" className="min-w-0 flex-1 font-display text-2xl leading-tight">
				{children}
			</Text>
			{mentionBadge}
		</View>
	),
	MentionBadge: ({ commentMentions }) => <CommentMentionBadge commentMentions={commentMentions} place="title" />,
	BylineRow: ({ children }) => <View className="mt-1.5 items-start gap-y-1">{children}</View>,
	Byline: ({ author, topic, label }) => (
		<View className="min-w-0 shrink flex-row flex-wrap items-center gap-x-1">
			<TopicByline topic={{ owner: author, teamLink: null }} label={label} isPage />
			<Text className="text-sm text-muted-foreground">
				{"for "}
				<AnchorLink asChild href={topic.path} accessibilityLabel={`Open ${topic.name}`}>
					<Text className="text-sm text-link">{topic.name}</Text>
				</AnchorLink>
			</Text>
		</View>
	),
	Reactions: ReactionRow,
	DetailsLine: (props) => <DetailsLine className="mt-1" {...props} />,
	discussionElements: TOPIC_POST_DISCUSSION_CARD_ELEMENTS,
	Body: TopicPostBody,
	LinkCard: ({ linkPreview, onOpen }) => (
		<LinkPreviewCard
			linkPreview={linkPreview}
			onOpen={onOpen}
			className={cn(TOPIC_POST_LINK_CARD_CLASS, "active:bg-card")}
		/>
	),
	Takes: TopicPostTakesCard,
	Editor: TopicPostEditor,
}

// the screen's own top row, header, byline row, discussion card, and the cards of the takes and the body, which its
// skeleton is laid out in
export const TOPIC_POST_SKELETON_ELEMENTS = {
	...TOPIC_POST_PAGE_ELEMENTS,
	actionBarElements: TOPIC_POST_ACTION_BAR_ELEMENTS,
	LinkCard: ({ children }: { children: ReactNode }) => <View className={TOPIC_POST_LINK_CARD_CLASS}>{children}</View>,
	TakesCard: ({ children }: { children: ReactNode }) => <View className={TOPIC_POST_TAKES_CARD_CLASS}>{children}</View>,
	BodyCard: ({ children }: { children: ReactNode }) => <View className={TOPIC_POST_BODY_CARD_CLASS}>{children}</View>,
	CommentThreadSection: ({ children }: { children: ReactNode }) => (
		<CollapsibleSectionSkeleton>
			<View className={cn(INFO_CARD_CLASS, "gap-3")}>{children}</View>
		</CollapsibleSectionSkeleton>
	),
}

// the card of the takes: Carl's Take with his avatar, its play button, and its author's Regenerate, then a link Topic
// Post's author's take
function TopicPostTakesCard({ carlsTake, authorTake }: TopicPostTakesProps) {
	return (
		<View className={TOPIC_POST_TAKES_CARD_CLASS}>
			{/* Carl's summary written out a word at a time, Carl reading while it has none, or the line its author reads if
			    no take came */}
			{carlsTake && (
				<View>
					{/* Carl's avatar, the heading, and the play button, and the author's Regenerate at the right */}
					<View className="mb-2 flex-row items-center justify-between gap-2">
						<View className="shrink flex-row items-center gap-2">
							<HostAvatar speaker="host" />
							<Text
								accessibilityRole="header"
								style={toTypeRoleStyle("sectionLabel")}
								className="shrink text-muted-foreground"
							>
								{carlsTake.title}
							</Text>
							{carlsTake.playback && <SpeechPlaybackButton {...carlsTake.playback} />}
						</View>
						{carlsTake.onRegenerate && (
							<Button
								accessibilityLabel={carlsTake.regenerateLabel}
								variant="outline"
								size="sm"
								onPress={carlsTake.onRegenerate}
							>
								<Icon as={RefreshCw} className="size-4" />
								<Text>{carlsTake.regenerateLabel}</Text>
							</Button>
						)}
					</View>
					{carlsTake.summary && <WordByWordText isFullLength>{carlsTake.summary}</WordByWordText>}
					{!carlsTake.summary && carlsTake.isReading && (
						<ShimmerText className="self-start">{carlsTake.readingLabel}</ShimmerText>
					)}
					{!carlsTake.summary && !carlsTake.isReading && (
						<Text className="text-sm text-muted-foreground">{carlsTake.noTakeLabel}</Text>
					)}
				</View>
			)}
			{/* the author's note under their avatar and name */}
			{authorTake && (
				<View>
					<View className="mb-2 flex-row items-center gap-2">
						<Avatar
							imageUrl={toUserAvatarImagePath(authorTake.author.userId, authorTake.author.avatarVersion)}
							ownerId={authorTake.author.userId}
							name={authorTake.author.username}
							size={24}
						/>
						<Text
							accessibilityRole="header"
							style={toTypeRoleStyle("sectionLabel")}
							className="shrink text-muted-foreground"
						>
							{authorTake.title}
						</Text>
					</View>
					<Text className="text-card-foreground text-sm">{authorTake.noteText}</Text>
				</View>
			)}
		</View>
	)
}
