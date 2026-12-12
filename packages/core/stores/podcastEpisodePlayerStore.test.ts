import { afterEach, expect, mock, spyOn, test } from "bun:test"
import * as podcastEpisodeClient from "@carlnotes/client/podcastEpisodeClient"
import type { PodcastEpisode } from "@carlnotes/contracts/podcast"
import { toPodcastEpisodeFixture } from "@carlnotes/contracts/podcastEpisodeTestFixtures"
import { toTopicPostDiscussionPodcastEpisode } from "@carlnotes/contracts/topicPostDiscussions"
import { TOPIC_POST_DISCUSSION_STORY } from "../lib/topicPostStories"
import { setPodcastEpisodeListenAccount } from "./podcastEpisodeListenStore"
import { playPodcastEpisodeChapter, togglePodcastEpisodePlayback } from "./podcastEpisodePlayActions"
import {
	clearPodcastEpisodePlayer,
	cyclePlaybackRate,
	pausePodcastEpisode,
	playPodcastEpisode,
	reportPodcastEpisodeAudioEvent,
	seekPlaybackTo,
	skipPodcastEpisodeChapter,
	togglePlayback,
	toPodcastEpisodePlayerState,
} from "./podcastEpisodePlayerStore"

import { resetPodcastEpisodePlayerFixture, toAudioFixture } from "./podcastEpisodePlayerTestFixtures"

afterEach(resetPodcastEpisodePlayerFixture)

test("loaded chapter selection and paused seeking preserve the shared player", async () => {
	// load saved progress, seek while paused, and keep adjacent chapter boundaries
	const { adapter } = toAudioFixture()
	await playPodcastEpisode(toPodcastEpisodeFixture({ progressSeconds: 45 }))
	pausePodcastEpisode()
	seekPlaybackTo(90)
	expect(toPodcastEpisodePlayerState()).toMatchObject({ positionSeconds: 90, isPlaying: false })
	// a skip back stops at the first chapter
	skipPodcastEpisodeChapter(-1)
	expect(toPodcastEpisodePlayerState().positionSeconds).toBe(0)
	skipPodcastEpisodeChapter(-1)
	expect(toPodcastEpisodePlayerState().positionSeconds).toBe(0)
	// a chapter of the loaded podcast episode plays with no second load
	await playPodcastEpisodeChapter("episode-1", 1)
	expect(toPodcastEpisodePlayerState()).toMatchObject({ positionSeconds: 60, isPlaying: true })
	expect(adapter.load).toHaveBeenCalledTimes(1)
})

test("a completed episode starts at zero unless an explicit chapter takes precedence", async () => {
	toAudioFixture()
	await playPodcastEpisode(toPodcastEpisodeFixture({ isCompleted: true, progressSeconds: 600 }))
	expect(toPodcastEpisodePlayerState().positionSeconds).toBe(0)
	await playPodcastEpisode(toPodcastEpisodeFixture(), 60)
	expect(toPodcastEpisodePlayerState().positionSeconds).toBe(60)
})

test("one real play records one start across toggles and skips", async () => {
	// play, toggle twice, seek, and report progress
	const { listen, adapter, toLoad } = toAudioFixture()
	setPodcastEpisodeListenAccount("listener")
	await playPodcastEpisode(toPodcastEpisodeFixture())
	// pause, resume, seek, and a position, all in one play
	togglePlayback()
	togglePlayback()
	seekPlaybackTo(70)
	reportPodcastEpisodeAudioEvent({ type: "position", loadId: toLoad().loadId, positionSeconds: 80 })

	// one start and one visit event
	expect(listen.mock.calls.filter(([{ podcastEpisodeListen }]) => podcastEpisodeListen.isPlaybackStart)).toHaveLength(1)
	expect(adapter.onVisitEvent).toHaveBeenCalledTimes(1)
})

test("progress saves follow thirty seconds and visitors have no personal listens", async () => {
	// the audio, and a clock the test moves
	const { listen, toLoad } = toAudioFixture()
	let now = 100_000
	spyOn(Date, "now").mockImplementation(() => now)

	// a visitor's play sends no listen
	await playPodcastEpisode(toPodcastEpisodeFixture())
	expect(listen).not.toHaveBeenCalled()
	// a signed-in user's progress is saved
	setPodcastEpisodeListenAccount("listener")
	await playPodcastEpisode(toPodcastEpisodeFixture({ id: "episode-2" }))
	listen.mockClear()
	// report a position at each count of seconds
	for (const elapsedSeconds of [29, 30, 31, 59, 60]) {
		now = 100_000 + elapsedSeconds * 1000
		reportPodcastEpisodeAudioEvent({ type: "position", loadId: toLoad().loadId, positionSeconds: elapsedSeconds })
	}
	expect(listen.mock.calls.map(([{ podcastEpisodeListen }]) => podcastEpisodeListen.progressSeconds)).toEqual([30, 60])
})

test("late next-episode responses cannot replace a later user choice", async () => {
	const { toLoad } = toAudioFixture()
	const nextEpisode = Promise.withResolvers<PodcastEpisode | null>()
	spyOn(podcastEpisodeClient, "fetchNextUnplayedPodcastEpisode").mockReturnValue(nextEpisode.promise)
	setPodcastEpisodeListenAccount("listener")
	await playPodcastEpisode(toPodcastEpisodeFixture())
	// the episode ends, and the user picks another before the next one loads
	reportPodcastEpisodeAudioEvent({ type: "ended", loadId: toLoad().loadId })
	await playPodcastEpisode(toPodcastEpisodeFixture({ id: "chosen-episode" }))
	nextEpisode.resolve(toPodcastEpisodeFixture({ id: "late-episode" }))
	await nextEpisode.promise
	expect(toPodcastEpisodePlayerState().podcastEpisode?.id).toBe("chosen-episode")
})

