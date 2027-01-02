// one-time backfill: save the vectors of every topic and of every published podcast episode, through the same writes
// that a scan's end and a publish use. a re-run saves the same vectors again.
// run under doppler after the migration: doppler run -- bun scripts/backfill-vectors.ts

import { toChunks } from "@carlnotes/contracts/arrays"
import { type DbTransaction, db } from "@carlnotes/db"
import { podcastEpisodes } from "@carlnotes/db/schema/podcast"
import { topics } from "@carlnotes/db/schema/topics"
import {
	savePodcastEpisodeVector,
	savePodcastEpisodeVectorBatch,
	saveTopicVectorBatch,
	saveTopicVectors,
} from "@carlnotes/pipeline/meanVectors"
import { and, eq, gt } from "drizzle-orm"

const VECTOR_PAGE_SIZE = 500
const VECTOR_BATCH_SIZE = 100

// the rows to save a vector for, a name for the log, and the write
type SaveVectorsOptions = {
	loadPage: (afterId?: string) => Promise<{ id: string }[]>
	rowName: string
	saveBatch: (ids: string[], handle: DbTransaction) => Promise<string[]>
	saveVector: (id: string) => Promise<boolean>
}

// save each topic's vector, then each published podcast episode's, and return how many rows failed
async function backfill(): Promise<number> {
	// Finish Topics before reading published episode IDs.
	const topicFailureCount = await saveVectors({
		loadPage: (afterId) =>
			db
				.select({ id: topics.id })
				.from(topics)
				.where(afterId === undefined ? undefined : gt(topics.id, afterId))
				.orderBy(topics.id)
				.limit(VECTOR_PAGE_SIZE),
		rowName: "topics",
		saveBatch: saveTopicVectorBatch,
		saveVector: saveTopicVectors,
	})
	const podcastEpisodeFailureCount = await saveVectors({
		loadPage: (afterId) =>
			db
				.select({ id: podcastEpisodes.id })
				.from(podcastEpisodes)
				.where(
					and(
						eq(podcastEpisodes.status, "published"),
						afterId === undefined ? undefined : gt(podcastEpisodes.id, afterId),
					),
				)
				.orderBy(podcastEpisodes.id)
				.limit(VECTOR_PAGE_SIZE),
		rowName: "published podcast episodes",
		saveBatch: savePodcastEpisodeVectorBatch,
		saveVector: savePodcastEpisodeVector,
	})
	return topicFailureCount + podcastEpisodeFailureCount
}

// save each row's vector and log how many rows have one. a failed row is logged and skipped, and returns how many
// rows failed
async function saveVectors({ loadPage, rowName, saveVector, saveBatch }: SaveVectorsOptions): Promise<number> {
	let vectorCount = 0
	let failureCount = 0
	let rowCount = 0
	let lastRowId: string | undefined
	// Keep page errors fatal and continue past individual save failures.
	while (true) {
		const vectorPage = await loadPage(lastRowId)
		const lastVectorRow = vectorPage.at(-1)
		if (!lastVectorRow) {
			break
		}
		// Roll a failed batch back before trying its rows separately.
		lastRowId = lastVectorRow.id
		rowCount += vectorPage.length
		for (const batch of toChunks(vectorPage, VECTOR_BATCH_SIZE)) {
			const rowIds = batch.map(({ id }) => id)
			try {
				const savedVectors = await db.transaction((transaction) => saveBatch(rowIds, transaction))
				vectorCount += savedVectors.length
			} catch {
				// Count only individual failures after the retry.
				const retryCounts = await retryVectors(rowIds, saveVector)
				vectorCount += retryCounts.vectorCount
				failureCount += retryCounts.failureCount
			}
		}
	}
	// log the counts
	console.log(`saved vectors for ${vectorCount} of ${rowCount} ${rowName}, ${failureCount} failed`)
	return failureCount
}

// Keep the original per-row error and exit behavior when a batch cannot be written.
async function retryVectors(ids: string[], saveVector: SaveVectorsOptions["saveVector"]) {
	let vectorCount = 0
	let failureCount = 0
	for (const id of ids) {
		try {
			vectorCount += (await saveVector(id)) ? 1 : 0
		} catch (error) {
			// Log the failing ID and continue through the page.
			failureCount++
			console.error(`backfill failed for ${id}`, error)
		}
	}
	return { vectorCount, failureCount }
}

// exit nonzero if any row failed, so a partial backfill never reads as a finished one
const backfillFailureCount = await backfill()
process.exit(backfillFailureCount > 0 ? 1 : 0)
