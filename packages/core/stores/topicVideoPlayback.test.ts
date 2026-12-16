import { afterEach, expect, mock, spyOn, test } from "bun:test"
import * as podcastEpisodeClient from "@carlnotes/client/podcastEpisodeClient"
import type { PodcastEpisode } from "@carlnotes/contracts/podcast"
import { toPodcastEpisodeFixture } from "@carlnotes/contracts/podcastEpisodeTestFixtures"
import { SKIP_BACK_SECONDS, SKIP_FORWARD_SECONDS, toNextPlaybackRate } from "../lib/podcastEpisodePlayback"
import { setPodcastEpisodeListenAccount } from "./podcastEpisodeListenStore"
import { togglePodcastEpisodePlayback } from "./podcastEpisodePlayActions"
import {
	cyclePlaybackRate,
	cycleTopicVideoPlaybackRate,
	playPodcastEpisode,
	playPodcastEpisodeAudio,
	playTopicVideo,
	reportPodcastEpisodeAudioEvent,
	skipTopicVideoBy,
	togglePlayback,
	toPodcastEpisodePlayerState,
} from "./podcastEpisodePlayerStore"
import {
	FILM_PODCAST_EPISODE,
	resetPodcastEpisodePlayerFixture,
	toAudioFixture,
	toVideoFixture,
	unregisterVideoAdapter,
} from "./podcastEpisodePlayerTestFixtures"
import { cancelPreparedPodcastEpisode, preparePodcastEpisodeSource } from "./podcastEpisodePreparation"

afterEach(resetPodcastEpisodePlayerFixture)

test("the episode audio button switches a playing film to audio at the current position", async () => {
	toAudioFixture()
	toVideoFixture()
	await playTopicVideo(FILM_PODCAST_EPISODE, 85)
	await togglePodcastEpisodePlayback(FILM_PODCAST_EPISODE.id)
	expect(toPodcastEpisodePlayerState()).toMatchObject({ format: "audio", isPlaying: true, positionSeconds: 85 })
})

test("requesting unpublished audio keeps the current film playing at the same position", async () => {
	// Play a ready film whose episode has no audio source.
	toAudioFixture()
	const film = toVideoFixture()
	const episode = { ...FILM_PODCAST_EPISODE, audioUrl: null }
	await playTopicVideo(episode, 85)
	const unload = spyOn(film.adapter, "unload")
	unload.mockClear()

	// The episode's own audio toggle and an audio request for another unpublished episode both leave the film alone.
	await togglePodcastEpisodePlayback(episode.id)
	expect(await playPodcastEpisode({ ...episode, id: "another" })).toBe(false)
	expect(unload).not.toHaveBeenCalled()
	expect(toPodcastEpisodePlayerState()).toMatchObject({ format: "video", isPlaying: true, positionSeconds: 85 })
})

test("a film that ends plays no next podcast episode", async () => {
	// a signed-in user's film, played to its end
	toAudioFixture()
	const film = toVideoFixture()
	const nextPodcastEpisodeSpy = spyOn(podcastEpisodeClient, "fetchNextUnplayedPodcastEpisode").mockResolvedValue(
		toPodcastEpisodeFixture({ id: "next-episode" }),
	)
	setPodcastEpisodeListenAccount("listener")
	await playTopicVideo(FILM_PODCAST_EPISODE)
	reportPodcastEpisodeAudioEvent({ type: "ended", loadId: film.toLoad().loadId })
	await Promise.resolve()

	// the film is completed and stopped, and nothing else was asked for
	expect(nextPodcastEpisodeSpy).not.toHaveBeenCalled()
	expect(toPodcastEpisodePlayerState()).toMatchObject({ isPlaying: false })
	expect(toPodcastEpisodePlayerState().podcastEpisode?.id).toBe(FILM_PODCAST_EPISODE.id)
})

