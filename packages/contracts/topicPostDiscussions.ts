// a Topic Post Discussion, which customer copy calls the Coffee Break Discussion: when the first one records, what a
// regenerate sends, and how the podcast player holds one
import { z } from "zod"
import type { PodcastEpisode } from "./podcast"
import { MINUTE_MS } from "./time"
import type { TopicPostResponse } from "./topicPosts"

// the wait from a Topic Post's publish to its first discussion, which reads the text the author settled on in the
// first edits
export const TOPIC_POST_DISCUSSION_WAIT_MS = 15 * MINUTE_MS

// the longest note a regenerate takes to steer a discussion's hosts
export const TOPIC_POST_DISCUSSION_HINT_MAX_CHARS = 500

// a regenerate of a Topic Post's discussion, with an optional note for the hosts
export const topicPostDiscussionRegeneratePayload = z.object({
	hint: z.string().trim().max(TOPIC_POST_DISCUSSION_HINT_MAX_CHARS).optional(),
})

// what a regenerate returns: the recording that is under way
export const topicPostDiscussionRegenerateResponse = z.object({ discussionId: z.string() })

// what the two hosts' recorded talk about a Topic Post is called, never shortened
export const TOPIC_POST_DISCUSSION_TITLE = "Coffee Break Discussion"

// the id the podcast player holds a Topic Post's discussion under: this prefix, the Topic Post's id, and the
// recording's id
const DISCUSSION_PLAYER_ID_PREFIX = "topic-post-discussion:"

/**
 * Returns the id of the Topic Post whose discussion the podcast player holds under an id, or null for a podcast
 * episode's own id.
 */
export function toDiscussionTopicPostId(podcastEpisodeId: string): string | null {
	if (!podcastEpisodeId.startsWith(DISCUSSION_PLAYER_ID_PREFIX)) {
		return null
	}
	return podcastEpisodeId.slice(DISCUSSION_PLAYER_ID_PREFIX.length).split(":")[0] || null
}

/**
 * Returns the path of a Topic Post's discussion audio, which serves its newest recording.
 */
export function toTopicPostDiscussionAudioPath(topicPostId: string): string {
	return `/api/topic-posts/${encodeURIComponent(topicPostId)}/discussion/audio.mp3`
}

/**
 * Returns a Topic Post's discussion in the shape the podcast player plays: the Topic Post's title after the
 * discussion's name, the Topic Post's page and image, no chapters, and no saved progress. Null for a Topic Post with no
 * recording to play.
 */
export function toTopicPostDiscussionPodcastEpisode(topicPost: TopicPostResponse): PodcastEpisode | null {
	if (!topicPost.discussion?.id) {
		return null
	}
	return {
		// the recording under the Topic Post's name, with no season and no number
		id: `${DISCUSSION_PLAYER_ID_PREFIX}${topicPost.id}:${topicPost.discussion.id}`,
		title: `${TOPIC_POST_DISCUSSION_TITLE} · ${topicPost.title}`,
		description: topicPost.summary,
		season: null,
		episodeNumber: null,
		durationSeconds: topicPost.discussion.durationSeconds,
		publishedAt: topicPost.publishedAt,
		// the Topic Post's page, its Topic, and its image as the cover
		pagePath: topicPost.path,
		topicId: topicPost.topicId,
		topicVisibility: topicPost.isTopicPublic ? "public" : "private",
		image: topicPost.image,
		coverUrl: topicPost.image?.list.url ?? null,
		smallCoverUrl: topicPost.image?.thumbnail.url ?? null,
		// one recording with no chapters, no saved progress, and no question to the hosts
		status: "published",
		audioUrl: toTopicPostDiscussionAudioPath(topicPost.id),
		chapterCount: 0,
		chapters: [],
		progressSeconds: 0,
		isCompleted: false,
		isVoiceChatConfigured: false,
	}
}
