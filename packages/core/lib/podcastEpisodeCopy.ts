// a podcast episode's words that are the same on the web and in the app: the lines shown if it fails to load or
// play, the lines shown while it records and while its film renders, the titles of the film section on its topic's
// page and on its own page, and the podcast's name on a topic's page
import { PODCAST_NAME } from "@carlnotes/contracts/podcastEpisodes"
import type { TopicResponse } from "@carlnotes/contracts/topics"
import { isInspectionTopic } from "./inspectionTopicPage"

export const PODCAST_EPISODE_LOAD_FAILED_TEXT = "This podcast episode could not load. Try again."
export const PODCAST_EPISODE_PLAY_FAILED_TEXT = "This podcast episode could not play. Try again."
export const TOPIC_VIDEO_SECTION_TITLE = "Coffee Break Cinema"
export const PODCAST_EPISODE_VIDEO_SECTION_TITLE = "Coffee Break Film"

// an inspection Topic's podcast and film names, in place of the Coffee Break names
const INSPECTION_PODCAST_NAME = "Health Code podcast"
const INSPECTION_VIDEO_SECTION_TITLE = "Health Code film"

/**
 * Returns the podcast's name on a topic's page: "Health Code podcast" on an inspection Topic and "Coffee Break
 * podcast" on any other.
 */
export function toTopicPodcastName(topic: Pick<TopicResponse, "inspectionKind"> | null | undefined): string {
	return isInspectionTopic(topic) ? INSPECTION_PODCAST_NAME : PODCAST_NAME
}

/**
 * Returns the film section's title on a topic's page: "Health Code film" on an inspection Topic and "Coffee Break
 * Cinema" on any other.
 */
export function toTopicVideoSectionTitle(topic: Pick<TopicResponse, "inspectionKind"> | null | undefined): string {
	return isInspectionTopic(topic) ? INSPECTION_VIDEO_SECTION_TITLE : TOPIC_VIDEO_SECTION_TITLE
}

/**
 * Returns the film section's title on a podcast episode's page: "Health Code film" for an inspection Topic's podcast
 * episode and "Coffee Break Film" for any other.
 */
export function toPodcastEpisodeVideoSectionTitle(
	topic: Pick<TopicResponse, "inspectionKind"> | null | undefined,
): string {
	return isInspectionTopic(topic) ? INSPECTION_VIDEO_SECTION_TITLE : PODCAST_EPISODE_VIDEO_SECTION_TITLE
}

// a line the unpublished card shows while work is in progress: its emoji, hidden from a screen reader, and its text
export type PodcastEpisodeProgressLine = { emoji: string; text: string }

// the line while a podcast episode records, and the line while a published podcast episode's film renders
export const PODCAST_EPISODE_RECORDING_LINE: PodcastEpisodeProgressLine = {
	emoji: "🤫",
	text: "Carl and Vienna are recording...",
}
export const TOPIC_VIDEO_RENDERING_LINE: PodcastEpisodeProgressLine = {
	emoji: "🎬",
	text: "Carl and Vienna are filming...",
}
