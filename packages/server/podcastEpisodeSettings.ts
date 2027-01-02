// the podcast episode settings that read the environment: the speech model that records podcast episodes, how many of
// a scheduled Scan's chapters record at once, how many films render at once, whether the film backfill runs, how many
// generated images a film draws by default, and whether an MCP view plays a film

import type { TopicVideoRenderVersion } from "@carlnotes/contracts/topicVideoWork"
import { toPositiveInteger, toWholeNumber } from "./envSettings"

// the Gemini speech model that records episodes.
// PODCAST_SPEECH_MODEL names another model, and an empty value turns podcast episodes off
const DEFAULT_PODCAST_SPEECH_MODEL = "gemini-3.8-flash-tts"

/**
 * Returns the Gemini speech model that records episodes, or null if PODCAST_SPEECH_MODEL is set empty.
 */
export function podcastEpisodeSpeechModel(): string | null {
	return (Bun.env.PODCAST_SPEECH_MODEL ?? DEFAULT_PODCAST_SPEECH_MODEL).trim() || null
}

/**
 * Whether a speech model is set, which podcast episode recording requires.
 */
export function isPodcastEpisodeRecordingConfigured(): boolean {
	return podcastEpisodeSpeechModel() !== null
}

/** Enable the new queues for recordings started after all pollers deploy. */
export function areRecordingQueuesEnabled(): boolean {
	return Bun.env.PODCAST_RECORDING_QUEUES_ENABLED === "true"
}

// how many of a scheduled Scan's chapters record at once on a worker replica by default. a chapter holds an open speech
// request while it waits for capacity, and little else, so the limit is the speech provider's and not the worker's
const DEFAULT_PODCAST_SCHEDULED_CHAPTER_CONCURRENCY = 32

/**
 * Returns how many of a scheduled Scan's chapters record at once on a worker replica, from
 * PODCAST_SCHEDULED_CHAPTER_CONCURRENCY. Unset, zero, and anything but a whole number above zero read as 32.
 */
export function podcastScheduledChapterConcurrency(): number {
	return toPositiveInteger(Bun.env.PODCAST_SCHEDULED_CHAPTER_CONCURRENCY, DEFAULT_PODCAST_SCHEDULED_CHAPTER_CONCURRENCY)
}

// how many podcast episodes encode at once on a worker replica by default, which is the main worker's two cores. a
// container reports its host's cores and not its own, so the count is a setting
const DEFAULT_PODCAST_ENCODE_CONCURRENCY = 2

/**
 * Returns how many podcast episodes encode at once on a worker replica, from PODCAST_ENCODE_CONCURRENCY, which is set
 * to the replica's cores. Unset, zero, and anything but a whole number above zero read as 2.
 */
export function podcastEncodeConcurrency(): number {
	return toPositiveInteger(Bun.env.PODCAST_ENCODE_CONCURRENCY, DEFAULT_PODCAST_ENCODE_CONCURRENCY)
}

// one film renders at a time on a worker replica by default, so long renders never take slots from recordings
const DEFAULT_TOPIC_VIDEO_CONCURRENCY = 1
const DEFAULT_TOPIC_VIDEO_BACKFILL_CONCURRENCY = 1

/**
 * Returns how many films render at once on a worker replica, from TOPIC_VIDEO_CONCURRENCY. Zero turns
 * films off: no worker polls the film queue, and no recording or backfill starts a film.
 */
export function topicVideoConcurrency(): number {
	return toWholeNumber(Bun.env.TOPIC_VIDEO_CONCURRENCY, DEFAULT_TOPIC_VIDEO_CONCURRENCY)
}

/**
 * Returns how many films the backfill renders at once, from TOPIC_VIDEO_BACKFILL_CONCURRENCY. Zero
 * turns the backfill off.
 */
export function topicVideoBackfillConcurrency(): number {
	return toWholeNumber(Bun.env.TOPIC_VIDEO_BACKFILL_CONCURRENCY, DEFAULT_TOPIC_VIDEO_BACKFILL_CONCURRENCY)
}

/**
 * Whether the film backfill runs: films are on, and the backfill concurrency is above zero.
 */
export function isTopicVideoBackfillEnabled(): boolean {
	return topicVideoConcurrency() > 0 && topicVideoBackfillConcurrency() > 0
}

// how many generated images one film draws at most by default, across all its chapters
const DEFAULT_GENERATED_CHAPTER_IMAGE_LIMIT = 40

/**
 * Returns how many generated images one film draws at most by default, from
 * TOPIC_VIDEO_GENERATED_CHAPTER_IMAGE_LIMIT. Zero turns generated images off.
 */
export function generatedChapterImageLimit(): number {
	return toWholeNumber(Bun.env.TOPIC_VIDEO_GENERATED_CHAPTER_IMAGE_LIMIT, DEFAULT_GENERATED_CHAPTER_IMAGE_LIMIT)
}

/**
 * Returns whether an MCP view plays a podcast episode's film in its frame, from MCP_VIEW_FILM_PLAYBACK.
 */
export function isMcpViewFilmPlaybackEnabled(): boolean {
	return Bun.env.MCP_VIEW_FILM_PLAYBACK === "true"
}

/**
 * Selects the render version once, when a newly published podcast episode starts its film: version 4, with animated
 * chapters, unless TOPIC_VIDEO_ANIMATED_CHAPTERS is "false".
 */
export function newTopicVideoRenderVersion(): TopicVideoRenderVersion {
	return Bun.env.TOPIC_VIDEO_ANIMATED_CHAPTERS === "false" ? 3 : 4
}
