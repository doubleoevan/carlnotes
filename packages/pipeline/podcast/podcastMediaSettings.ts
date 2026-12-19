import type { TopicVideoRenderVersion } from "@carlnotes/contracts/topicVideoWork"
import { loadSpendControlSettings } from "@carlnotes/db/dailySpendCutoffs"
import { newTopicVideoRenderVersion, topicVideoConcurrency } from "@carlnotes/server/podcastEpisodeSettings"

/**
 * Checks whether the administrator has paused Inspection recordings.
 */
export async function isInspectionRecordingPaused(): Promise<boolean> {
	return (await loadSpendControlSettings()).isPodcastEpisodeRecordingPaused
}
/**
 * Returns whether a new podcast episode starts its film: films are on, which a TOPIC_VIDEO_CONCURRENCY of zero turns
 * off, and new films are not paused in the spend control settings. Its name must not change, because a recording under
 * way calls the activity by name.
 */
export async function isTopicPodcastEpisodeVideoEnabled(): Promise<boolean> {
	// Skip the settings read on workers with no film slots.
	if (topicVideoConcurrency() === 0) {
		return false
	}
	return !(await loadSpendControlSettings()).isTopicVideoRenderingPaused
}

/**
 * Returns the topic video render version or false while rendering is disabled.
 */
export async function selectNewTopicVideoRenderVersion(): Promise<TopicVideoRenderVersion | false> {
	return (await isTopicPodcastEpisodeVideoEnabled()) ? newTopicVideoRenderVersion() : false
}
