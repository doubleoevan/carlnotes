// the layout's dialog for a returned film renders nothing, and loads no film player, until a film returns

import { expect, spyOn, test } from "bun:test"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import * as playlistClient from "@carlnotes/client/recentUpdatesVideoClient"
import * as findingClient from "@carlnotes/client/topicFindingClient"
import type {
	ChapterPlaylistSlotProps,
	RecentUpdatesVideoPlayerElements,
} from "@carlnotes/core/components/RecentUpdatesVideoPlayer"
import { TopicVideoPlayer, type TopicVideoPlayerElements } from "@carlnotes/core/components/TopicVideoPlayer"
import { playTopicVideo, seekPlaybackTo } from "@carlnotes/core/stores/podcastEpisodePlayerStore"
import {
	FILM_PODCAST_EPISODE,
	resetPodcastEpisodePlayerFixture,
	toAudioFixture,
	toVideoFixture,
} from "@carlnotes/core/stores/podcastEpisodePlayerTestFixtures"
import { act } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { ReturnedTopicVideoDialog } from "./ReturnedTopicVideoDialog"
import { TOPIC_VIDEO_PLAYER_ELEMENTS } from "./TopicVideoPlayer"

test("stacked pages of the same episode attach its playing film only to the focused page", async () => {
	// isolate the badge from platform video controls
	const { renderTestHook } = await import("@/lib/hookTestHarness")
	const elements: TopicVideoPlayerElements = {
		...TOPIC_VIDEO_PLAYER_ELEMENTS,
		Surface: ({ isTopicVideoLoaded }) => (isTopicVideoLoaded ? <span data-film-view /> : null),
		SeekBar: () => null,
		Controls: () => null,
		ControlButton: () => null,
	}

	// Keep both episode pages mounted around an intermediate episode, as a native navigation stack does.
	using _playerFixture = { [Symbol.dispose]: resetPodcastEpisodePlayerFixture }
	toAudioFixture()
	toVideoFixture()
	await playTopicVideo(FILM_PODCAST_EPISODE, 85)
	const pages = {
		first: FILM_PODCAST_EPISODE,
		other: { ...FILM_PODCAST_EPISODE, id: "other" },
		return: FILM_PODCAST_EPISODE,
	}
	const harness = await renderTestHook(
		() => "first",
		(focusedPage) =>
			Object.entries(pages).map(([page, episode]) => (
				<div key={page} data-page={page}>
					<TopicVideoPlayer podcastEpisode={episode} elements={elements} isPageFocused={focusedPage === page} />
				</div>
			)),
	)
	const attached = () =>
		[...harness.container.querySelectorAll("[data-film-view]")].map((view) =>
			view.closest("div[data-page]")?.getAttribute("data-page"),
		)
	try {
		// The covered page releases its picture, and Back reattaches the film to the original page.
		expect(attached()).toEqual(["first"])
		await harness.render(() => "other")
		expect(attached()).toEqual([])
		await harness.render(() => "return")
		expect(attached()).toEqual(["return"])
		await harness.render(() => "first")
		expect(attached()).toEqual(["first"])
	} finally {
		await harness.close()
	}
})

test("a page with no returned film renders no dialog", () => {
	expect(renderToStaticMarkup(<ReturnedTopicVideoDialog />)).toBe("")
})

test("the Video dialog and its film player reach the layout through a dynamic import alone", () => {
	// the module the layout imports, and each of its static imports
	const moduleSource = readFileSync(join(import.meta.dir, "ReturnedTopicVideoDialog.tsx"), "utf8")
	const staticImports = moduleSource.match(/^import .*$/gm) ?? []
	expect(staticImports.filter((staticImport) => /VideoDialog|VideoPlayer/.test(staticImport))).toEqual([])
	expect(moduleSource).toContain('import("./TopicVideoDialog")')
})

