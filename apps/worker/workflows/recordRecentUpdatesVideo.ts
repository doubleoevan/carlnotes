// the intro and outro share one durable workflow for a reader's ordered recent updates video
import type { RecentUpdatesVideoRecordingInput } from "@carlnotes/pipeline/podcast/recentUpdatesVideoRecording"
import { proxyActivities } from "@temporalio/workflow"
import type * as activities from "./recordPodcastEpisodeActivities"

const { recordRecentUpdatesVideoBookendActivity } = proxyActivities<typeof activities>({
	startToCloseTimeout: "6 minutes",
	heartbeatTimeout: "1 minute",
	retry: { maximumAttempts: 3 },
})
// The database-only recovery retries until the known charge is settled.
const { settleInterruptedBookend } = proxyActivities<typeof activities>({ startToCloseTimeout: "1 minute" })

/** Records the two host bookends in order, stopping when a cutoff or speech failure selects clips alone. */
export async function recordRecentUpdatesVideoWorkflow(bookends: RecentUpdatesVideoRecordingInput[]): Promise<void> {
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
