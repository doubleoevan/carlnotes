import type { PodcastEpisode, PodcastEpisodeFormat } from "@carlnotes/contracts/podcast"
import type { TopicVideoAdapter } from "../lib/podcastEpisodeAudio"
import { PODCAST_EPISODE_PLAY_FAILED_TEXT } from "../lib/podcastEpisodeCopy"
import { toPodcastEpisodeSeekSeconds } from "../lib/podcastEpisodePlayback"
import { resetPodcastEpisodePlaybackStart, savePodcastEpisodeProgress } from "./podcastEpisodeListenStore"
import { toPodcastEpisodePlayerState, updatePodcastEpisodePlayerState } from "./podcastEpisodePlayerState"
import {
	isPodcastEpisodeRequestCurrent,
	isPodcastEpisodeSourceLoaded,
	loadPodcastEpisodeSource,
	refreshPodcastEpisodeMediaSession,
	releasePodcastEpisodeSource,
	retirePodcastEpisodeRequests,
	toPodcastEpisodeAudioAdapter,
	toPodcastEpisodeSourceAdapter,
	toPodcastEpisodeSourceUrl,
} from "./podcastEpisodeSource"

// load and play a podcast episode's source in the format that plays
export async function playPodcastEpisodeSource(
	podcastEpisode: PodcastEpisode,
	startSeconds?: number,
): Promise<boolean> {
	const adapter = toPodcastEpisodeSourceAdapter()
	if (!adapter || !toPodcastEpisodeSourceUrl(podcastEpisode)) {
		return false
	}
	// retire earlier requests before changing the loaded episode
	const version = retirePodcastEpisodeRequests()
	try {
		// load a new or failed podcast episode, load the source of the format that took over, or seek the loaded source
		const playerState = toPodcastEpisodePlayerState()
		const loadedPodcastEpisode = playerState.podcastEpisode
		if (loadedPodcastEpisode?.id !== podcastEpisode.id || playerState.errorMessage) {
			await loadPodcastEpisode({ podcastEpisode, startSeconds, adapter })
		} else if (!isPodcastEpisodeSourceLoaded()) {
			// the format that took over loads its own source of the same podcast episode
			await reloadPodcastEpisodeFormat({ loadedPodcastEpisode, startSeconds, adapter })
		} else if (startSeconds !== undefined || loadedPodcastEpisode.isCompleted) {
			seekPodcastEpisodeSourceTo(startSeconds ?? 0)
		}
		// stop if a newer request started or the adapter changed
		if (!isPodcastEpisodeRequestCurrent(version) || toPodcastEpisodeSourceAdapter() !== adapter) {
			return false
		}
		// play the source, and report the visit event if no newer request started meanwhile
		await adapter.play()
		if (!isPodcastEpisodeRequestCurrent(version)) {
			return false
		}
		toPodcastEpisodeAudioAdapter()?.onVisitEvent?.("visit_episode_played", podcastEpisode)
		return true
	} catch {
		// show the play error if this request is still the latest
		if (isPodcastEpisodeRequestCurrent(version)) {
			updatePodcastEpisodePlayerState({
				isPlaying: false,
				isLoading: false,
				errorMessage: PODCAST_EPISODE_PLAY_FAILED_TEXT,
			})
		}
		return false
	}
}

// the second a podcast episode starts from with no explicit position. the loaded one starts where it stands, and any
// other or a failed one from its saved progress. a completed podcast episode starts over
export function toPodcastEpisodeStartSeconds(podcastEpisode: PodcastEpisode): number {
	const { podcastEpisode: loadedPodcastEpisode, positionSeconds, errorMessage } = toPodcastEpisodePlayerState()
	if (loadedPodcastEpisode?.id !== podcastEpisode.id || errorMessage) {
		return podcastEpisode.isCompleted ? 0 : podcastEpisode.progressSeconds
	}
	return loadedPodcastEpisode.isCompleted ? 0 : positionSeconds
}

// stop the playing format's source where it stands, save its progress, and give the source to the other format,
// for the podcast episode that plays next
export function takePodcastEpisodeFormat(format: PodcastEpisodeFormat, nextPodcastEpisode: PodcastEpisode): void {
	const { format: playingFormat, podcastEpisode: loadedPodcastEpisode } = toPodcastEpisodePlayerState()
	if (playingFormat === format) {
		return
	}
	// retire pending starts, save the progress, and release the source
	retirePodcastEpisodeRequests()
	savePodcastEpisodeProgress()
	releasePodcastEpisodeSource()
	updatePodcastEpisodePlayerState({ format, isPlaying: false, isLoading: false })

	// report a switch of the loaded podcast episode to its other format
	if (loadedPodcastEpisode?.id === nextPodcastEpisode.id) {
		toPodcastEpisodeAudioAdapter()?.onFormatSwitched?.(loadedPodcastEpisode, format)
	}
}

async function loadPodcastEpisode({
	podcastEpisode,
	startSeconds,
	adapter,
}: {
	podcastEpisode: PodcastEpisode
	startSeconds: number | undefined
	adapter: TopicVideoAdapter
}): Promise<void> {
	// checkpoint the old episode, and count the new one's playback start once
	savePodcastEpisodeProgress()
	resetPodcastEpisodePlaybackStart()
	// show the new podcast episode loading at the requested start or its saved progress
	await loadPodcastEpisodeSource({
		podcastEpisode,
		positionSeconds: startSeconds ?? toPodcastEpisodeStartSeconds(podcastEpisode),
		adapter,
	})
}

// load the loaded podcast episode's source again in the format that now plays, at the requested start or where it
// stood. a completed podcast episode starts over and counts another playback start
async function reloadPodcastEpisodeFormat({
	loadedPodcastEpisode,
	startSeconds,
	adapter,
}: {
	loadedPodcastEpisode: PodcastEpisode
	startSeconds: number | undefined
	adapter: TopicVideoAdapter
}): Promise<void> {
	// start a completed podcast episode over
	if (loadedPodcastEpisode.isCompleted) {
		resetPodcastEpisodePlaybackStart()
	}
	await loadPodcastEpisodeSource({
		podcastEpisode: loadedPodcastEpisode,
		positionSeconds: startSeconds ?? toPodcastEpisodeStartSeconds(loadedPodcastEpisode),
		adapter,
	})
}

export function seekPodcastEpisodeSourceTo(positionSeconds: number): void {
	// retain the authorized loaded episode across the synchronous seek
	const { podcastEpisode } = toPodcastEpisodePlayerState()
	const adapter = toPodcastEpisodeSourceAdapter()
	if (!adapter || !podcastEpisode) {
		return
	}
	// stop any spoken question before applying the seek
	toPodcastEpisodeAudioAdapter()?.onSeek?.()
	if (podcastEpisode.isCompleted) {
		resetPodcastEpisodePlaybackStart()
		updatePodcastEpisodePlayerState({ podcastEpisode: { ...podcastEpisode, isCompleted: false } })
	}
	const seekSeconds = toPodcastEpisodeSeekSeconds({
		positionSeconds,
		durationSeconds: podcastEpisode.durationSeconds,
	})
	adapter.seek(seekSeconds)
	updatePodcastEpisodePlayerState({ positionSeconds: seekSeconds })
	refreshPodcastEpisodeMediaSession()
	toPodcastEpisodeAudioAdapter()?.onCheckpoint?.(toPodcastEpisodePlayerState())
}