test("playing the film stops the audio and continues from the same second, and playing the audio does the reverse", async () => {
	// listen to the audio until 1:40
	const audio = toAudioFixture()
	const film = toVideoFixture()
	await playPodcastEpisode(FILM_PODCAST_EPISODE)
	const audioLoadId = audio.toLoad().loadId
	reportPodcastEpisodeAudioEvent({ type: "position", loadId: audioLoadId, positionSeconds: 100 })

	// play the film. it starts at the same second, with the audio stopped
	await playTopicVideo(FILM_PODCAST_EPISODE)
	expect(film.toLoad()).toMatchObject({ positionSeconds: 100 })
	expect(film.adapter.play).toHaveBeenCalledTimes(1)
	expect(audio.adapter.pause).toHaveBeenCalled()
	expect(audio.adapter.unload).toHaveBeenCalled()
	expect(toPodcastEpisodePlayerState()).toMatchObject({ format: "video", positionSeconds: 100, isPlaying: true })

	// a late event from the audio no longer moves the player
	reportPodcastEpisodeAudioEvent({ type: "position", loadId: audioLoadId, positionSeconds: 5 })
	expect(toPodcastEpisodePlayerState().positionSeconds).toBe(100)

	// watch until 2:30, then play the audio. it starts at the same second, with the film stopped
	reportPodcastEpisodeAudioEvent({ type: "position", loadId: film.toLoad().loadId, positionSeconds: 150 })
	await playPodcastEpisodeAudio(FILM_PODCAST_EPISODE)
	expect(audio.toLoad()).toMatchObject({ positionSeconds: 150 })
	expect(film.adapter.pause).toHaveBeenCalled()
	expect(film.adapter.unload).toHaveBeenCalled()
	expect(toPodcastEpisodePlayerState()).toMatchObject({ format: "audio", positionSeconds: 150, isPlaying: true })
})

test("another podcast episode's play stops the loaded film and plays as audio", async () => {
	// watch a film
	const audio = toAudioFixture()
	const film = toVideoFixture()
	await playTopicVideo(FILM_PODCAST_EPISODE)

	// a play button of another podcast episode with a film plays its audio
	const otherPodcastEpisode = { ...FILM_PODCAST_EPISODE, id: "episode-other" }
	await playPodcastEpisode(otherPodcastEpisode)
	expect(film.adapter.unload).toHaveBeenCalled()
	expect(audio.toLoad().podcastEpisode.id).toBe("episode-other")
	expect(toPodcastEpisodePlayerState()).toMatchObject({ format: "audio", isPlaying: true })
})

test("a film player that goes away pauses the film there, and the docked play continues as audio", async () => {
	// watch the film until 1:10
	const audio = toAudioFixture()
	const film = toVideoFixture()
	await playTopicVideo(FILM_PODCAST_EPISODE)
	reportPodcastEpisodeAudioEvent({ type: "position", loadId: film.toLoad().loadId, positionSeconds: 70 })

	// remove the film player. the film stops where it stood
	unregisterVideoAdapter()
	expect(film.adapter.pause).toHaveBeenCalled()
	expect(toPodcastEpisodePlayerState()).toMatchObject({ format: "audio", positionSeconds: 70, isPlaying: false })

	// the docked play loads the audio at the same second and plays it
	togglePlayback()
	await new Promise((resolve) => setTimeout(resolve, 0))
	expect(audio.toLoad()).toMatchObject({ positionSeconds: 70 })
	expect(toPodcastEpisodePlayerState()).toMatchObject({ format: "audio", isPlaying: true })
})

test("a film play saves one playback start with its format, and the other format saves no other", async () => {
	// a signed-in user starts the film
	const { listen } = toAudioFixture()
	toVideoFixture()
	setPodcastEpisodeListenAccount("listener")
	await playTopicVideo(FILM_PODCAST_EPISODE)

	// play the audio and the film again
	await playPodcastEpisodeAudio(FILM_PODCAST_EPISODE)
	await playTopicVideo(FILM_PODCAST_EPISODE)

	// one start, saved with the film's format
	const playbackStarts = listen.mock.calls.filter(([{ podcastEpisodeListen }]) => podcastEpisodeListen.isPlaybackStart)
	expect(playbackStarts.map(([{ podcastEpisodeListen }]) => podcastEpisodeListen.format)).toEqual(["video"])
})

