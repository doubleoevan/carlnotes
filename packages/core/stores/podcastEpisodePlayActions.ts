import { showClientError } from "@carlnotes/client/apiClient"
import { fetchPodcastEpisode } from "@carlnotes/client/podcastEpisodeClient"
import type { PodcastEpisode, PodcastEpisodeChapter } from "@carlnotes/contracts/podcast"
import { PODCAST_EPISODE_LOAD_FAILED_TEXT } from "../lib/podcastEpisodeCopy"
import { toChapterAtPosition } from "../lib/podcastEpisodePlayback"
import { toPlayerChapterPosition } from "./podcastEpisodePlayerState"
import * as playerStore from "./podcastEpisodePlayerStore"
import { cancelPreparedPodcastEpisode, preparePodcastEpisodeSource } from "./podcastEpisodePreparation"

/**
 * Toggles the current chapter or plays another from its start.
 */
export function togglePodcastEpisodeChapterPlayback(
	podcastEpisode: PodcastEpisode,
	chapter: PodcastEpisodeChapter,
): void {
	// toggle the current chapter and start any other chapter
	const isPlayerChapter = toPlayerChapterPosition(podcastEpisode.id) === chapter.position
	if (isPlayerChapter && playerStore.toPodcastEpisodePlayerState().format === "audio") {
		playerStore.togglePlayback()
	} else {
		void playerStore.playPodcastEpisodeAudio(podcastEpisode, chapter.startSeconds)
	}
}

/**
 * Toggles the chapter that narrates a Finding, or the whole podcast episode if no chapter narrates it.
 */
export function togglePodcastEpisodeFindingPlayback(podcastEpisode: PodcastEpisode, findingId: string): void {
	const chapter = podcastEpisode.chapters.find((podcastEpisodeChapter) => podcastEpisodeChapter.findingId === findingId)
	if (chapter) {
		togglePodcastEpisodeChapterPlayback(podcastEpisode, chapter)
		return
	}
	void togglePodcastEpisodePlayback(podcastEpisode.id)
}

/**
 * Toggles a loaded episode or fetches and plays the requested one.
 */
export async function togglePodcastEpisodePlayback(podcastEpisodeId: string, audioUrl?: string | null): Promise<void> {
	// toggle the podcast episode that is already loaded
	const { podcastEpisode: loadedEpisode, format } = playerStore.toPodcastEpisodePlayerState()
	if (loadedEpisode?.id === podcastEpisodeId) {
		// switch from video to audio or toggle audio playback
		if (format === "video") {
			await playerStore.playPodcastEpisodeAudio(loadedEpisode)
		} else {
			playerStore.togglePlayback()
		}
		return
	}
	// The browser starts the file immediately, and a read that loses its race cannot start an old episode.
	const press = preparePodcastEpisodeSource(podcastEpisodeId, "audio", audioUrl)
	const version = playerStore.retirePodcastEpisodeRequests()
	const podcastEpisode = await fetchPlayablePodcastEpisode(podcastEpisodeId)
	// play only a current request
	if (podcastEpisode && playerStore.isPodcastEpisodeRequestCurrent(version)) {
		await playerStore.playPodcastEpisode(podcastEpisode)
	} else if (press) {
		// cancel unused playback preparation
		cancelPreparedPodcastEpisode(podcastEpisodeId, press)
	}
}

/**
 * Plays the requested chapter, falling back to saved progress if it is missing.
 */
export async function playPodcastEpisodeChapter(podcastEpisodeId: string, chapterPosition: number): Promise<void> {
	// reuse loaded chapters and reject a retired fetch
	const version = playerStore.retirePodcastEpisodeRequests()
	const loadedPodcastEpisode = playerStore.toLoadedPodcastEpisode()
	const podcastEpisode =
		loadedPodcastEpisode?.id === podcastEpisodeId
			? loadedPodcastEpisode
			: await fetchPlayablePodcastEpisode(podcastEpisodeId)

	// stop if the fetch failed or a later player action retired it
	if (!podcastEpisode || !playerStore.isPodcastEpisodeRequestCurrent(version)) {
		return
	}

	// play from the chapter's start, or from saved progress if the chapter is missing
	const chapter = toChapterAtPosition(podcastEpisode.chapters, chapterPosition)
	await playerStore.playPodcastEpisode(podcastEpisode, chapter?.startSeconds)
}

// fetch a podcast episode to play, showing an error and returning null if it fails to load
async function fetchPlayablePodcastEpisode(podcastEpisodeId: string): Promise<PodcastEpisode | null> {
	return await fetchPodcastEpisode(podcastEpisodeId).catch(() => {
		showClientError(PODCAST_EPISODE_LOAD_FAILED_TEXT)
		return null
	})
}
