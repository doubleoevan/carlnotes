// a signed-in user's listening: whether the user is signed in, the progress saves in a podcast episode, and whether
// the loaded episode's playback start was saved

import { sendPodcastEpisodeListen } from "@carlnotes/client/podcastEpisodeClient"
import type { PodcastEpisodeListenPayload } from "@carlnotes/contracts/payloads"
import type { PodcastEpisode } from "@carlnotes/contracts/podcast"
import { toDiscussionTopicPostId } from "@carlnotes/contracts/topicPostDiscussions"

import { toPodcastEpisodePlayerState } from "./podcastEpisodePlayerState"
import { toPodcastEpisodeAudioAdapter } from "./podcastEpisodeSource"

// how often a playing podcast episode saves the user's progress
const LISTEN_SAVE_INTERVAL_MS = 30_000

// whether the user is signed in. only a signed-in user's progress is saved
let accountId: string | null = null
let accountRequest: AbortController | undefined

// when the user's progress was last saved, and whether the loaded podcast episode's playback start was saved
let lastListenSavedAt = 0
let hasSavedPlaybackStart = false

export type SavePodcastEpisodeListenOptions = {
	podcastEpisode: PodcastEpisode
	positionSeconds: number
	// whether playback just started or just finished
	listen?: Omit<PodcastEpisodeListenPayload, "progressSeconds">
}

/**
 * Retires pending playback requests when the account changes or exits.
 */
export function setPodcastEpisodeListenAccount(userId: string | null): void {
	if (accountId === userId) {
		return
	}
	// retire the previous account before accepting new progress writes
	accountRequest?.abort()
	accountRequest = new AbortController()
	accountId = userId
	resetPodcastEpisodePlaybackStart()
}

/** Identifies the account that submitted an episode removal, even after its page closes. */
export function podcastEpisodeAccountSignal(userId: string): AbortSignal | undefined {
	return accountId === userId ? accountRequest?.signal : undefined
}

/**
 * Returns whether the user is signed in.
 */
export function isUserSignedIn(): boolean {
	return accountId !== null
}

/**
 * Saves a signed-in user's progress in a podcast episode, with whether playback just started or just finished.
 * A playback start is saved once per load.
 */
function savePodcastEpisodeListen({
	podcastEpisode,
	positionSeconds,
	listen = {},
}: SavePodcastEpisodeListenOptions): void {
	// a Topic Post's discussion keeps no progress
	if (toDiscussionTopicPostId(podcastEpisode.id)) {
		return
	}

	// the first play of a loaded episode saves its playback start, and a later play saves nothing
	if (listen.isPlaybackStart) {
		if (hasSavedPlaybackStart) {
			return
		}
		hasSavedPlaybackStart = true
	}

	// only a signed-in user's progress is saved
	if (!accountId) {
		return
	}
	lastListenSavedAt = Date.now()
	sendPodcastEpisodeListen({
		podcastEpisodeId: podcastEpisode.id,
		podcastEpisodeListen: { progressSeconds: Math.floor(positionSeconds), ...listen },
		signal: accountRequest?.signal,
	})
}

/**
 * Returns whether the save interval has passed since the user's progress was last saved.
 */
export function isPodcastEpisodeListenDue(): boolean {
	return Date.now() - lastListenSavedAt >= LISTEN_SAVE_INTERVAL_MS
}

/**
 * Forgets that the loaded podcast episode's playback start was saved, for the episode loading in its place.
 */
export function resetPodcastEpisodePlaybackStart(): void {
	hasSavedPlaybackStart = false
}

/**
 * Saves the current episode's progress and the platform checkpoint.
 */
export function savePodcastEpisodeProgress(listen?: SavePodcastEpisodeListenOptions["listen"]): void {
	// save network progress and the app checkpoint for the same selected episode
	const { podcastEpisode, positionSeconds } = toPodcastEpisodePlayerState()
	if (podcastEpisode) {
		savePodcastEpisodeListen({ podcastEpisode, positionSeconds, listen })
		toPodcastEpisodeAudioAdapter()?.onCheckpoint?.(toPodcastEpisodePlayerState())
	}
}