test("a podcast episode without a film never plays as one", async () => {
	// no film on the podcast episode, and no film without a film player
	toAudioFixture()
	toVideoFixture()
	expect(await playTopicVideo(toPodcastEpisodeFixture())).toBe(false)
	unregisterVideoAdapter()
	await playPodcastEpisode(FILM_PODCAST_EPISODE)
	expect(await playTopicVideo(FILM_PODCAST_EPISODE)).toBe(false)
	expect(toPodcastEpisodePlayerState()).toMatchObject({ format: "audio", isPlaying: true })
})

test("a chapter pill seeks the loaded film instead of loading the audio", async () => {
	// watch the film
	const audio = toAudioFixture()
	const film = toVideoFixture()
	await playTopicVideo(FILM_PODCAST_EPISODE)

	// a pill press seeks the film to the chapter's start, and the audio stays unloaded
	await playPodcastEpisode(FILM_PODCAST_EPISODE, 120)
	expect(film.adapter.seek).toHaveBeenCalledWith(120)
	expect(audio.adapter.load).not.toHaveBeenCalled()
	expect(toPodcastEpisodePlayerState().format).toBe("video")
})

test("the film's play continues the loaded audio at the same speed", async () => {
	// listen until 1:40 at the next speed, then play the film
	const audio = toAudioFixture()
	const film = toVideoFixture()
	await playPodcastEpisode(FILM_PODCAST_EPISODE)
	cyclePlaybackRate()
	const { playbackRate } = toPodcastEpisodePlayerState()
	reportPodcastEpisodeAudioEvent({ type: "position", loadId: audio.toLoad().loadId, positionSeconds: 100 })
	await playTopicVideo(FILM_PODCAST_EPISODE)

	// the film holds the audio's second and speed
	expect(film.toLoad()).toMatchObject({ positionSeconds: 100, playbackRate })
	expect(toPodcastEpisodePlayerState()).toMatchObject({ format: "video", positionSeconds: 100, isPlaying: true })
})

test("a format switch reports only the podcast episode and the format", async () => {
	// listen, then play the film, then play the audio again
	const audio = toAudioFixture()
	toVideoFixture()
	const onFormatSwitched = mock((_podcastEpisode: PodcastEpisode, _format: string) => {})
	audio.adapter.onFormatSwitched = onFormatSwitched
	await playPodcastEpisode(FILM_PODCAST_EPISODE)
	await playTopicVideo(FILM_PODCAST_EPISODE)
	await playPodcastEpisodeAudio(FILM_PODCAST_EPISODE)

	// another podcast episode's play is no switch of the loaded one
	await playTopicVideo(FILM_PODCAST_EPISODE)
	await playPodcastEpisode({ ...FILM_PODCAST_EPISODE, id: "episode-other" })

	// one report per switch, naming the podcast episode and its new format
	const switchReports = onFormatSwitched.mock.calls.map(([podcastEpisode, format]) => [podcastEpisode.id, format])
	expect(switchReports).toEqual([
		[FILM_PODCAST_EPISODE.id, "video"],
		[FILM_PODCAST_EPISODE.id, "audio"],
		[FILM_PODCAST_EPISODE.id, "video"],
	])
})

