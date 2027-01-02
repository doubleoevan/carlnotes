import { authClient } from "@carlnotes/client/authClient"
import type { FindingSkill } from "@carlnotes/contracts/findings"
import type { PodcastEpisode } from "@carlnotes/contracts/podcast"
import { toHostWithoutWww } from "@carlnotes/contracts/seo"
import { SITE_URL } from "@carlnotes/contracts/site"
import type { CommentThreadResponse } from "@carlnotes/contracts/social"
import { toPlainText } from "@carlnotes/contracts/spokenText"
import { toOneLineText } from "@carlnotes/contracts/text"
import { toTopicKindDefinition } from "@carlnotes/contracts/topicKinds"
import { useFindingTopic } from "@carlnotes/core/hooks/useFindingTopic"
import { useSubjectReportFlag } from "@carlnotes/core/hooks/useSubjectReport"
import { useTopicFindingNotePlayback } from "@carlnotes/core/hooks/useTopicScanNotePlayback"
import { toDateLabel } from "@carlnotes/core/lib/labels"
import { EMPTY_TOPIC_FINDING_NOTE, TOPIC_NOTE_LABEL } from "@carlnotes/core/lib/topicFindingCopy"
import { isFindingRatedDown } from "@carlnotes/core/lib/topicFindingFilters"
import { toNotesMarkdown, toTopicFindingNoteMarkdownOptions } from "@carlnotes/core/lib/topicScanRecap"
import { togglePodcastEpisodeFindingPlayback } from "@carlnotes/core/stores/podcastEpisodePlayActions"
import { Bookmark, Check, Circle, ExternalLink, Flag } from "lucide-react-native"
import { Text, View } from "react-native"
import { toActiveIconProps } from "@/activeIconProps"
import { CoffeeLoading } from "@/components/branding/CoffeeLoading"
import { SpeechPlaybackButton } from "@/components/chat/SpeechPlaybackButton"
import { AnchorLink } from "@/components/common/AnchorLink"
import { ReportIssueDialog } from "@/components/common/ReportIssueDialog"
import { ScrollBox } from "@/components/common/ScrollBox"
import { ShareMarkdownButton } from "@/components/common/ShareMarkdownButton"
import { Sheet, type SheetProps } from "@/components/common/Sheet"
import { Button, toTouchTargetHitSlop } from "@/components/primitives/button"
import { Icon } from "@/components/primitives/icon"
import { Text as ButtonText } from "@/components/primitives/text"
import { ReactionRow } from "@/components/social/ReactionRow"
import { SocialSection } from "@/components/social/SocialSection"
import { toTypeRoleStyle } from "@/typeRoleStyles"
import { captureVisitEvent, toPublicTopicProperties } from "@/visitAnalytics"
import { FindingLinkPreview } from "./FindingLinkPreview"
import { FindingSkillAction } from "./FindingSkillAction"
import { FindingTopicRow } from "./FindingTopicRow"
import { TopicByline } from "./TopicByline"
import { TopicFindingRating } from "./TopicFindingRating"
import { ResourceMetadata } from "./TopicFindingSummary"
import { TopicInfoSection } from "./TopicInfoSection"
import type { TopicResourceProps } from "./TopicResource"

// a sheet keeps the row's confirmed and pending state live. a supplied comment thread keeps stories offline
export type TopicResourceInfoProps = TopicResourceProps &
	Pick<SheetProps, "triggerRef" | "onClose"> & { isSignedIn?: boolean; commentThread?: CommentThreadResponse }

/**
 * Presents the web's finding details and actions in a native sheet.
 */
