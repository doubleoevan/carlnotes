// the film and backfill queue groups' Workers: new films on one queue, rebuilds on another, and the backfill of each Topic's
// latest podcast episode on a third, so none waits behind another for a Worker and none takes a recording's slot

import {
	TOPIC_VIDEO_BACKFILL_TASK_QUEUE,
	TOPIC_VIDEO_REBUILD_TASK_QUEUE,
	TOPIC_VIDEO_TASK_QUEUE,
} from "@carlnotes/contracts/topicVideoWork"
import { startTopicVideoBackfillWorkflow } from "@carlnotes/pipeline/topicVideo/topicVideoWorkflowClient"
import { reportError } from "@carlnotes/server/monitoring"
import { topicVideoBackfillConcurrency, topicVideoConcurrency } from "@carlnotes/server/podcastEpisodeSettings"
import type { CreateWorkerOptions, readTopicVideoStartup } from "./temporalWorkers"
import * as topicVideoBackfillActivities from "./workflows/backfillTopicVideosActivities"
import * as topicVideoActivities from "./workflows/renderTopicVideoActivities"

/**
 * Creates the Topic Video Workers through the create function and returns them. The backfill's Worker is left out if
 * the backfill is off, so its queue stays unpolled.
 */
export function createTopicVideoWorkers<CreatedWorker>(
	createWorker: (workerOptions: CreateWorkerOptions) => CreatedWorker,
	{ isTopicVideoQueuePolled, isTopicVideoBackfillStarted }: ReturnType<typeof readTopicVideoStartup>,
): CreatedWorker[] {
	// renders a published podcast episode's film. it keeps the rebuild registered for a rebuild that started on this
	// queue before the rebuilds had their own
	const topicVideoWorkers = isTopicVideoQueuePolled
		? [
				createWorker({
					workflowsUrl: new URL("./workflows/renderTopicVideo.ts", import.meta.url),
					activities: topicVideoActivities,
					taskQueue: TOPIC_VIDEO_TASK_QUEUE,
					maxConcurrentActivityTaskExecutions: topicVideoConcurrency(),
				}),
				// rebuilds a film for a new image, one at a time, in the rebuilds' own slot
				createWorker({
					workflowsUrl: new URL("./workflows/renderTopicVideo.ts", import.meta.url),
					activities: topicVideoActivities,
					taskQueue: TOPIC_VIDEO_REBUILD_TASK_QUEUE,
					maxConcurrentActivityTaskExecutions: 1,
				}),
			]
		: []
	if (!isTopicVideoBackfillStarted) {
		return topicVideoWorkers
	}

	// gives each Topic's latest podcast episode a film. each render is the film's own workflow as the backfill's child,
	// so the Worker's bundle and activities hold the film render's too
	const topicVideoBackfillWorker = createWorker({
		workflowsUrl: new URL("./workflows/backfillTopicVideos.ts", import.meta.url),
		activities: { ...topicVideoActivities, ...topicVideoBackfillActivities },
		taskQueue: TOPIC_VIDEO_BACKFILL_TASK_QUEUE,
		maxConcurrentActivityTaskExecutions: topicVideoBackfillConcurrency(),
	})
	return [...topicVideoWorkers, topicVideoBackfillWorker]
}

/**
 * Starts or joins the film backfill without waiting for it. The workflow logs its own summary, and a failed start is
 * reported while the worker keeps polling.
 */
export function startTopicVideoBackfill(): void {
	startTopicVideoBackfillWorkflow(topicVideoBackfillConcurrency()).catch((error: unknown) =>
		reportError(error, "topic-video", { step: "backfill" }),
	)
}
