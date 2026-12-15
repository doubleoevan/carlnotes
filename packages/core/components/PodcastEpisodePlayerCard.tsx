import type { PodcastEpisode } from "@carlnotes/contracts/podcast"
import { type ComponentType, type ReactNode, useState } from "react"
import { toChapterIndexAt } from "../lib/podcastEpisodePlayback"
import { visitAction } from "../lib/visitActions"
import {
	playPodcastEpisodeAudio,
	togglePlayback,
	toPodcastEpisodePlayerState,
	usePlayerPositionSeconds,
	usePodcastEpisodePlayer,
} from "../stores/podcastEpisodePlayerStore"
import { SHOWN_CHAPTER_COUNT } from "./PodcastEpisodeChapters"
import type { PodcastEpisodeDetailsProps } from "./PodcastEpisodeDetails"

// the player layout uses each app's existing controls and rendering primitives
export type PodcastEpisodePlayerCardElements<T> = {
	Group: ComponentType<{ children: ReactNode; className?: string }>
	Card: ComponentType<{ children: ReactNode }>
	PlayButton: ComponentType<{ podcastEpisode: PodcastEpisode; size: "lg"; isPlaying: boolean; onPress: () => void }>
	Details: ComponentType<PodcastEpisodeDetailsProps>
	Controls: ComponentType<{ podcastEpisode: PodcastEpisode; playbackRate: number }>
	SeekBar: ComponentType<{ podcastEpisode: PodcastEpisode; positionSeconds: number; isPodcastEpisodeLoaded: boolean }>
	Chapters: ComponentType<{
		podcastEpisode: PodcastEpisode
		playerChapterIndex: number | null
		isExpanded: boolean
		chapterTopicFeed: T
	}>
	FeedButton: ComponentType<{ onPress: () => void; className: string; label: string }>
	More: ComponentType<{ isExpanded: boolean; moreLabel: string; onToggle: () => void; className?: string }>
	Feedback: ComponentType<{ isLoading: boolean; errorMessage: string | null }>
	// the count of the workspaces an inspection podcast episode's Inspection read, which each app pins to the card's top
	// right corner
	Workspaces: ComponentType<{ modulePaths: string[] }>
}

/**
 * Composes one player card, its loaded controls, segmented seek bar, and expandable chapters for both apps.
 */
export function PodcastEpisodePlayerCard<T>({
	podcastEpisode,
	podcastEpisodePath,
	chapterTopicFeed,
	onOpenPodcastFeedDialog,
	elements: { Group, Card, PlayButton, Details, Controls, SeekBar, Chapters, FeedButton, More, Feedback, Workspaces },
}: {
	podcastEpisode: PodcastEpisode
	podcastEpisodePath?: string
	chapterTopicFeed: T
	// opens the podcast feed dialog from the card's Subscribe buttons, or undefined for a page that shows Subscribe itself
	onOpenPodcastFeedDialog?: () => void
	elements: PodcastEpisodePlayerCardElements<T>
}) {
	// show live progress only for the loaded episode, whose position its audio and its film share
	const player = usePodcastEpisodePlayer()
	const isLoaded = player.podcastEpisode?.id === podcastEpisode.id
	const isAudioLoaded = isLoaded && player.format === "audio"
	const shownPosition = isLoaded ? toPodcastEpisodePlayerState().positionSeconds : podcastEpisode.progressSeconds
	const chapterIndex = toChapterIndexAt(podcastEpisode.chapters, shownPosition)
	const [isExpanded, setIsExpanded] = useState(false)
	const hiddenChapterCount = podcastEpisode.chapters.length - SHOWN_CHAPTER_COUNT
	const modulePaths = podcastEpisode.inspectionModulePaths ?? []
	return (
		<>
			<Card>
				{/* episode identity and playback controls */}
				<Group className="flex flex-row flex-wrap items-center gap-4">
					<Group className="flex min-w-0 flex-[1_1_18rem] flex-row items-center gap-4">
						<PlayButton
							podcastEpisode={podcastEpisode}
							size="lg"
							isPlaying={isAudioLoaded && player.isPlaying}
							onPress={() => {
								visitAction("visit_episode_control", { action: "playToggle" })
								if (isAudioLoaded) {
									togglePlayback()
								} else {
									void playPodcastEpisodeAudio(podcastEpisode)
								}
							}}
						/>
						<Details
							podcastEpisode={podcastEpisode}
							podcastEpisodePath={podcastEpisodePath}
							playerChapterIndex={isLoaded ? chapterIndex : null}
						/>
					</Group>
					<Group className="flex shrink-0 flex-row items-center gap-1.5">
						{isLoaded && <Controls podcastEpisode={podcastEpisode} playbackRate={player.playbackRate} />}
						{onOpenPodcastFeedDialog && (
							<FeedButton onPress={onOpenPodcastFeedDialog} className="hidden sm:flex" label="Subscribe" />
						)}
					</Group>
				</Group>
				{/* playback feedback, progress, and chapter actions */}
				{isLoaded && <Feedback isLoading={player.isLoading} errorMessage={player.errorMessage} />}
				{isLoaded ? (
					<LoadedSeekBar podcastEpisode={podcastEpisode} SeekBar={SeekBar} />
				) : (
					<SeekBar podcastEpisode={podcastEpisode} positionSeconds={shownPosition} isPodcastEpisodeLoaded={false} />
				)}
				<Chapters
					podcastEpisode={podcastEpisode}
					playerChapterIndex={isLoaded ? chapterIndex : null}
					isExpanded={isExpanded}
					chapterTopicFeed={chapterTopicFeed}
				/>
				{/* phone subscription action */}
				{onOpenPodcastFeedDialog && (
					<FeedButton
						onPress={onOpenPodcastFeedDialog}
						className="flex justify-center sm:hidden"
						label="Subscribe to podcast"
					/>
				)}
				{/* the workspaces an inspection podcast episode's Inspection read, at the card's top right corner */}
				{modulePaths.length > 0 && <Workspaces modulePaths={modulePaths} />}
			</Card>
			{/* expand the existing chapters without replacing the loaded player */}
			{hiddenChapterCount > 0 && (
				<More
					isExpanded={isExpanded}
					moreLabel={`+ ${hiddenChapterCount} chapters `}
					onToggle={() => setIsExpanded(!isExpanded)}
					className="scripted-only"
				/>
			)}
		</>
	)
}

// isolate frequent position updates from the episode identity and chapter rows
function LoadedSeekBar({
	podcastEpisode,
	SeekBar,
}: {
	podcastEpisode: PodcastEpisode
	SeekBar: PodcastEpisodePlayerCardElements<unknown>["SeekBar"]
}) {
	const positionSeconds = usePlayerPositionSeconds()
	return <SeekBar podcastEpisode={podcastEpisode} positionSeconds={positionSeconds} isPodcastEpisodeLoaded />
}