test("a skip forward before the film is loaded starts the film a skip past its start position", async () => {
	// a film with saved progress at 1:00, on its poster
	toAudioFixture()
	const film = toVideoFixture()
	const savedPodcastEpisode = { ...FILM_PODCAST_EPISODE, progressSeconds: 60 }

	// the press starts the film 30 seconds past the saved progress
	skipTopicVideoBy(savedPodcastEpisode, SKIP_FORWARD_SECONDS)
	await new Promise((resolve) => setTimeout(resolve, 0))
	expect(film.toLoad()).toMatchObject({ positionSeconds: 60 + SKIP_FORWARD_SECONDS })
	expect(film.adapter.play).toHaveBeenCalledTimes(1)
	expect(toPodcastEpisodePlayerState()).toMatchObject({ format: "video", isPlaying: true })

	// a press on the loaded film seeks it, and loads nothing again
	skipTopicVideoBy(savedPodcastEpisode, SKIP_FORWARD_SECONDS)
	expect(film.adapter.seek).toHaveBeenCalledWith(60 + 2 * SKIP_FORWARD_SECONDS)
	expect(film.adapter.load).toHaveBeenCalledTimes(1)
})

test("a skip back before the film is loaded starts the film at zero, or a skip behind the audio's second", async () => {
	// a film with no progress starts at zero
	const audio = toAudioFixture()
	const film = toVideoFixture()
	skipTopicVideoBy(FILM_PODCAST_EPISODE, -SKIP_BACK_SECONDS)
	await new Promise((resolve) => setTimeout(resolve, 0))
	expect(film.toLoad()).toMatchObject({ positionSeconds: 0 })
	expect(toPodcastEpisodePlayerState()).toMatchObject({ format: "video", isPlaying: true })

	// listen to the audio until 1:40. the press takes the film over 15 seconds behind it, with the audio stopped
	await playPodcastEpisodeAudio(FILM_PODCAST_EPISODE)
	reportPodcastEpisodeAudioEvent({ type: "position", loadId: audio.toLoad().loadId, positionSeconds: 100 })
	skipTopicVideoBy(FILM_PODCAST_EPISODE, -SKIP_BACK_SECONDS)
	await new Promise((resolve) => setTimeout(resolve, 0))
	expect(film.toLoad()).toMatchObject({ positionSeconds: 100 - SKIP_BACK_SECONDS })
	expect(audio.adapter.unload).toHaveBeenCalled()
	expect(toPodcastEpisodePlayerState()).toMatchObject({ format: "video", isPlaying: true })
})

test("a speed press before the film is loaded starts the film at the next speed", async () => {
	// a film on its poster, at the speed the player holds
	toAudioFixture()
	const film = toVideoFixture()
	const nextPlaybackRate = toNextPlaybackRate(toPodcastEpisodePlayerState().playbackRate)

	// the press steps the speed and starts the film at it
	cycleTopicVideoPlaybackRate(FILM_PODCAST_EPISODE)
	await new Promise((resolve) => setTimeout(resolve, 0))
	expect(film.toLoad()).toMatchObject({ positionSeconds: 0, playbackRate: nextPlaybackRate })
	expect(toPodcastEpisodePlayerState()).toMatchObject({ format: "video", isPlaying: true })

	// a press on the loaded film steps the speed alone
	cycleTopicVideoPlaybackRate(FILM_PODCAST_EPISODE)
	expect(film.adapter.setPlaybackRate).toHaveBeenCalledWith(toNextPlaybackRate(nextPlaybackRate))
	expect(film.adapter.load).toHaveBeenCalledTimes(1)
})

test("closing the older of two film presses only releases its own preparation", () => {
	// prepare the same player twice
	const { adapter } = toVideoFixture()
	adapter.prepare = mock(() => {})
	const first = preparePodcastEpisodeSource("episode-1", "video", "/film")
	const second = preparePodcastEpisodeSource("episode-1", "video", "/film")
	// check that both preparations returned handles
	expect(adapter.prepare).toHaveBeenCalledTimes(1)
	expect(first).toBeDefined()
	expect(second).toBeDefined()
	if (!first || !second) {
		throw new Error("Film did not prepare")
	}
	// cancel the older handle before the current one
	cancelPreparedPodcastEpisode("episode-1", first)
	expect(toPodcastEpisodePlayerState().preparingEpisodeId).toBe("episode-1")
	cancelPreparedPodcastEpisode("episode-1", second)
	expect(toPodcastEpisodePlayerState().preparingEpisodeId).toBeNull()
})
