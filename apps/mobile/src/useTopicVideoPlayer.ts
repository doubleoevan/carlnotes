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
	const [player, setPlayer] = useState<VideoPlayer | null>(null)
	useLayoutEffect(() => {
		if (!film) {
			const player = createVideoPlayer(null)
			player.staysActiveInBackground = true
			player.showNowPlayingNotification = true
			player.timeUpdateEventInterval = 0.5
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
				if (!surfaces && film) {
					film.unregister()
					film.player.release()
					film = null
				}
			})
		}
	}, [])
	return player
}