test("recent updates video preloads, seeks, stale clips and skips only report the active chapter’s actual playback", async () => {
	const { RecentUpdatesVideoPlayer } = await import("@carlnotes/core/components/RecentUpdatesVideoPlayer")
	const { toRecentUpdatesVideoStoryRequest } = await import("@carlnotes/core/lib/topicUpdatesStories")
	const { renderTestHook } = await import("@/lib/hookTestHarness")
	const story = toRecentUpdatesVideoStoryRequest("ready")
	const videoRequest = {
		...story,
		fixtureMediaPath: undefined,
		userId: "reader",
		read: story.read.then((recentUpdatesVideo) => ({
			...recentUpdatesVideo,
			intro: { ...recentUpdatesVideo.intro!, durationSeconds: 20 },
			chapters: recentUpdatesVideo.chapters.map((chapter) => ({ ...chapter, endSeconds: chapter.startSeconds + 40 })),
			outro: { ...recentUpdatesVideo.outro!, durationSeconds: 20 },
		})),
	}
	const slots = new Map<string, ChapterPlaylistSlotProps>()
	let seek: ((position: number) => void) | undefined
	let skip: ((seconds: number) => void) | undefined
	const noop = () => null
	const elements: RecentUpdatesVideoPlayerElements = {
		Group: ({ children }) => <div>{children}</div>,
		Text: ({ children }) => <span>{children}</span>,
		Slot: (props) => {
			slots.set(props.item.id, props)
			return <div data-chapter={props.item.id} data-active={props.active} />
		},
		Feedback: noop,
		Controls: ({ onSkip }) => {
			skip = onSkip
			return null
		},
		Loading: noop,
		Action: ({ label, onPress }) => (
			<button type="button" onClick={onPress}>
				{label}
			</button>
		),
		ControlButton: ({ label, onPress }) => (
			<button type="button" onClick={onPress}>
				{label}
			</button>
		),
		PlayButton: ({ label, onPress }) => <button type="button" aria-label={label} onClick={onPress} />,
		SeekBar: (props) => {
			seek = "timeline" in props ? props.timeline.onSeek : undefined
			return null
		},
		Byline: noop,
		EpisodeLink: ({ href, children }) => <a href={href}>{children}</a>,
	}
	const harness = await renderTestHook(
		() => videoRequest,
		(p) => <RecentUpdatesVideoPlayer videoRequest={p} elements={elements} />,
	)
	const plays = spyOn(playlistClient, "sendRecentUpdatesVideoPlayed").mockResolvedValue(undefined)
	const consumed = spyOn(findingClient, "sendTopicFindingConsumed").mockResolvedValue(undefined)
	try {
		// The ready next slot cannot count a play or consume a Finding before handoff.
		const intro = slots.get("intro")!
		const preload = slots.get("story-chapter")!
		expect(preload.active).toBe(false)
		await act(async () => {
			preload.onStarted()
			preload.onEnded()
			intro.onEnded()
		})
		expect(plays).not.toHaveBeenCalled()
		const active = slots.get("story-chapter")!
		expect(active.active).toBe(true)
		expect(active.captions).toBe(false)
		expect(harness.container.querySelector("a")?.parentElement?.querySelector("button")).toBeNull()
		await act(async () => {
			active.onStarted()
			active.onStarted()
			intro.onEnded()
		})
		expect(plays).toHaveBeenCalledTimes(1)
		expect(harness.container.querySelector("a")?.getAttribute("href")).toBe("/topics/coffee/coffee/episodes/1/5")
		expect(harness.container.querySelector("a")?.textContent).toBe("Coffee at harvest time")
		// The operating system presents this element even as the chapter and its source change.
		const presented = harness.container.querySelector('[data-chapter="story-chapter"]')
		await act(async () => active.onPresentationChange(true))
		// Scrubbing to the end advances without consuming. A stale end from that slot has no effect.
		await act(async () => seek?.(60))
		await act(async () => active.onEnded())
		expect(consumed).not.toHaveBeenCalled()
		expect(slots.get("outro")?.active).toBe(true)
		expect(harness.container.querySelector('[data-chapter="outro"]')).toBe(presented)
		await act(async () => seek?.(20))
		// Returning mounts the upcoming clip immediately without disturbing the current view or its seek.
		const chapterSeek = slots.get("story-chapter")!.seek
		await act(async () => slots.get("story-chapter")!.onPresentationChange(false))
		expect(harness.container.querySelector('[data-chapter="story-chapter"]')).toBe(presented)
		expect(harness.container.querySelector('[data-chapter="outro"][data-active="false"]')).not.toBeNull()
		expect(slots.get("story-chapter")!.seek).toBe(chapterSeek)
		await act(async () => slots.get("story-chapter")!.onPresentationChange(true))
		const replay = slots.get("story-chapter")!
		await act(async () => {
			replay.onStarted()
			replay.onTime(replay.item.endSeconds)
			replay.onEnded()
		})
		expect(consumed).toHaveBeenCalledTimes(1)
		expect(consumed).toHaveBeenCalledWith({ findingId: "story-finding", isConsumed: true, cause: "playback" })
		expect(plays).toHaveBeenCalledTimes(1)
		// The outro stops the recent updates video and leaves replay to the ordinary player control.
		await act(async () => slots.get("outro")!.onEnded())
		expect(slots.get("outro")?.playing).toBe(false)
		expect(harness.container.textContent).not.toContain("Keep watching")
		expect(harness.container.querySelectorAll("[data-chapter]")).toHaveLength(1)
		await act(async () => slots.get("outro")!.onPresentationChange(false))
		expect(harness.container.querySelector('[data-chapter="outro"]')).toBe(presented)
		expect(harness.container.querySelector('[data-chapter="intro"][data-active="false"]')).not.toBeNull()
		expect(slots.get("outro")!.playing).toBe(false)

		// A skip past the finished recent updates video still leaves Play ready to replay the intro.
		await act(async () => skip?.(30))
		await act(async () => harness.container.querySelector<HTMLButtonElement>('[aria-label="Play"]')?.click())
		expect(slots.get("intro")?.playing).toBe(true)
		expect(slots.get("outro")?.playing).toBe(false)

		// Skipping across a chapter boundary while paused moves the playhead and keeps it paused.
		await act(async () => harness.container.querySelector<HTMLButtonElement>('[aria-label="Pause"]')?.click())
		await act(async () => skip?.(30))
		expect(slots.get("story-chapter")?.active).toBe(true)
		expect(slots.get("story-chapter")?.playing).toBe(false)

		expect(slots.get("story-chapter")?.seek?.seconds).toBe(11)
		await act(async () => skip?.(-15))
		expect(slots.get("intro")?.seek?.seconds).toBe(15)
		expect(slots.get("intro")?.playing).toBe(false)
		await act(async () => skip?.(-30))
		expect(slots.get("intro")?.seek?.seconds).toBe(0)
		await act(async () => seek?.(75))
		await act(async () => skip?.(30))
		expect(slots.get("outro")?.seek?.seconds).toBe(20)
		expect(slots.get("outro")?.playing).toBe(false)

		// Closing cancels late media events from the current chapter too.
		await act(async () => seek?.(25))
		const beforeClose = harness.container.querySelector('[data-chapter="story-chapter"][data-active="true"]')
		expect(beforeClose).not.toBeNull()
		videoRequest.controller.abort()
		await act(async () => slots.get("story-chapter")!.onEnded())
		expect(harness.container.querySelector('[data-active="true"]')).toBe(beforeClose)
		expect(slots.get("story-chapter")?.seek?.seconds).toBe(6)
		expect(consumed).toHaveBeenCalledTimes(1)
	} finally {
		plays.mockRestore()
		consumed.mockRestore()
		await harness.close()
	}
})

