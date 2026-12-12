import { fetchNextUnplayedPodcastEpisode } from "@carlnotes/client/podcastEpisodeClient"
import type { PodcastEpisode } from "@carlnotes/contracts/podcast"
import { toDiscussionTopicPostId } from "@carlnotes/contracts/topicPostDiscussions"
import type {
	PodcastEpisodeAudioAdapter,
	PodcastEpisodeAudioEvent,
	TopicVideoAdapter,
} from "../lib/podcastEpisodeAudio"
import { toChapterIndexAt, toNextPlaybackRate, toPodcastEpisodeSeekSeconds } from "../lib/podcastEpisodePlayback"
import {
	isPodcastEpisodeListenDue,
	isUserSignedIn,
	resetPodcastEpisodePlaybackStart,
	savePodcastEpisodeProgress,
} from "./podcastEpisodeListenStore"
import {
	toPodcastEpisodePlayerState,
	updatePodcastEpisodePlayerState,
	updatePodcastEpisodePosition,
} from "./podcastEpisodePlayerState"
import {
	isPodcastEpisodeLoadCurrent,
	isPodcastEpisodeRequestCurrent,
	isPodcastEpisodeSourceLoaded,
	refreshPodcastEpisodeMediaSession,
	releasePodcastEpisodeSource,
	reloadPodcastEpisodeAudio,
	resumePodcastEpisodeSource,
	retirePodcastEpisodeRequests,
	setPodcastEpisodeAudioAdapter,
	setTopicVideoAdapter,
	toPodcastEpisodeAudioAdapter,
	toPodcastEpisodeSourceAdapter,
	toTopicVideoAdapter,
} from "./podcastEpisodeSource"
import { toEventListeners } from "./storeListeners"

export { savePodcastEpisodeProgress } from "./podcastEpisodeListenStore"

import {
	playPodcastEpisodeSource,
	seekPodcastEpisodeSourceTo,
	takePodcastEpisodeFormat,
	toPodcastEpisodeStartSeconds,
} from "./podcastEpisodePlaybackSource"

// the state subscriptions and the source bookkeeping an app reaches through the player
export {
	toLoadedPodcastEpisode,
	toPodcastEpisodePlayerState,
	toPodcastEpisodeQuestionStart,
	useIsPodcastEpisodePlaying,
	useIsPodcastPlayerShown,
	usePlayerChapter,
	usePlayerChapterPosition,
	usePlayerPositionSeconds,
	usePodcastEpisodePlayer,
} from "./podcastEpisodePlayerState"
export {
	isPodcastEpisodeRequestCurrent,
	refreshPodcastEpisodeMediaSession,
	retirePodcastEpisodeRequests,
} from "./podcastEpisodeSource"

/**
 * Registers the app's single audio adapter and returns its cleanup.
 */
export function registerPodcastEpisodeAudioAdapter(adapter: PodcastEpisodeAudioAdapter): () => void {
	// release the previous adapter before replacing its event owner
	clearPodcastEpisodePlayer()
	setPodcastEpisodeAudioAdapter(adapter)
	// return a cleanup that clears the player if this adapter is still the registered one
	return () => {
		if (toPodcastEpisodeAudioAdapter() === adapter) {
			clearPodcastEpisodePlayer()
			setPodcastEpisodeAudioAdapter(null)
		}
	}
}

/**
 * Registers a film player as the video adapter and returns its cleanup, which returns a playing film to audio.
 */
export function registerTopicVideoAdapter(adapter: TopicVideoAdapter): () => void {
	// a film player that replaces another starts from audio
	returnToPodcastEpisodeAudio()
	setTopicVideoAdapter(adapter)
	// return a cleanup that leaves the film if this film player is still the registered one
	return () => {
		if (toTopicVideoAdapter() === adapter) {
			returnToPodcastEpisodeAudio()
			setTopicVideoAdapter(null)
		}
	}
}

// An open film dialog follows a successful play from any episode page or control.
const { subscribe: subscribeToTopicVideoPlay, announce: reportTopicVideoPlay } = toEventListeners<PodcastEpisode>()