test("clearing playback retires pending loads, fetches, and audio events", async () => {
	const { toLoad, adapter } = toAudioFixture()
	await playPodcastEpisode(toPodcastEpisodeFixture())
	const oldLoadId = toLoad().loadId
	// a fetch still pending as the player clears
	const fetchedEpisode = Promise.withResolvers<PodcastEpisode | null>()
	spyOn(podcastEpisodeClient, "fetchPodcastEpisode").mockReturnValue(fetchedEpisode.promise)

	// clear while a play waits on its fetch
	const pendingPlay = togglePodcastEpisodePlayback("episode-2")
	clearPodcastEpisodePlayer()
	fetchedEpisode.resolve(toPodcastEpisodeFixture({ id: "episode-2" }))
	await pendingPlay
	// a late event of the cleared load changes nothing
	reportPodcastEpisodeAudioEvent({ type: "playback", isPlaying: true, loadId: oldLoadId })
	expect(toPodcastEpisodePlayerState()).toMatchObject({ podcastEpisode: null, isPlaying: false })
	expect(adapter.play).toHaveBeenCalledTimes(1)
})

test("a rejected play records no start and speed survives replacement", async () => {
	const { adapter, listen } = toAudioFixture()
	setPodcastEpisodeListenAccount("listener")
	// a play the platform rejects
	adapter.play = mock(async () => {
		throw new Error("play rejected")
	})
	expect(await playPodcastEpisode(toPodcastEpisodeFixture())).toBe(false)
	expect(listen.mock.calls.some(([{ podcastEpisodeListen }]) => podcastEpisodeListen.isPlaybackStart)).toBe(false)
	// the speed carries to the next podcast episode
	cyclePlaybackRate()
	await playPodcastEpisode(toPodcastEpisodeFixture({ id: "episode-2" }))
	expect(toPodcastEpisodePlayerState().playbackRate).toBe(1.25)

	// cycle the speed back to 1
	for (let i = 0; i < 4; i += 1) {
		cyclePlaybackRate()
	}
})

test("a delayed audio load cannot start after pause, replacement, or clearing", async () => {
	// leave source resolution pending while a newer action retires its automatic play
	for (const retire of [pausePodcastEpisode, clearPodcastEpisodePlayer]) {
		const { adapter } = toAudioFixture()
		const ready = Promise.withResolvers<void>()
		adapter.load = mock(() => ready.promise)
		// retire the play while its load is pending
		const pendingPlay = playPodcastEpisode(toPodcastEpisodeFixture())
		retire()
		ready.resolve()

		// the retired load never plays
		expect(await pendingPlay).toBe(false)
		expect(adapter.play).not.toHaveBeenCalled()
	}
})

test("replaying a completed loaded episode clears completion and starts at zero", async () => {
	const { toLoad } = toAudioFixture()
	await playPodcastEpisode(toPodcastEpisodeFixture())
	reportPodcastEpisodeAudioEvent({ type: "position", loadId: toLoad().loadId, positionSeconds: 600 })
	reportPodcastEpisodeAudioEvent({ type: "ended", loadId: toLoad().loadId })
	expect(toPodcastEpisodePlayerState().podcastEpisode?.isCompleted).toBe(true)
	togglePlayback()
	expect(toPodcastEpisodePlayerState()).toMatchObject({
		positionSeconds: 0,
		isPlaying: true,
		podcastEpisode: { isCompleted: false },
	})
})

test("seeking or changing speed checkpoints immediately without adding a listen", async () => {
	const { adapter, listen } = toAudioFixture()
	adapter.onCheckpoint = mock(() => {})
	await playPodcastEpisode(toPodcastEpisodeFixture())
	pausePodcastEpisode()
	// a seek and a speed change, each a checkpoint and neither a listen
	const listenCountBeforeSeek = listen.mock.calls.length
	seekPlaybackTo(75)
	cyclePlaybackRate()
	expect(adapter.onCheckpoint).toHaveBeenLastCalledWith(
		expect.objectContaining({ positionSeconds: 75, playbackRate: 1.25 }),
	)
	expect(listen.mock.calls).toHaveLength(listenCountBeforeSeek)

	// cycle the speed back to 1
	for (let i = 0; i < 4; i += 1) {
		cyclePlaybackRate()
	}
})

test("a Topic Post's discussion saves no progress, and ends with no next episode", async () => {
	// the discussion in the player's shape, played by a signed-in user
	const { toLoad, listen } = toAudioFixture()
	const nextPodcastEpisodeSpy = spyOn(podcastEpisodeClient, "fetchNextUnplayedPodcastEpisode").mockResolvedValue(null)
	setPodcastEpisodeListenAccount("listener")
	const discussion = toTopicPostDiscussionPodcastEpisode(TOPIC_POST_DISCUSSION_STORY)
	if (!discussion) {
		throw new Error("the story's post has a recording")
	}
	await playPodcastEpisode(discussion)

	// neither its playback, its position, nor its end reaches the episode routes
	reportPodcastEpisodeAudioEvent({ type: "position", loadId: toLoad().loadId, positionSeconds: 31 })
	reportPodcastEpisodeAudioEvent({ type: "ended", loadId: toLoad().loadId })
	await Promise.resolve()
	expect(listen).not.toHaveBeenCalled()
	expect(nextPodcastEpisodeSpy).not.toHaveBeenCalled()
	expect(toPodcastEpisodePlayerState().podcastEpisode?.isCompleted).toBe(true)
})
