import type { PodcastEpisodeFormat } from "@carlnotes/contracts/podcast"
import { toPodcastEpisodePlayerState, updatePodcastEpisodePlayerState } from "./podcastEpisodePlayerState"
import { clearPodcastEpisodePlayer, savePodcastEpisodeProgress } from "./podcastEpisodePlayerStore"
import { toPodcastEpisodeAudioAdapter, toTopicVideoAdapter } from "./podcastEpisodeSource"

let preparedPress: symbol | undefined

/** Starts a counted file under the user's press while its chapters and saved progress are being read. */
export function preparePodcastEpisodeSource(
	id: string,
	format: PodcastEpisodeFormat,
	url?: string | null,
): symbol | undefined {
	// require a source and a preparation method
	const adapter = format === "audio" ? toPodcastEpisodeAudioAdapter() : toTopicVideoAdapter()
	if (!adapter?.prepare || !url) {
		return
	}
	// check the current playback state
	const state = toPodcastEpisodePlayerState()
	if (state.format === format && state.podcastEpisode?.id === id) {
		return undefined
	}
	// identify the new preparation request
	if (state.format === format && state.preparingEpisodeId === id) {
		preparedPress = Symbol()
		return preparedPress
	}

	// A previous source must stop reporting before the element points at the next episode.
	savePodcastEpisodeProgress()
	clearPodcastEpisodePlayer()
	updatePodcastEpisodePlayerState({ format, preparingEpisodeId: id, isLoading: true })
	preparedPress = Symbol()
	adapter.prepare(url)
	return preparedPress
}

/** Releases only a still-pending press. A newer press and a fully loaded source keep playing. */
export function cancelPreparedPodcastEpisode(id: string, press: symbol): void {
	if (press === preparedPress && toPodcastEpisodePlayerState().preparingEpisodeId === id) {
		clearPodcastEpisodePlayer()
	}
}