export { subscribeToTopicVideoPlay }

/**
 * Plays a podcast episode's film from an explicit position, or from where its audio stands or its saved progress.
 */
export async function playTopicVideo(podcastEpisode: PodcastEpisode, startSeconds?: number): Promise<boolean> {
	if (!toTopicVideoAdapter() || !podcastEpisode.video) {
		return false
	}
	// stop the audio before the film plays
	takePodcastEpisodeFormat("video", podcastEpisode)
	const played = await playPodcastEpisodeSource(podcastEpisode, startSeconds)
	if (played) {
		reportTopicVideoPlay(podcastEpisode)
	}
	return played
}

/**
 * Skips the loaded film, or starts a podcast episode's film a skip away from the second it would start from.
 */
export function skipTopicVideoBy(podcastEpisode: PodcastEpisode, skipSeconds: number): void {
	// skip the loaded film where it stands
	if (isTopicVideoLoaded(podcastEpisode)) {
		skipPlaybackBy(skipSeconds)
		return
	}
	// start any other film, with the audio stopped, a skip away from its start
	void playTopicVideo(podcastEpisode, toPodcastEpisodeStartSeconds(podcastEpisode) + skipSeconds)
}

/**
 * Steps the playback rate, and starts a podcast episode's film if it is not the loaded one.
 */
export function cycleTopicVideoPlaybackRate(podcastEpisode: PodcastEpisode): void {
	// step the rate first, so a film that starts loads at the new rate
	cyclePlaybackRate()
	if (!isTopicVideoLoaded(podcastEpisode)) {
		void playTopicVideo(podcastEpisode)
	}
}

/**
 * Plays a podcast episode's audio from an explicit position, or from where its film stands or its saved progress.
 */
export async function playPodcastEpisodeAudio(podcastEpisode: PodcastEpisode, startSeconds?: number): Promise<boolean> {
	// Keep the playing film when this episode has no audio source or the app has no audio player.
	if (!podcastEpisode.audioUrl || !toPodcastEpisodeAudioAdapter()) {
		return false
	}
	// stop a film before the audio plays
	takePodcastEpisodeFormat("audio", podcastEpisode)
	return playPodcastEpisodeSource(podcastEpisode, startSeconds)
}

/**
 * Pauses a film where it stands and gives the source back to the audio, so the docked player continues as audio.
 */
export function returnToPodcastEpisodeAudio(): void {
	if (toPodcastEpisodePlayerState().format !== "video") {
		return
	}
	// pause and save the film, then release its source
	pausePodcastEpisode()
	releasePodcastEpisodeSource()
	updatePodcastEpisodePlayerState({ format: "audio", isLoading: false })
}

/**
 * Loads and plays an episode from an explicit position or its saved progress, as audio unless it is the loaded film.
 */
export async function playPodcastEpisode(podcastEpisode: PodcastEpisode, startSeconds?: number): Promise<boolean> {
	// keep the film's format only for the film's own podcast episode
	const { format, podcastEpisode: loadedPodcastEpisode } = toPodcastEpisodePlayerState()
	if (format === "video" && loadedPodcastEpisode?.id !== podcastEpisode.id) {
		return playPodcastEpisodeAudio(podcastEpisode, startSeconds)
	}
	return playPodcastEpisodeSource(podcastEpisode, startSeconds)
}

/**
 * Restores an authorized episode paused, without resolving or counting an audio source.
 */
export function restorePodcastEpisode({
	podcastEpisode,
	positionSeconds,
	playbackRate,
}: {
	podcastEpisode: PodcastEpisode
	positionSeconds: number
	playbackRate: number
}): void {
	// restore controls without resolving or starting an audio source
	clearPodcastEpisodePlayer()
	updatePodcastEpisodePlayerState({
		podcastEpisode,
		positionSeconds: toPodcastEpisodeSeekSeconds({
			positionSeconds: podcastEpisode.isCompleted ? 0 : positionSeconds,
			durationSeconds: podcastEpisode.durationSeconds,
		}),
		playbackRate,
	})
}