export function TopicResourceInfo(props: TopicResourceInfoProps) {
	// resolve action visibility from the current session or story override
	const { data: session } = authClient().useSession()
	const isSignedIn = props.isSignedIn ?? Boolean(session)

	// record source openings and inline playback as views
	const { resource, topic, topicFindingRank, topicFeedHandlers, triggerRef, onClose } = props
	// Use the Topic's episode for direct links and preserve an explicit episode from a chapter page.
	const { latestPodcastEpisode = topic.latestPodcastEpisode } = props
	const title = toOneLineText(toPlainText(resource.title ?? "")) || resource.url
	const handleOpen = (): void => topicFeedHandlers.openTopicFinding(resource.findingId)
	const findingTarget = { kind: "finding", id: resource.findingId } as const
	// a link or a podcast episode chapter can still open a finding rated thumbs down, which has no reactions or comments
	const isSocialShown = !isFindingRatedDown(resource)
	const reportFlag = useSubjectReportFlag({ subjectKind: "finding", subjectId: resource.findingId })
	const handleTitlePress = (): void => {
		// report the explicit source click using the same public-topic rule as web
		captureVisitEvent("visit_finding_clicked", {
			host: toHostWithoutWww(resource.url),
			...toPublicTopicProperties(topic),
		})
		handleOpen()
	}
	const markdown = toNotesMarkdown({ ...toTopicFindingNoteMarkdownOptions(topic, resource), origin: SITE_URL })
	return (
		<Sheet title={toTopicKindDefinition(topic).findingLabels.popupHeading} triggerRef={triggerRef} onClose={onClose}>
			{/* the source title and metadata */}
			<View className="mb-3 flex-row items-start gap-2.5">
				{topicFindingRank != null ? (
					<Text style={toTypeRoleStyle("sectionLabel")} className="pt-3 text-muted-foreground">
						{topicFindingRank}
					</Text>
				) : null}
				<View className="flex-1 gap-1">
					{/* the title, and the Skill of the finding's package at the far right.
					    the title keeps a third of the row, so a wider action wraps below it, as it does with large text */}
					<View className="flex-row flex-wrap items-start gap-x-3">
						<View className="min-w-1/3 flex-1 items-start">
							<AnchorLink
								href={resource.url}
								accessibilityLabel={`Open ${title}`}
								onPress={handleTitlePress}
								hitSlop={toTouchTargetHitSlop(44)}
								className="min-h-11 flex-row items-center gap-1 active:opacity-75"
							>
								<Text style={toTypeRoleStyle("label")} className="shrink text-link">
									{title}
								</Text>
								<Icon as={ExternalLink} className="size-3.5 text-link" />
							</AnchorLink>
						</View>
						<FindingSkillAction
							finding={resource}
							onOpen={onClose}
							className="ml-auto min-h-11 max-w-full justify-center"
						/>
					</View>
					<ResourceMetadata resource={resource} latestPodcastEpisode={latestPodcastEpisode} />
					{isSocialShown ? (
						<ReactionRow
							target={findingTarget}
							summary={resource.reactions}
							isSignedIn={isSignedIn}
							onSummaryChange={(reactions) =>
								topicFeedHandlers.keepTopicFindingReactions(resource.findingId, reactions)
							}
						/>
					) : null}
				</View>
			</View>
			<FindingLinkPreview findingId={resource.findingId} linkPreview={props.linkPreview} onOpen={handleOpen} />
			{/* keep actions in reach below the same bounded notes as the web */}
			<TopicFindingNoteLabel topicId={topic.id} topicFinding={resource} isSignedIn={isSignedIn} />
			<ScrollBox
				scrollToTopOn={resource.findingId}
				copyMarkdown={markdown}
				actions={<ShareMarkdownButton markdown={markdown} />}
			>
				<Text selectable style={toTypeRoleStyle("body")} className="text-popover-foreground">
					{toPlainText(resource.relevanceExplanation) || EMPTY_TOPIC_FINDING_NOTE}
				</Text>
			</ScrollBox>
			{/* the Skill of the finding's package, then the topic the finding belongs to, each over a divider */}
			{resource.skill ? <FindingSkillSection skill={resource.skill} onClose={onClose} /> : null}
			<FindingTopicSection
				topic={topic}
				latestPodcastEpisode={latestPodcastEpisode ?? null}
				findingId={resource.findingId}
				onClose={onClose}
			/>
			<View className="my-3 flex-row justify-between gap-4">
				<View className="gap-1">
					<Text style={toTypeRoleStyle("sectionLabel")} className="text-muted-foreground">
						Fetched
					</Text>
					<Text style={toTypeRoleStyle("body")} className="text-popover-foreground">
						{toDateLabel(resource.fetchedAt)}
					</Text>
				</View>
				<View className="items-end gap-1">
					<Text style={toTypeRoleStyle("sectionLabel")} className="text-muted-foreground">
						Views
					</Text>
					<Text style={toTypeRoleStyle("body")} className="text-popover-foreground">
						{resource.viewCount.toLocaleString()}
					</Text>
				</View>
			</View>
			{/* permission-aware actions keep the same order and words as the web */}
			{isSignedIn && (
				<View
					className="gap-3 border-t border-dashed border-separator-strong pt-3"
					accessibilityState={{ busy: props.isPending }}
				>
					{topic.canRate ? <TopicFindingRating {...props} /> : null}
					<FindingActions {...props} />
				</View>
			)}
			{/* the finding's comment thread, which loads as the sheet opens */}
			{isSocialShown ? (
				<View className="-mt-4">
					<SocialSection
						target={findingTarget}
						firstPage={props.commentThread}
						isSignedIn={isSignedIn}
						topicId={topic.id}
						isTopicOwner={"isTopicOwner" in topic && topic.isTopicOwner}
					/>
				</View>
			) : null}
			{/* a signed-in user's flag of the finding itself */}
			{isSignedIn && (
				<Button
					variant="ghost"
					className="-mt-3 self-start px-0"
					accessibilityLabel={reportFlag.label}
					onPress={reportFlag.press}
				>
					<Icon as={Flag} {...toActiveIconProps(reportFlag.isReported)} />
					<ButtonText>{reportFlag.label}</ButtonText>
				</Button>
			)}
			{reportFlag.isReporting && (
				<ReportIssueDialog
					subjectKind="finding"
					subjectId={resource.findingId}
					subjectLabel={title}
					onClose={reportFlag.closeReport}
				/>
			)}
		</Sheet>
	)
}

