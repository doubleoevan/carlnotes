import {
	registerTopicVideoAdapter,
	reportPodcastEpisodeAudioEvent,
} from "@carlnotes/core/stores/podcastEpisodePlayerStore"
import { createVideoPlayer, type VideoPlayer } from "expo-video"
import { useLayoutEffect, useState } from "react"
import { toTopicVideoAdapter } from "./topicVideoAdapter"

// Mounted film surfaces share one decoder and transport while navigation changes its visible view.
let film: { player: VideoPlayer; unregister: () => void } | null = null
let surfaces = 0

export function useTopicVideoPlayer(): VideoPlayer | null {
	// attach the shared player to this video view
	const [player, setPlayer] = useState<VideoPlayer | null>(null)
	useLayoutEffect(() => {
		if (!film) {
			// configure the shared player on first use
			const player = createVideoPlayer(null)
			player.staysActiveInBackground = true
			player.showNowPlayingNotification = true
			player.timeUpdateEventInterval = 0.5
			// register the shared topic video player and keep its cleanup callback
			film = {
				player,
				unregister: registerTopicVideoAdapter(toTopicVideoAdapter({ player, onEvent: reportPodcastEpisodeAudioEvent })),
			}
		}
		surfaces++
		setPlayer(film.player)
		return () => {
			surfaces--
			// A replacement frame in this commit takes over the same source and playback position.
			queueMicrotask(() => {
				// unregister the player if no video views remain
				if (!surfaces && film) {
					film.unregister()
					// release the unused player and drop the shared reference
					film.player.release()
					film = null
				}
			})
		}
	}, [])
	return player
}