/**
 * Resumes the loaded episode at its current position.
 */
export function resumePodcastEpisode(): void {
	// retain the current episode while deciding how to resume it
	const { podcastEpisode, errorMessage, positionSeconds } = toPodcastEpisodePlayerState()
	const adapter = toPodcastEpisodeSourceAdapter()
	if (!adapter || !podcastEpisode) {
		return
	}
	// retry failed audio at the current position and retain ordinary resume analytics
	if (podcastEpisode.isCompleted) {
		void playPodcastEpisode(podcastEpisode, 0)
		return
	}
	if (errorMessage || !isPodcastEpisodeSourceLoaded()) {
		void playPodcastEpisode(podcastEpisode, positionSeconds)
		return
	}
	// otherwise resume the loaded audio as the newest request
	const version = retirePodcastEpisodeRequests()
	void resumePodcastEpisodeSource(adapter, version)
}

/**
 * Pauses playback and cancels any pending automatic start.
 */
export function pausePodcastEpisode(): void {
	// retire automatic starts before pausing and saving progress
	retirePodcastEpisodeRequests()
	toPodcastEpisodeSourceAdapter()?.pause()
	updatePodcastEpisodePlayerState({ isPlaying: false })
	savePodcastEpisodeProgress()
}

/**
 * Toggles the loaded episode between playing and paused.
 */
export function togglePlayback(): void {
	if (toPodcastEpisodePlayerState().isPlaying) {
		pausePodcastEpisode()
	} else {
		resumePodcastEpisode()
	}
}

/**
 * Moves the loaded episode while preserving its playing state.
 */
export function seekPlaybackTo(positionSeconds: number): void {
	// let this explicit seek supersede delayed automatic playback
	retirePodcastEpisodeRequests()
	seekPodcastEpisodeSourceTo(positionSeconds)
}

/**
 * Skips the loaded episode by the given number of seconds.
 */
export function skipPlaybackBy(skipSeconds: number): void {
	seekPlaybackTo(toPodcastEpisodePlayerState().positionSeconds + skipSeconds)
}

/**
 * Moves to the adjacent chapter's start when that chapter exists.
 */
export function skipPodcastEpisodeChapter(direction: 1 | -1): void {
	// retain the first and last chapter when no adjacent chapter exists
	const chapters = toPodcastEpisodePlayerState().podcastEpisode?.chapters ?? []
	const chapter = chapters[toChapterIndexAt(chapters, toPodcastEpisodePlayerState().positionSeconds) + direction]
	if (chapter) {
		seekPlaybackTo(chapter.startSeconds)
	}
}

/**
 * Cycles the playback rate through the shared speed order.
 */
export function cyclePlaybackRate(): void {
	// apply and persist the same rate in app controls and system metadata
	const playbackRate = toNextPlaybackRate(toPodcastEpisodePlayerState().playbackRate)
	toPodcastEpisodeSourceAdapter()?.setPlaybackRate(playbackRate)
	updatePodcastEpisodePlayerState({ playbackRate })
	refreshPodcastEpisodeMediaSession()
	toPodcastEpisodeAudioAdapter()?.onCheckpoint?.(toPodcastEpisodePlayerState())
}

/**
 * Stops and unloads the named episode if it is currently selected.
 */
export function unloadPodcastEpisode(podcastEpisodeId: string): void {
	if (toPodcastEpisodePlayerState().podcastEpisode?.id === podcastEpisodeId) {
		clearPodcastEpisodePlayer()
	}
}

/**
 * Clears playback and rejects events and requests from the retired load.
 */
export function clearPodcastEpisodePlayer(): void {
	// invalidate pending work before releasing the platform source
	retirePodcastEpisodeRequests()
	releasePodcastEpisodeSource()
	resetPodcastEpisodePlaybackStart()
	updatePodcastEpisodePlayerState({
		podcastEpisode: null,
		preparingEpisodeId: null,
		format: "audio",
		isPlaying: false,
		isLoading: false,
		positionSeconds: 0,
		errorMessage: null,
	})
	toPodcastEpisodeAudioAdapter()?.updateMetadata(toPodcastEpisodePlayerState())
}