// the Skill of the finding's package over a divider, with the play button of its latest podcast episode and the button
// of its latest film
function FindingSkillSection({ skill, onClose }: { skill: FindingSkill; onClose: () => void }) {
	return (
		<TopicInfoSection
			className="border-b border-dashed border-separator-strong pt-3 pb-3"
			label={toTopicKindDefinition(skill).topicKindLabel}
		>
			<FindingTopicRow
				topic={skill}
				image={skill.image}
				podcastEpisode={skill.latestPodcastEpisode}
				topicVideoPodcastEpisode={skill.latestTopicVideoPodcastEpisode}
				onOpen={onClose}
			/>
		</TopicInfoSection>
	)
}

// the finding's topic over a divider, with its byline and a play button that starts the finding's chapter.
// a loading mug takes the row's place while the byline and the image load
function FindingTopicSection({
	topic,
	latestPodcastEpisode,
	findingId,
	onClose,
}: {
	topic: TopicResourceProps["topic"]
	// the topic's latest podcast episode, whose play button follows the topic's name
	latestPodcastEpisode: PodcastEpisode | null
	// the finding whose chapter the play button starts, or the whole podcast episode if no chapter narrates it
	findingId: string
	// closes the sheet on a press of either link
	onClose: () => void
}) {
	const { findingTopic, isLoading } = useFindingTopic({ topicId: topic.id, knownFields: topic })
	// the byline's 44pt touch target already leaves space under the row, so the bottom padding is smaller than the top
	return (
		<TopicInfoSection className="border-b border-dashed border-separator-strong pt-3 pb-1" label="Topic">
			{isLoading ? (
				<CoffeeLoading className="min-h-12" />
			) : (
				<FindingTopicRow
					topic={topic}
					image={findingTopic?.image ?? null}
					podcastEpisode={latestPodcastEpisode}
					onPlay={
						latestPodcastEpisode
							? () => togglePodcastEpisodeFindingPlayback(latestPodcastEpisode, findingId)
							: undefined
					}
					byline={findingTopic ? <TopicByline topic={findingTopic} isInset={false} /> : null}
					onOpen={onClose}
				/>
			)}
		</TopicInfoSection>
	)
}

// keep bookmarked and consumed state independent
function FindingActions({ resource, topic, topicFeedHandlers, isPending }: TopicResourceProps) {
	// allow removal after topic permissions change
	const hasBookmarkAccess = "canBookmark" in topic ? topic.canBookmark : topic.isTopicOwner || topic.isTeamMember
	const canBookmark = hasBookmarkAccess || resource.isBookmarked
	const bookmarkLabel = resource.isBookmarked ? "Remove bookmark" : "Bookmark"
	const readLabel = resource.isConsumed ? "Mark unread" : "Mark read"
	return (
		<View className="gap-2">
			<View className="flex-row flex-wrap items-center justify-between gap-2">
				{canBookmark ? (
					<Button
						variant="ghost"
						className="px-0"
						accessibilityLabel={bookmarkLabel}
						accessibilityState={{ selected: resource.isBookmarked }}
						disabled={isPending}
						onPress={() => topicFeedHandlers.bookmarkTopicFinding(resource.findingId, !resource.isBookmarked)}
					>
						<Icon as={Bookmark} {...toActiveIconProps(resource.isBookmarked, "size-4")} />
						<ButtonText>{bookmarkLabel}</ButtonText>
					</Button>
				) : null}
				<Button
					variant="ghost"
					className="ml-auto px-0"
					accessibilityLabel={readLabel}
					accessibilityState={{ selected: resource.isConsumed }}
					disabled={isPending}
					onPress={() => topicFeedHandlers.consumeTopicFinding(resource.findingId, !resource.isConsumed)}
				>
					<Icon as={resource.isConsumed ? Circle : Check} />
					<ButtonText>{readLabel}</ButtonText>
				</Button>
			</View>
			{isPending ? (
				<Text accessibilityLiveRegion="polite" style={toTypeRoleStyle("caption")} className="text-muted-foreground">
					Saving…
				</Text>
			) : null}
		</View>
	)
}

// keep playback separate from the title link and the copy and share actions
function TopicFindingNoteLabel({
	topicId,
	topicFinding,
	isSignedIn,
}: {
	topicId: string
	topicFinding: TopicResourceInfoProps["resource"]
	isSignedIn: boolean
}) {
	const topicFindingNotePlayback = useTopicFindingNotePlayback(topicId, topicFinding, isSignedIn)
	return (
		<View className="mb-1 flex-row items-center gap-1">
			<Text style={toTypeRoleStyle("sectionLabel")} className="text-muted-foreground">
				{TOPIC_NOTE_LABEL}
			</Text>
			{topicFindingNotePlayback && <SpeechPlaybackButton {...topicFindingNotePlayback} />}
		</View>
	)
}
