import { mock, spyOn } from "bun:test"
import * as podcastEpisodeClient from "@carlnotes/client/podcastEpisodeClient"
import { toPodcastEpisodeFixture } from "@carlnotes/contracts/podcastEpisodeTestFixtures"
import type {
	LoadPodcastEpisodeAudioOptions,
	PodcastEpisodeAudioAdapter,
	TopicVideoAdapter,
} from "../lib/podcastEpisodeAudio"
import { setPodcastEpisodeListenAccount } from "./podcastEpisodeListenStore"
import { updatePodcastEpisodePlayerState } from "./podcastEpisodePlayerState"
import {
	registerPodcastEpisodeAudioAdapter,
	registerTopicVideoAdapter,
	reportPodcastEpisodeAudioEvent,
} from "./podcastEpisodePlayerStore"

let unregisterAdapter = (): void => {}
export let unregisterVideoAdapter = (): void => {}
export function resetPodcastEpisodePlayerFixture(): void {
	// clear the film surface and the audio before restoring client spies
	unregisterVideoAdapter()
	unregisterAdapter()
	updatePodcastEpisodePlayerState({ playbackRate: 1 })
	setPodcastEpisodeListenAccount(null)
	mock.restore()
}

// Audio and film report play through the same platform event boundary.
function createPlayerFixture(): { adapter: PodcastEpisodeAudioAdapter; toLoad: () => LoadPodcastEpisodeAudioOptions } {
	let currentLoad: LoadPodcastEpisodeAudioOptions | undefined
	// require a loaded episode
	const toLoad = (): LoadPodcastEpisodeAudioOptions => {
		if (!currentLoad) {
			throw new Error("No episode loaded")
		}
		return currentLoad
	}
	// capture loads through the test adapter
	const adapter: PodcastEpisodeAudioAdapter = {
		load: mock((options) => {
			currentLoad = options
		}),
		play: mock(() => reportPodcastEpisodeAudioEvent({ type: "playback", isPlaying: true, loadId: toLoad().loadId })),
		pause: mock(() => {}),
		seek: mock(() => {}),
		setPlaybackRate: mock(() => {}),
		unload: mock(() => {}),
		updateMetadata: mock(() => {}),
		onVisitEvent: mock(() => {}),
	}
	return { adapter, toLoad }
}

export function toAudioFixture(): {
	adapter: PodcastEpisodeAudioAdapter
	toLoad: () => LoadPodcastEpisodeAudioOptions
	listen: ReturnType<typeof spyOn<typeof podcastEpisodeClient, "sendPodcastEpisodeListen">>
} {
	// register the adapter and observe listens
	const { adapter, toLoad } = createPlayerFixture()
	const listen = spyOn(podcastEpisodeClient, "sendPodcastEpisodeListen").mockImplementation(() => {})
	unregisterAdapter = registerPodcastEpisodeAudioAdapter(adapter)
	return { adapter, toLoad, listen }
}

// a podcast episode with a film
export const FILM_PODCAST_EPISODE = toPodcastEpisodeFixture({
	video: { videoUrl: "https://example.test/episode-1/video.mp4", captionsUrl: "https://example.test/captions.vtt" },
})

export function toVideoFixture(): { adapter: TopicVideoAdapter; toLoad: () => LoadPodcastEpisodeAudioOptions } {
	const { adapter, toLoad } = createPlayerFixture()
	unregisterVideoAdapter = registerTopicVideoAdapter(adapter)
	return { adapter, toLoad }
}
