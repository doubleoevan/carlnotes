import {
	PODCAST_EPISODE_STANDARD_CHAPTER_TASK_QUEUE,
	PODCAST_EPISODE_TASK_QUEUE,
	PODCAST_EPISODE_WRITE_TASK_QUEUE,
} from "@carlnotes/contracts/podcastEpisodeWork"
import {
	INSPECTION_SNAPSHOT_TIMEOUT_MS,
	PODCAST_CHAPTER_RETRY_POLICY,
	PODCAST_WRITE_ATTEMPTS,
	PODCAST_WRITE_TIMEOUT_MS,
	STANDARD_CHAPTER_TOTAL_TIMEOUT_MS,
} from "@carlnotes/pipeline/stageTimeouts"
import { proxyActivities } from "@temporalio/workflow"
import type * as activities from "./recordPodcastEpisodeActivities"

type RecordingActivities = ReturnType<typeof proxyActivities<typeof activities>>

// Use the decision recorded at workflow start for each activity, including after a replay.
export function recordingQueues(
	useRecordingQueues: boolean,
	chapterTimeoutMs: number,
): {
	writes: RecordingActivities
	publishInspectionPodcastEpisode: RecordingActivities["publishInspectionPodcastEpisode"]
	recordStandardChapter: RecordingActivities["recordPodcastEpisodeChapter"]
} {
	// Allow extra time for the snapshot that supplies an Inspection's chapter stills.
	const writeOptions = {
		taskQueue: useRecordingQueues ? PODCAST_EPISODE_WRITE_TASK_QUEUE : PODCAST_EPISODE_TASK_QUEUE,
		retry: { maximumAttempts: PODCAST_WRITE_ATTEMPTS },
	}
	const writes = proxyActivities<typeof activities>({ ...writeOptions, startToCloseTimeout: PODCAST_WRITE_TIMEOUT_MS })
	const { publishInspectionPodcastEpisode } = proxyActivities<typeof activities>({
		...writeOptions,
		startToCloseTimeout: INSPECTION_SNAPSHOT_TIMEOUT_MS,
	})

	// Keep the chapter's original retry and timeout limits.
	const { recordPodcastEpisodeChapter: recordStandardChapter } = proxyActivities<typeof activities>({
		taskQueue: useRecordingQueues ? PODCAST_EPISODE_STANDARD_CHAPTER_TASK_QUEUE : PODCAST_EPISODE_TASK_QUEUE,
		startToCloseTimeout: chapterTimeoutMs,
		scheduleToCloseTimeout: STANDARD_CHAPTER_TOTAL_TIMEOUT_MS,
		retry: PODCAST_CHAPTER_RETRY_POLICY,
	})
	return { writes, publishInspectionPodcastEpisode, recordStandardChapter }
}
