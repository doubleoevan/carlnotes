import { fetchPodcastEpisode } from "@carlnotes/client/podcastEpisodeClient"
import type { PodcastEpisode } from "@carlnotes/contracts/podcast"
// the web's button that opens a podcast episode's film: a film card's play button over the card's image, a row's Video
// pill, or the play button over the film's poster, and the Video dialog its press opens
import { toTopicVideoImageUrls } from "@carlnotes/contracts/topicImages"
import { toPodcastEpisodePillClass } from "@carlnotes/core/components/PodcastEpisodePill"
import {
	type PodcastEpisodeVideoButtonElements,
	type PodcastEpisodeVideoButtonProps,
	PodcastEpisodeVideoButton as SharedPodcastEpisodeVideoButton,
} from "@carlnotes/core/components/PodcastEpisodeVideoButton"
import { useTopicVideoDialog } from "@carlnotes/core/components/TopicVideoDialogProvider"
import {
	cancelPreparedPodcastEpisode,
	preparePodcastEpisodeSource,
} from "@carlnotes/core/stores/podcastEpisodePreparation"
import { cn } from "@carlnotes/nightshift/classNames"
import { Clapperboard, Play } from "lucide-react"
import type { ComponentProps } from "react"
import { canPrepareMediaFromSummary, preconnectMedia } from "@/lib/preconnectMedia"
import { CARD_GLOW_CLASS, PLAY_BUTTON_CLASS, PLAY_BUTTON_MUTED_CLASS } from "@/lib/styleClasses"
import { captureFilmVisitEvent } from "@/lib/visitAnalytics"
import { prepareTopicVideoElement } from "@/stores/topicVideoElement"
import { PodcastEpisodePlayButton } from "./PodcastEpisodePlayButton"
import { preloadTopicVideoDialog, TopicVideoDialog } from "./ReturnedTopicVideoDialog"

const ELEMENTS: PodcastEpisodeVideoButtonElements = { Button: VideoButton }

// a film card's play button takes the press inside its frame, and its focus ring is set off from the image
const TOPIC_VIDEO_CARD_PLAY_BUTTON_CLASS = cn(
	"pointer-events-auto cursor-pointer rounded-full outline-none",
	"focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
)

/**
 * Renders the shared button that opens a film with the browser's button and Video dialog, and reports its press.
 */
export function PodcastEpisodeVideoButton(props: PodcastEpisodeVideoButtonProps) {
	return (
		<SharedPodcastEpisodeVideoButton
			{...props}
			onOpened={(properties) => captureFilmVisitEvent("visit_episode_video_dialog_opened", properties)}
			elements={ELEMENTS}
		/>
	)
}

// the browser's button, with the Video dialog while it is open
function VideoButton({
	isPlaying,
	label,
	pillText,
	size,
	posterUrl,
	podcastEpisode,
	dialogTitle,
	shouldPlayOnLoad,
	startSeconds,
	className,
	onPress,
}: ComponentProps<PodcastEpisodeVideoButtonElements["Button"]>) {
	const { open, dialog } = useTopicVideoDialog()
	const handlePress = () => {
		let pressedRead: Promise<PodcastEpisode | null> | undefined
		let release: (() => void) | undefined

		// Prepare the media on the press. Its owner survives the button's route unmounting.
		if (
			canPrepareMediaFromSummary &&
			shouldPlayOnLoad &&
			podcastEpisode.video?.videoUrl === `/api/episodes/${podcastEpisode.id}/video.mp4`
		) {
			prepareTopicVideoElement()
			const press = preparePodcastEpisodeSource(podcastEpisode.id, "video", podcastEpisode.video.videoUrl)
			const controller = new AbortController()
			release = () => {
				controller.abort()
				if (press) {
					cancelPreparedPodcastEpisode(podcastEpisode.id, press)
				}
			}
			const cancel = release
			pressedRead = fetchPodcastEpisode(podcastEpisode.id, { signal: controller.signal })
				.catch(() => null)
				.then((episode) => {
					if (!episode?.video) {
						cancel()
					}
					return episode
				})
		}
		onPress()
		open({
			render: (onClose) => (
				<TopicVideoDialog
					podcastEpisodeId={podcastEpisode.id}
					title={dialogTitle}
					shouldPlayOnLoad={shouldPlayOnLoad}
					startSeconds={startSeconds}
					pressedRead={pressedRead}
					onClose={onClose}
				/>
			),
			release,
		})
	}
	const prefetch = () => {
		preconnectMedia()
		preloadTopicVideoDialog()
	}

	// a chapter's film button shares the audio toggle's size and stops its row press
	if (size === "chapter") {
		return (
			<>
				<button
					type="button"
					aria-label={label}
					className={cn(PLAY_BUTTON_CLASS, !isPlaying && PLAY_BUTTON_MUTED_CLASS, "relative z-10 size-11 sm:size-9")}
					onClick={(event) => {
						event.stopPropagation()
						handlePress()
					}}
				>
					<Clapperboard className="size-4" />
				</button>
				{dialog}
			</>
		)
	}

	// a row's pill, drawn as the play pill beside it
	if (size === "pill") {
		return (
			<>
				<button
					type="button"
					onFocus={prefetch}
					onMouseEnter={prefetch}
					onTouchStart={prefetch}
					aria-label={label}
					onClick={(event) => {
						event.stopPropagation()
						handlePress()
					}}
					className={toPodcastEpisodePillClass(isPlaying, className)}
				>
					<Clapperboard className="size-3" strokeWidth={2.5} />
					{pillText}
				</button>
				{dialog}
			</>
		)
	}

	// the film's poster at 16:9 under the film player's round play button, which glows like a card link. the whole
	// poster takes the press
	if (size === "thumbnail") {
		return (
			<>
				<button
					onMouseEnter={prefetch}
					onFocus={prefetch}
					onTouchStart={prefetch}
					type="button"
					aria-label={label}
					onClick={handlePress}
					className={cn(
						"group relative grid aspect-video w-30 shrink-0 cursor-pointer place-items-center overflow-hidden rounded-lg bg-hero",
						CARD_GLOW_CLASS,
					)}
				>
					{posterUrl && (
						<img
							src={toTopicVideoImageUrls(posterUrl).list.url}
							srcSet={
								toTopicVideoImageUrls(posterUrl).list.url +
								" 1x, " +
								toTopicVideoImageUrls(posterUrl).list.url2x +
								" 2x"
							}
							loading="lazy"
							decoding="async"
							alt=""
							className="absolute inset-0 size-full object-contain"
						/>
					)}
					<span className={cn(PLAY_BUTTON_CLASS, "relative size-9 group-hover:bg-primary/90")}>
						<Play className="size-4 fill-current" />
					</span>
				</button>
				{dialog}
			</>
		)
	}

	// a film card's play button, the play button at the film player's size, centered in the 3:2 frame of the card's
	// image and above the card's stretched link. only the button takes the press, so the image around it opens the
	// page. it shows play at all times
	return (
		<>
			<div className="pointer-events-none absolute inset-x-0 top-0 grid aspect-[3/2] place-items-center">
				<PodcastEpisodePlayButton
					onMouseEnter={prefetch}
					podcastEpisode={podcastEpisode}
					size="lg"
					label={label}
					isPlaying={false}
					onPress={handlePress}
					className={TOPIC_VIDEO_CARD_PLAY_BUTTON_CLASS}
				/>
			</div>
			{dialog}
		</>
	)
}
