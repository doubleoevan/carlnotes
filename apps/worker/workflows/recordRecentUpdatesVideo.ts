// the intro and outro share one durable workflow for a reader's ordered recent updates video

import { RECENT_UPDATES_BOOKEND_TASK_QUEUE } from "@carlnotes/contracts/podcastEpisodeWork"
import type { RecentUpdatesVideoRecordingInput } from "@carlnotes/pipeline/podcast/recentUpdatesVideoRecording"
import { patched, proxyActivities } from "@temporalio/workflow"
import type * as activities from "./recordPodcastEpisodeActivities"

/** Records the two host bookends in order, stopping when a cutoff or speech failure selects clips alone. */
export async function recordRecentUpdatesVideoWorkflow(bookends: RecentUpdatesVideoRecordingInput[]): Promise<void> {
	// Preserve the original queue on replay, including the activity that settles an interrupted charge.
	const queue = patched("recent-updates-bookend-queue") ? { taskQueue: RECENT_UPDATES_BOOKEND_TASK_QUEUE } : {}
	const { recordRecentUpdatesVideoBookendActivity } = proxyActivities<typeof activities>({
		...queue,
		startToCloseTimeout: "6 minutes",
		heartbeatTimeout: "1 minute",
		retry: { maximumAttempts: 3 },
	})
	const { settleInterruptedBookend } = proxyActivities<typeof activities>({ ...queue, startToCloseTimeout: "1 minute" })

	// Record the intro before starting the outro.
	for (const bookend of bookends) {
		try {
			const result = await recordRecentUpdatesVideoBookendActivity(bookend)
			// settle interrupted work before returning
			if (result !== true) {
				await settleInterruptedBookend(bookend.id, result || undefined)
				return
			}
		} catch (error) {
			// A lost final attempt can leave a claim even when no provider outcome reached Temporal.
			await settleInterruptedBookend(bookend.id)
			throw error
		}
	}
}