/**
 * Reconciles a status event only while its episode load is current.
 */
export function reportPodcastEpisodeAudioEvent(event: PodcastEpisodeAudioEvent): void {
	if (!isPodcastEpisodeLoadCurrent(event.loadId) || !toPodcastEpisodePlayerState().podcastEpisode) {
		return
	}
	// route platform events through the same playback rules
	if (event.type === "position") {
		receivePosition(event.positionSeconds)
	} else if (event.type === "playback") {
		receivePlayback(event.isPlaying)
	} else if (event.type === "buffering") {
		// match the loading state to the buffering state, if it changed
		if (toPodcastEpisodePlayerState().isLoading !== event.isBuffering) {
			updatePodcastEpisodePlayerState({ isLoading: event.isBuffering })
		}
	} else if (event.type === "ended") {
		void finishPodcastEpisode()
	} else {
		// reload the source after an audio error
		void reloadPodcastEpisodeAudio()
	}
}

// whether a podcast episode is the loaded one, in its film format
function isTopicVideoLoaded(podcastEpisode: PodcastEpisode): boolean {
	const { podcastEpisode: loadedPodcastEpisode, format } = toPodcastEpisodePlayerState()
	return loadedPodcastEpisode?.id === podcastEpisode.id && format === "video"
}

function receivePosition(positionSeconds: number): void {
	// notify chapter subscribers only when the selected chapter changes
	if (updatePodcastEpisodePosition(positionSeconds)) {
		refreshPodcastEpisodeMediaSession()
	}
	if (toPodcastEpisodePlayerState().isPlaying && isPodcastEpisodeListenDue()) {
		savePodcastEpisodeProgress()
	}
}

function receivePlayback(isPlaying: boolean): void {
	if (toPodcastEpisodePlayerState().isPlaying === isPlaying) {
		return
	}
	updatePodcastEpisodePlayerState({ isPlaying, isLoading: false, errorMessage: null })
	// save the progress, and report a playback start if the audio began playing
	if (isPlaying) {
		toPodcastEpisodeAudioAdapter()?.onPlaybackStarted?.()
		refreshPodcastEpisodeMediaSession()
		savePodcastEpisodeProgress({ isPlaybackStart: true, format: toPodcastEpisodePlayerState().format })
	} else {
		savePodcastEpisodeProgress()
	}
}

async function finishPodcastEpisode(): Promise<void> {
	// ignore completion after an episode has already been retired
	const endedPodcastEpisode = toPodcastEpisodePlayerState().podcastEpisode
	if (!endedPodcastEpisode) {
		return
	}
	// complete this load before requesting another episode. the format is read before the state changes
	const isFilmEnded = toPodcastEpisodePlayerState().format === "video"
	const version = retirePodcastEpisodeRequests()
	updatePodcastEpisodePlayerState({
		isPlaying: false,
		isLoading: false,
		podcastEpisode: { ...endedPodcastEpisode, isCompleted: true },
	})
	savePodcastEpisodeProgress({ isCompleted: true })
	toPodcastEpisodeAudioAdapter()?.onVisitEvent?.("visit_episode_completed", endedPodcastEpisode)
	// ask for the topic's next unplayed podcast episode for a signed-in user. a film and a Topic Post's discussion
	// end with nothing after them
	const isNextPodcastEpisodePlayed =
		isUserSignedIn() && !isFilmEnded && !toDiscussionTopicPostId(endedPodcastEpisode.id)
	const nextPodcastEpisode = isNextPodcastEpisodePlayed
		? await fetchNextUnplayedPodcastEpisode(endedPodcastEpisode.topicId).catch(() => null)
		: null

	// play it if no newer request started meanwhile
	if (nextPodcastEpisode && isPodcastEpisodeRequestCurrent(version)) {
		await playPodcastEpisode(nextPodcastEpisode)
	}
}