test("the film dialog and page follow the issue at the playhead and clear it on an overview", async () => {
	// isolate the badge from platform video controls
	const { renderTestHook } = await import("@/lib/hookTestHarness")
	const elements: TopicVideoPlayerElements = {
		...TOPIC_VIDEO_PLAYER_ELEMENTS,
		Surface: () => null,
		SeekBar: () => null,
		Controls: () => null,
		ControlButton: () => null,
	}

	// play two Inspection Findings followed by an overview without a linked status
	using _playerFixture = { [Symbol.dispose]: resetPodcastEpisodePlayerFixture }
	toAudioFixture()
	toVideoFixture()
	const chapter = { findingId: null, sourceUrl: "", rating: null, faviconPath: null }
	const episode = {
		...FILM_PODCAST_EPISODE,
		chapters: [
			{
				...chapter,
				position: 0,
				title: "Slow lookup",
				startSeconds: 0,
				endSeconds: 30,
				inspectionFindingId: "one",
				inspectionFindingStatus: "open" as const,
			},
			{
				...chapter,
				position: 1,
				title: "Extra request",
				startSeconds: 30,
				endSeconds: 60,
				inspectionFindingId: "two",
				inspectionFindingStatus: "fixed" as const,
			},
			{ ...chapter, position: 2, title: "Overview", startSeconds: 60, endSeconds: 90, inspectionFindingId: null },
		],
	}

	// start in the first chapter with the dialog open
	await playTopicVideo(episode, 5)
	const view = await renderTestHook(
		() => false,
		(isCard) => <TopicVideoPlayer podcastEpisode={episode} isCard={isCard} elements={elements} />,
	)
	try {
		// seek forward in the dialog, then back on the page without reloading the episode
		expect(view.container.textContent).toContain("Chapter 1 · Open")
		await act(async () => seekPlaybackTo(35))
		expect(view.container.textContent).toContain("Chapter 2 · Fix verified")
		expect(view.container.textContent).not.toContain("Chapter 1 · Open")
		await view.render(() => true)
		expect(view.container.textContent).toContain("Chapter 2 · Fix verified")
		await act(async () => seekPlaybackTo(65))
		expect(view.container.textContent).not.toContain("Chapter 2 · Fix verified")
		await act(async () => seekPlaybackTo(12))
		expect(view.container.textContent).toContain("Chapter 1 · Open")
	} finally {
		await view.close()
	}
})

test("a Skill video keeps its CPU icon before Skill on the page and in the dialog", async () => {
	// Render the actual badge above a local video surface in both player layouts.
	const { renderTestHook } = await import("@/lib/hookTestHarness")
	const elements: TopicVideoPlayerElements = {
		...TOPIC_VIDEO_PLAYER_ELEMENTS,
		Surface: () => null,
		SeekBar: () => null,
		Controls: () => null,
		ControlButton: () => null,
	}
	const packageSkill = { registry: "npm" as const, name: "hono" }
	const episode = { ...FILM_PODCAST_EPISODE, packageSkill }
	const view = await renderTestHook(
		() => false,
		(isCard) => <TopicVideoPlayer podcastEpisode={episode} isCard={isCard} elements={elements} />,
	)
	try {
		// Keep a single visible label in the existing non-interactive overlay.
		for (const isCard of [false, true]) {
			await view.render(() => isCard)
			const icons = view.container.querySelectorAll(".lucide-cpu-ai")
			expect(icons).toHaveLength(1)
			const badge = icons[0]?.closest('[data-slot="badge"]')
			expect(badge?.textContent).toBe("Skill")
			expect(badge?.firstElementChild?.contains(icons[0] ?? null)).toBe(true)
			expect(badge?.parentElement?.classList.contains("pointer-events-none")).toBe(true)
		}
	} finally {
		await view.close()
	}
})
