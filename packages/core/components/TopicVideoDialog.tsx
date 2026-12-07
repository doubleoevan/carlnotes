// the Video dialog: the film player for a podcast episode, on its poster until a press plays it. a dialog that a play
// press opened plays the film once it loads. closing it pauses the film, and the docked player continues it as audio.
// an inspection podcast episode of a picked few workspaces counts them at the dialog's top right
import type { PodcastEpisode } from "@carlnotes/contracts/podcast"
import { type ComponentType, type ReactNode, useEffect, useState } from "react"
import { useFetchedPodcastEpisode } from "../hooks/useFetchedPodcastEpisode"
import { PODCAST_EPISODE_LOAD_FAILED_TEXT } from "../lib/podcastEpisodeCopy"
import { toPodcastEpisodePlayerState } from "../stores/podcastEpisodePlayerState"
import { playTopicVideo, subscribeToTopicVideoPlay, unloadPodcastEpisode } from "../stores/podcastEpisodePlayerStore"

import {
	RecentUpdatesVideoPlayer,
	type RecentUpdatesVideoPlayerElements,
	type RecentUpdatesVideoRequest,
} from "./RecentUpdatesVideoPlayer"

// each app's frame, film player, load states, and the count of the workspaces an Inspection read
export type TopicVideoDialogElements = {
	// the platform's dialog or sheet, titled, with its close and what sits at its top right
	Frame: ComponentType<{ title: string; onClose: () => void; aside?: ReactNode; children: ReactNode }>
	playlist?: RecentUpdatesVideoPlayerElements
	Player: ComponentType<{ podcastEpisode: PodcastEpisode }>
	Loading: ComponentType
	Failure: ComponentType<{ children: string }>
	Workspaces: ComponentType<{ modulePaths: string[] }>
}

// the podcast episode to show, its title for the heading, whether the film plays once it loads, the close, and the
// app's elements
export type TopicVideoDialogInput =
	| {
			podcastEpisodeId: string
			title: string
			pressedRead?: Promise<PodcastEpisode | null>
			shouldPlayOnLoad?: boolean
			startSeconds?: number
			onClose: () => void
			videoRequest?: never
	  }
	| { videoRequest: RecentUpdatesVideoRequest; title: string; onClose: () => void }

/**
 * Composes the Video dialog: the player once the podcast episode loads with its film, the loading state, or the
 * failure line.
 */
export function TopicVideoDialog(props: TopicVideoDialogInput & { elements: TopicVideoDialogElements }) {
	const { Frame, playlist, Player, Workspaces } = props.elements
	const [playingEpisode, setPlayingEpisode] = useState<PodcastEpisode | null>(null)
	const videoRequest = props.videoRequest
	const requestedId = "podcastEpisodeId" in props ? props.podcastEpisodeId : null
	// Adopt the already-playing film without fetching, seeking or starting it again.
	useEffect(
		() =>
			subscribeToTopicVideoPlay((episode) => {
				videoRequest?.controller.abort()
				setPlayingEpisode((current) => (current || episode.id !== requestedId ? episode : null))
			}),
		[videoRequest, requestedId],
	)
	if (playingEpisode) {
		return (
			<Frame
				title={playingEpisode.title ?? "Coffee Break film"}
				onClose={props.onClose}
				aside={toWorkspacesAside(playingEpisode, Workspaces)}
			>
				<Player podcastEpisode={playingEpisode} />
			</Frame>
		)
	}
	if (props.videoRequest && playlist) {
		return (
			<Frame title={props.title} onClose={props.onClose}>
				<RecentUpdatesVideoPlayer videoRequest={props.videoRequest} elements={playlist} />
			</Frame>
		)
	}
	if (!("podcastEpisodeId" in props)) {
		return null
	}
	return <EpisodeDialog {...props} />
}

function EpisodeDialog({
	podcastEpisodeId,
	title,
	shouldPlayOnLoad = false,
	startSeconds,
	pressedRead,
	onClose,
	elements: { Frame, Player, Loading, Failure, Workspaces },
}: Extract<TopicVideoDialogInput, { podcastEpisodeId: string }> & { elements: TopicVideoDialogElements }) {
	const { podcastEpisode, isFailed } = useFetchedPodcastEpisode(podcastEpisodeId, pressedRead)

	// play the film once it loads, for a dialog that a play press opened. a platform that refuses a play this long
	// after the press leaves the film on its poster, with its play button
	const playedPodcastEpisode = shouldPlayOnLoad && podcastEpisode?.video ? podcastEpisode : null
	useEffect(() => {
		if (!playedPodcastEpisode) {
			return
		}
		void playTopicVideo(playedPodcastEpisode, startSeconds).then((isPlaying) => {
			if (!isPlaying && toPodcastEpisodePlayerState().errorMessage) {
				unloadPodcastEpisode(playedPodcastEpisode.id)
			}
		})
	}, [playedPodcastEpisode, startSeconds])
	return (
		<Frame title={title} onClose={onClose} aside={toWorkspacesAside(podcastEpisode, Workspaces)}>
			{podcastEpisode?.video ? (
				<Player podcastEpisode={podcastEpisode} />
			) : isFailed ? (
				<Failure>{PODCAST_EPISODE_LOAD_FAILED_TEXT}</Failure>
			) : (
				<Loading />
			)}
		</Frame>
	)
}

// the count of the workspaces that a loaded inspection podcast episode's Inspection read, or nothing
function toWorkspacesAside(
	podcastEpisode: PodcastEpisode | null | undefined,
	Workspaces: TopicVideoDialogElements["Workspaces"],
): ReactNode {
	const modulePaths = podcastEpisode?.inspectionModulePaths ?? []
	return modulePaths.length > 0 ? <Workspaces modulePaths={modulePaths} /> : null
}
