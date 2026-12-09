import type { PodcastEpisode, PodcastEpisodeChapter } from "@carlnotes/contracts/podcast"
import { toHostWithoutWww } from "@carlnotes/contracts/seo"
import { PodcastEpisodeChapterStatus } from "@carlnotes/core/components/PodcastEpisodeChapterStatus"
import {
	type ChapterTopicFeed,
	toChapterInspectionFindingId,
	toPodcastEpisodeChapterSourceLink,
} from "@carlnotes/core/components/PodcastEpisodeChapters"
import { toPodcastEpisodeChaptersTableColumns } from "@carlnotes/core/lib/podcastEpisodeChaptersTableColumns"
import { togglePodcastEpisodeChapterPlayback } from "@carlnotes/core/stores/podcastEpisodePlayActions"
import { usePlayerChapterPosition, usePodcastEpisodePlayer } from "@carlnotes/core/stores/podcastEpisodePlayerStore"
import { cn } from "@carlnotes/nightshift/classNames"
import { Pause, Play } from "lucide-react-native"
import { type ComponentRef, useRef, useState } from "react"
import { Pressable, View } from "react-native"
import { AnchorLink } from "@/components/common/AnchorLink"
import { InspectionFindingPopup } from "@/components/inspection/InspectionFindingPopup"
import { RepositoryHostIcon } from "@/components/inspection/inspectionFindingElements"
import { Button } from "@/components/primitives/button"
import { Icon } from "@/components/primitives/icon"
import { Text } from "@/components/primitives/text"
import { DataTable } from "@/components/table/DataTable"
import { useTopicResourceInfo } from "@/providers/TopicResourceInfoProvider"
import { PodcastEpisodeVideoButton } from "./PodcastEpisodeVideoButton"

/**
 * Adapts the shared chapter columns to the chapter table and source sheet at tablet width.
 */
export function PodcastEpisodeChaptersTable({
	podcastEpisode,
	chapterTopicFeed,
}: {
	podcastEpisode: PodcastEpisode
	chapterTopicFeed: ChapterTopicFeed
}) {
	const columns = toPodcastEpisodeChaptersTableColumns({
		chapters: podcastEpisode.chapters,
		renderText: (text) => <Text className="text-sm text-muted-foreground">{text}</Text>,
		renderTitle: (chapter) => <ChapterTitle podcastEpisode={podcastEpisode} chapter={chapter} />,
		renderInspectionFindingStatus: (chapter) => (
			<Text className="text-sm text-muted-foreground">
				<PodcastEpisodeChapterStatus topicId={chapterTopicFeed.topic.id} chapter={chapter} />
			</Text>
		),
		renderChapterSource: (chapter) => (
			<ChapterSource podcastEpisode={podcastEpisode} chapter={chapter} feed={chapterTopicFeed} />
		),
	})
	return (
		<DataTable
			rows={podcastEpisode.chapters}
			columns={columns}
			getRowId={(chapter) => String(chapter.position)}
			valueByKey={{}}
		/>
	)
}

// keep chapter playback separate from opening its source
function ChapterTitle({ podcastEpisode, chapter }: { podcastEpisode: PodcastEpisode; chapter: PodcastEpisodeChapter }) {
	const isCurrent = usePlayerChapterPosition(podcastEpisode.id) === chapter.position
	const { isPlaying, format } = usePodcastEpisodePlayer()
	const isCurrentAudio = isCurrent && format === "audio"
	const isChapterPlaying = isCurrentAudio && isPlaying
	return (
		<View className="flex-row items-center gap-3">
			{podcastEpisode.video && (
				<PodcastEpisodeVideoButton
					podcastEpisode={podcastEpisode}
					label={`Play film from chapter ${chapter.position + 1}`}
					surface="chapter"
					size="chapter"
					startSeconds={chapter.startSeconds}
				/>
			)}
			<Button
				size="icon"
				variant={isCurrentAudio ? "default" : "secondary"}
				className="rounded-full"
				accessibilityLabel={`${isChapterPlaying ? "Pause" : "Play"} chapter ${chapter.position + 1}`}
				onPress={() => void togglePodcastEpisodeChapterPlayback(podcastEpisode, chapter)}
			>
				<Icon
					as={isChapterPlaying ? Pause : Play}
					className={cn("size-4", !isCurrentAudio && "text-link")}
					fill="currentColor"
				/>
			</Button>
			<Text className="min-w-0 flex-1 text-sm font-semibold">{chapter.title}</Text>
		</View>
	)
}

// use the same screen-level reader as the chapter list and feed
function ChapterSource({
	podcastEpisode,
	chapter,
	feed,
}: {
	podcastEpisode: PodcastEpisode
	chapter: PodcastEpisodeChapter
	feed: ChapterTopicFeed
}) {
	// the screen's finding reader, the trigger it returns focus to, whether the popup is open, and the topic finding
	const info = useTopicResourceInfo()
	const triggerRef = useRef<ComponentRef<typeof View>>(null)
	const [isPopupOpen, setIsPopupOpen] = useState(false)
	const finding = feed.topicFindings.find((item) => item.findingId === chapter.findingId)

	// an inspection chapter's file and lines open the popup of the Inspection Finding it narrates
	const inspectionFindingId = toChapterInspectionFindingId(chapter, feed)
	if (inspectionFindingId) {
		const sourceLabel = toPodcastEpisodeChapterSourceLink(chapter)?.label ?? chapter.title
		return (
			<>
				<Pressable
					ref={triggerRef}
					accessibilityRole="button"
					accessibilityLabel={`Details for ${sourceLabel}`}
					accessibilityState={{ expanded: isPopupOpen }}
					onPress={() => setIsPopupOpen(true)}
					className="min-h-11 flex-row items-center gap-1.5 active:opacity-75"
				>
					<RepositoryHostIcon host="github.com" />
					<Text className="min-w-0 shrink text-sm" numberOfLines={2}>
						{sourceLabel}
					</Text>
				</Pressable>
				{isPopupOpen && (
					<InspectionFindingPopup
						topic={feed.topic}
						inspectionFindingId={inspectionFindingId}
						isRatable={feed.isRatable}
						podcastEpisode={podcastEpisode}
						chapter={chapter}
						triggerRef={triggerRef}
						onClose={() => setIsPopupOpen(false)}
					/>
				)}
			</>
		)
	}

	// a chapter with no topic finding links to its source: a finding chapter's file and lines, a Scan chapter's host,
	// or nothing for an inspection chapter that names no lines
	if (!finding) {
		const sourceLink = toPodcastEpisodeChapterSourceLink(chapter)
		if (!sourceLink) {
			return null
		}
		return (
			<AnchorLink href={sourceLink.url} accessibilityLabel={sourceLink.label}>
				<Text className="text-sm text-link">{sourceLink.label}</Text>
			</AnchorLink>
		)
	}
	return (
		<Pressable
			ref={triggerRef}
			accessibilityRole="button"
			accessibilityLabel={`Details for ${finding.title}`}
			onPress={() =>
				info?.open({
					resource: finding,
					topic: { ...feed.topic, canRate: feed.isRatable, canBookmark: feed.isBookmarkable },
					latestPodcastEpisode: podcastEpisode,
					topicFeedHandlers: feed.topicFeedHandlers,
					triggerRef,
				})
			}
		>
			<Text className="text-sm" numberOfLines={2}>
				{finding.title}
			</Text>
			<Text className="text-xs text-muted-foreground">{toHostWithoutWww(finding.url)}</Text>
		</Pressable>
	)
}
