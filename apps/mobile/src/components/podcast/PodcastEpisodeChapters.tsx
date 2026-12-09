import { PodcastEpisodeChapterStatus } from "@carlnotes/core/components/PodcastEpisodeChapterStatus"
import {
	type ChapterTopicFeed,
	isPodcastEpisodeChapterRatable,
	type PodcastEpisodeChapterRowProps,
	type PodcastEpisodeChaptersProps,
	PodcastEpisodeChapters as SharedPodcastEpisodeChapters,
	toChapterInspectionFindingId,
	toPodcastEpisodeChapterPermalink,
	toPodcastEpisodeChapterSourceLabel,
	toPodcastEpisodeChapterTimesLabel,
} from "@carlnotes/core/components/PodcastEpisodeChapters"
import { usePodcastEpisodeChapterRating } from "@carlnotes/core/hooks/usePodcastEpisodeChapterRating"
import { playPodcastEpisode } from "@carlnotes/core/stores/podcastEpisodePlayerStore"
import { cn } from "@carlnotes/nightshift/classNames"
import { MoreHorizontal } from "lucide-react-native"
import { type ComponentRef, type ReactNode, useRef, useState } from "react"
import { Pressable, View } from "react-native"
import { AnchorLink } from "@/components/common/AnchorLink"
import { RatingThumbs } from "@/components/common/RatingThumbs"
import { Sheet } from "@/components/common/Sheet"
import { InspectionFindingPopup } from "@/components/inspection/InspectionFindingPopup"
import { Button, toTouchTargetHitSlop } from "@/components/primitives/button"
import { Icon } from "@/components/primitives/icon"
import { Text } from "@/components/primitives/text"
import { TopicResourceInfo } from "@/components/topic/TopicResourceInfo"
import { useTopicResourceInfo } from "@/providers/TopicResourceInfoProvider"
import { PodcastEpisodeChapterPill } from "./PodcastEpisodePill"

export type { ChapterTopicFeed } from "@carlnotes/core/components/PodcastEpisodeChapters"

const ChapterList = ({ children }: { children: ReactNode }) => (
	<View className="-mx-4" accessibilityLabel="Chapters">
		{children}
	</View>
)

/**
 * Adapts the shared chapter list to platform Finding readers and chapter action sheets. A row opens its topic finding's
 * note, or the popup of the Inspection Finding it narrates, and its title and its pill play the chapter.
 */
export function PodcastEpisodeChapters(props: PodcastEpisodeChaptersProps<ChapterTopicFeed>) {
	return <SharedPodcastEpisodeChapters {...props} List={ChapterList} Row={PodcastEpisodeChapterRow} />
}

