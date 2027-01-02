// draws an image for every published podcast episode that has none, on the platform's key. run under doppler:
// bun run podcast-episode-images:backfill
import {
	drawPodcastEpisodeImage,
	loadPodcastEpisodeIdsWithoutImage,
} from "@carlnotes/pipeline/podcast/podcastEpisodeImage"
import { runWithConcurrency } from "@carlnotes/server/concurrency"

// how many podcast episodes draw at once
const DRAW_CONCURRENCY = 4

// Freeze the cutoff before the first page, then count failures without holding the backlog.
const startedAt = new Date()
let attemptedEpisodeCount = 0
let failedEpisodeCount = 0
let episodeCursor: Awaited<ReturnType<typeof loadPodcastEpisodeIdsWithoutImage>>["after"]
do {
	const episodePage = await loadPodcastEpisodeIdsWithoutImage({ startedAt, after: episodeCursor })
	// Retain the existing four platform-billed draws and report each failure once.
	await runWithConcurrency(episodePage.ids, DRAW_CONCURRENCY, async (podcastEpisodeId) => {
		await drawPodcastEpisodeImage({ podcastEpisodeId, isPlatformBilled: true }).catch((error: unknown) => {
			console.error(`podcast episode ${podcastEpisodeId}: ${error instanceof Error ? error.message : String(error)}`)
			failedEpisodeCount++
		})
	})
	// Never retry a failed episode in the same run.
	attemptedEpisodeCount += episodePage.ids.length
	episodeCursor = episodePage.after
} while (episodeCursor)

// the summary, and a failing exit if any podcast episode failed
console.log(`podcast episode image backfill: ${attemptedEpisodeCount} podcast episodes, ${failedEpisodeCount} failed`)
process.exit(failedEpisodeCount > 0 ? 1 : 0)