// keep chapter play controls independent from the Finding reader, the Inspection Finding's popup, and orphan-chapter
// actions
function PodcastEpisodeChapterRow({
	podcastEpisode,
	chapter,
	isPlayerChapter,
	isHiddenUntilExpanded,
	isLastVisible,
	chapterTopicFeed,
}: PodcastEpisodeChapterRowProps<ChapterTopicFeed>) {
	// the screen's finding reader, the trigger it returns focus to, the open sheets, and the chapter's own rating
	const { topic, topicFeedHandlers, topicFindings, isRatable, isBookmarkable } = chapterTopicFeed
	const info = useTopicResourceInfo()
	const triggerRef = useRef<ComponentRef<typeof View>>(null)
	const [isActionsOpen, setIsActionsOpen] = useState(false)
	const [isLocalInfoOpen, setIsLocalInfoOpen] = useState(false)
	const { rating, isSaving, rate } = usePodcastEpisodeChapterRating(podcastEpisode.id, chapter)

	// the chapter's topic finding if the user sees it or the Inspection Finding it narrates, which its note or popup
	// shows
	const finding = topicFindings.find((finding) => finding.findingId === chapter.findingId)
	const inspectionFindingId = toChapterInspectionFindingId(chapter, chapterTopicFeed)
	const hasNote = Boolean(finding || inspectionFindingId)
	const source = toPodcastEpisodeChapterSourceLabel(chapter)
	const sourceAccessibilityLabel = inspectionFindingId
		? undefined
		: `Open topic finding for chapter ${chapter.position + 1}: ${chapter.title}`
	const chapterStatusLabel = <PodcastEpisodeChapterStatus topicId={topic.id} chapter={chapter} shouldAppendSeparator />
	const chapterPermalink = toPodcastEpisodeChapterPermalink(chapter)
	const canRateChapter = isRatable && isPodcastEpisodeChapterRatable(chapter)
	const handleOpenFinding = (): void => {
		if (finding && info) {
			info.open({
				resource: finding,
				topic: { ...topic, canRate: isRatable, canBookmark: isBookmarkable },
				latestPodcastEpisode: podcastEpisode,
				topicFeedHandlers,
				triggerRef,
			})
		} else if (hasNote) {
			setIsLocalInfoOpen(true)
		}
	}
	if (isHiddenUntilExpanded) {
		return null
	}
	return (
		<Pressable
			accessible={false}
			onPress={() => (hasNote ? handleOpenFinding() : void playPodcastEpisode(podcastEpisode, chapter.startSeconds))}
			className={cn(
				"relative flex-row items-center",
				!isLastVisible && "border-b border-dashed border-separator-strong",
				isPlayerChapter && "bg-accent",
			)}
		>
			{/* chapter number */}
			<Text
				className={cn(
					"w-9 text-center font-display text-sm text-muted-foreground",
					isPlayerChapter && "font-bold text-link",
				)}
			>
				{chapter.position + 1}
			</Text>
			<View className="min-w-0 flex-1 py-3 pr-3">
				{/* play from chapter title */}
				<Pressable
					accessibilityRole="button"
					accessibilityLabel={`Play chapter ${chapter.position + 1}: ${chapter.title}`}
					accessibilityState={{ selected: isPlayerChapter }}
					hitSlop={toTouchTargetHitSlop(20)}
					onPress={(event) => {
						event.stopPropagation()
						void playPodcastEpisode(podcastEpisode, chapter.startSeconds)
					}}
				>
					<Text numberOfLines={1} className={cn("text-sm font-bold", isPlayerChapter && "text-link")}>
						{chapter.title}
					</Text>
				</Pressable>
				{/* Finding and playback pill, which wrap under the source on a narrow line */}
				<View className="flex-row flex-wrap items-center gap-x-1.5 gap-y-1">
					{hasNote ? (
						<Pressable
							ref={triggerRef}
							accessibilityRole="button"
							accessibilityLabel={sourceAccessibilityLabel}
							className="min-w-0 shrink"
							hitSlop={toTouchTargetHitSlop(20)}
							onPress={(event) => {
								event.stopPropagation()
								handleOpenFinding()
							}}
						>
							<Text numberOfLines={1} className="text-xs text-muted-foreground">
								{chapterStatusLabel}
								{source}
							</Text>
						</Pressable>
					) : chapterPermalink ? (
						// show the status before the file link and chapter times
						<View className="min-w-0 shrink flex-row items-center">
							<Text className="text-xs text-muted-foreground">{chapterStatusLabel}</Text>
							<AnchorLink
								href={chapterPermalink.url}
								accessibilityLabel={`Open ${chapterPermalink.label} on GitHub`}
								className="min-w-0 shrink"
								hitSlop={toTouchTargetHitSlop(20)}
							>
								<Text numberOfLines={1} className="text-xs text-muted-foreground underline">
									{chapterPermalink.label}
								</Text>
							</AnchorLink>
							<Text className="shrink-0 text-xs text-muted-foreground">
								{` · ${toPodcastEpisodeChapterTimesLabel(chapter)}`}
							</Text>
						</View>
					) : (
						<Text numberOfLines={1} className="min-w-0 shrink text-xs text-muted-foreground">
							{chapterStatusLabel}
							{source}
						</Text>
					)}
					<PodcastEpisodeChapterPill podcastEpisode={podcastEpisode} chapter={chapter} />
				</View>
			</View>
			{/* chapter actions */}
			{canRateChapter && (
				<Button
					variant="ghost"
					size="icon"
					accessibilityLabel={`Chapter ${chapter.position + 1} actions`}
					onPress={(event) => {
						event.stopPropagation()
						setIsActionsOpen(true)
					}}
				>
					<Icon as={MoreHorizontal} />
				</Button>
			)}
			{/* the note of the chapter's topic finding, or the popup of its Inspection Finding */}
			{isLocalInfoOpen && finding && (
				<TopicResourceInfo
					resource={finding}
					topic={{ ...topic, canRate: isRatable, canBookmark: isBookmarkable }}
					latestPodcastEpisode={podcastEpisode}
					topicFeedHandlers={topicFeedHandlers}
					triggerRef={triggerRef}
					onClose={() => setIsLocalInfoOpen(false)}
				/>
			)}
			{isLocalInfoOpen && inspectionFindingId && (
				<InspectionFindingPopup
					topic={topic}
					inspectionFindingId={inspectionFindingId}
					isRatable={isRatable}
					podcastEpisode={podcastEpisode}
					chapter={chapter}
					triggerRef={triggerRef}
					onClose={() => setIsLocalInfoOpen(false)}
				/>
			)}
			{/* action sheets */}
			{isActionsOpen && (
				<Sheet title={`Chapter ${chapter.position + 1}`} onClose={() => setIsActionsOpen(false)}>
					<Text className="mb-3 text-base font-bold">{chapter.title}</Text>
					<AnchorLink href={chapter.sourceUrl} accessibilityLabel="Open chapter source" className="mb-3">
						<Text className="text-sm text-link">{source}</Text>
					</AnchorLink>
					<View className="flex-row gap-2">
						<RatingThumbs
							rating={rating}
							isDisabled={isSaving}
							onRate={(next) => void rate(next)}
							ariaLabelSuffix={`, chapter ${chapter.position + 1}`}
						/>
					</View>
				</Sheet>
			)}
		</Pressable>
	)
}
