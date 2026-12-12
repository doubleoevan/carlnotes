// the scheduled copy of the viewers of each topic, profile, team, and Topic Post, of each podcast episode's listeners,
// and of each link Topic Post's Link Clicks from Redis into Postgres, the rebuild of Redis from Postgres on the first sync and after a Redis restart,
// and the daily count flush that follows each copy
import { type DbTransaction, db } from "@carlnotes/db"
import { runWithJobLease } from "@carlnotes/db/jobLease"
import { podcastEpisodes } from "@carlnotes/db/schema/podcast"
import { teams } from "@carlnotes/db/schema/teams"
import { topicPosts } from "@carlnotes/db/schema/topicPosts"
import { topics } from "@carlnotes/db/schema/topics"
import { users } from "@carlnotes/db/schema/users"
import { viewerCounters } from "@carlnotes/db/schema/viewerCounts"
import {
	hasRestoredViewerCounters,
	markViewerCountRefsChanged,
	readViewerCounter,
	readViewerEstimate,
	restoreViewerCounters,
	type SavedViewerCounter,
	takeChangedViewerCountRefs,
	VIEWER_COUNT_BATCH_SIZE,
	type ViewerCountKind,
	type ViewerCountRef,
} from "@carlnotes/db/viewerCounts"
import { runWithConcurrency } from "@carlnotes/server/concurrency"
import { reportError } from "@carlnotes/server/monitoring"
import { gt, inArray, sql } from "drizzle-orm"
import { saveDailyCounts } from "./saveDailyCounts"
import { loadViewerCountSeeds } from "./viewerCountSeeds"

// how many refs one save transaction writes
const SAVE_BATCH_SIZE = 100

// the job name that keeps two sweeps from copying the counts at once
const VIEWER_COUNT_SYNC_JOB = "viewer-count-sync"

// one ref's estimate and counter, read from Redis
type ViewerEstimateAndCounter = { viewerCountRef: ViewerCountRef; viewerEstimate: number; counter: Uint8Array }

/**
 * Copies every changed count into Postgres under the sync's lease, restoring the saved counters first after a Redis
 * restart, then adds the day buffer's views and plays to the daily counts under the same lease.
 */
export async function syncViewerCounts(): Promise<void> {
	await runWithJobLease({
		jobName: VIEWER_COUNT_SYNC_JOB,
		runTask: async () => {
			await copyViewerCounts()
			await saveDailyCounts()
		},
	})
}

/**
 * Rebuilds the counters from Postgres on the first sync and after a Redis restart, then copies each changed ref's
 * estimate and counter into Postgres. A ref whose copy fails is listed as changed again for the next sweep.
 */
export async function copyViewerCounts(): Promise<void> {
	// stop if Redis is unreachable
	const isRestored = await hasRestoredViewerCounters()
	if (isRestored === null) {
		return
	}

	// rebuild the counters before any copy, so a counter that restarted empty never replaces a saved one. the views
	// counted since the last sweep are lost with a Redis restart
	if (!isRestored && !(await rebuildViewerCounters())) {
		return
	}

	// Leave untaken refs in Redis and stop on a failed batch to avoid retrying it in a loop.
	while (true) {
		const changedViewerCountRefs = await takeChangedViewerCountRefs()
		if (!changedViewerCountRefs || changedViewerCountRefs.length === 0) {
			return
		}

		// save what was read, and list a ref as changed again if its read failed, or every ref if the save failed
		try {
			const viewerEstimatesAndCounters = await runWithConcurrency(
				changedViewerCountRefs,
				32,
				readViewerEstimateAndCounter,
			)
			const completeReads = viewerEstimatesAndCounters.filter(
				(viewerEstimateAndCounter) => viewerEstimateAndCounter !== null,
			)
			await saveViewerCounts(completeReads)
			const failedReadRefs = changedViewerCountRefs.filter((_, i) => viewerEstimatesAndCounters[i] === null)
			if (failedReadRefs.length > 0) {
				await markViewerCountRefsChanged(failedReadRefs)
				return
			}
		} catch (error) {
			// report the failed save and list every ref as changed again
			console.error("could not save the viewer counts", error)
			reportError(error, "database", { changedCount: String(changedViewerCountRefs.length) })
			await markViewerCountRefsChanged(changedViewerCountRefs)
			return
		}

		// a short batch is the last one
		if (changedViewerCountRefs.length < VIEWER_COUNT_BATCH_SIZE) {
			return
		}
	}
}

// rebuild the counters from the saved counters and the signed-in people Postgres records, and return whether the
// rebuild finished
async function rebuildViewerCounters(): Promise<boolean> {
	try {
		return await restoreViewerCounters({ savedCounters: loadSavedCounters(), viewerCountSeeds: loadViewerCountSeeds() })
	} catch (error) {
		// report the failed rebuild
		console.error("could not rebuild the viewer counters", error)
		reportError(error, "database")
		return false
	}
}

// every saved counter with the ref it counts
async function* loadSavedCounters(): AsyncGenerator<SavedViewerCounter> {
	let after: string | undefined
	do {
		// Include the row id last for the next page.
		const counterRows = await db
			.select({
				topicId: viewerCounters.topicId,
				podcastEpisodeId: viewerCounters.podcastEpisodeId,
				profileUserId: viewerCounters.profileUserId,
				teamId: viewerCounters.teamId,
				topicPostId: viewerCounters.topicPostId,
				topicPostLinkClickId: viewerCounters.topicPostLinkClickId,
				counter: viewerCounters.counter,
				id: viewerCounters.id,
			})
			.from(viewerCounters)
			.where(after ? gt(viewerCounters.id, after) : undefined)
			.orderBy(viewerCounters.id)
			.limit(SAVE_BATCH_SIZE)

		// each saved counter, then the id the next page starts after
		for (const row of counterRows) {
			yield { viewerCountRef: toSavedViewerCountRef(row), counter: row.counter }
		}
		after = counterRows.length === SAVE_BATCH_SIZE ? counterRows.at(-1)?.id : undefined
	} while (after)
}

// the reference columns of a saved counter's row
type SavedCounterRefColumns = {
	topicId: string | null
	podcastEpisodeId: string | null
	profileUserId: string | null
	teamId: string | null
	topicPostId: string | null
	topicPostLinkClickId: string | null
}

// the ref a saved counter's row names. the check constraint sets exactly one column, so the first one set is the ref
function toSavedViewerCountRef(counterRow: SavedCounterRefColumns): ViewerCountRef {
	const kind =
		(Object.keys(COUNTER_REF_COLUMN_KEYS) as ViewerCountKind[]).find(
			(viewerCountKind) => counterRow[COUNTER_REF_COLUMN_KEYS[viewerCountKind]],
		) ?? "team"
	return { kind, id: counterRow[COUNTER_REF_COLUMN_KEYS[kind]] ?? "" }
}

// one ref's estimate and counter, or null if Redis fails to read the estimate or the counter
async function readViewerEstimateAndCounter(viewerCountRef: ViewerCountRef): Promise<ViewerEstimateAndCounter | null> {
	const [viewerEstimate, counter] = await Promise.all([
		readViewerEstimate(viewerCountRef),
		readViewerCounter(viewerCountRef),
	])
	return viewerEstimate !== null && counter !== null ? { viewerCountRef, viewerEstimate, counter } : null
}

// raise each count column and save each counter a batch of refs at a time, in id order. a count and its counter are
// saved in the same transaction
async function saveViewerCounts(viewerEstimatesAndCounters: ViewerEstimateAndCounter[]): Promise<void> {
	const idOrderedReads = [...viewerEstimatesAndCounters].sort((first, second) =>
		first.viewerCountRef.id.localeCompare(second.viewerCountRef.id),
	)
	for (let start = 0; start < idOrderedReads.length; start += SAVE_BATCH_SIZE) {
		// one short transaction per batch
		const readBatch = idOrderedReads.slice(start, start + SAVE_BATCH_SIZE)
		await db.transaction(async (transaction) => {
			for (const [kind, reads] of Map.groupBy(readBatch, (read) => read.viewerCountRef.kind)) {
				await saveViewerCountBatch(transaction, kind, reads)
			}
		})
	}
}

// Save only counters whose parent survived until the update.
async function saveViewerCountBatch(
	transaction: DbTransaction,
	kind: ViewerCountKind,
	reads: ViewerEstimateAndCounter[],
): Promise<void> {
	// raise the counts of the refs that still exist
	const raised = await raiseViewerCounts(transaction, kind, reads)
	const survivingIds = new Set(raised.map((row) => row.id))

	// the counter of each ref the raise still found
	const key = COUNTER_REF_COLUMN_KEYS[kind]
	const counters = reads
		.filter((read) => survivingIds.has(read.viewerCountRef.id))
		.map((read) => ({ [key]: read.viewerCountRef.id, counter: read.counter }))
	if (!counters.length) {
		return
	}

	// one row per ref, which a later save overwrites
	await transaction
		.insert(viewerCounters)
		.values(counters)
		.onConflictDoUpdate({ target: viewerCounters[key], set: { counter: sql`excluded.counter`, updatedAt: new Date() } })
}

// the saved counter's column that names each kind of ref
const COUNTER_REF_COLUMN_KEYS = {
	topic: "topicId",
	podcastEpisode: "podcastEpisodeId",
	profile: "profileUserId",
	team: "teamId",
	topicPost: "topicPostId",
	topicPostLinkClick: "topicPostLinkClickId",
} as const satisfies Record<ViewerCountKind, string>

// raise the ref's own count column to the estimate, and return the row it raised, if the ref still exists
function raiseViewerCounts(
	transaction: DbTransaction,
	kind: ViewerCountKind,
	reads: ViewerEstimateAndCounter[],
): Promise<{ id: string }[]> {
	// Use the per-row estimate while preserving the monotonic count on each parent table.
	const ids = reads.map((read) => read.viewerCountRef.id)
	const cases = reads.map((read) => sql`when ${read.viewerCountRef.id} then ${read.viewerEstimate}::integer`)
	const viewerEstimate = sql`case "id" ${sql.join(cases, sql` `)} end`
	switch (kind) {
		// a topic's viewers
		case "topic":
			return transaction
				.update(topics)
				.set({ viewerCount: sql`greatest(${topics.viewerCount}, ${viewerEstimate})` })
				.where(inArray(topics.id, ids))
				.returning({ id: topics.id })
		// a podcast episode's listeners
		case "podcastEpisode":
			return transaction
				.update(podcastEpisodes)
				.set({ listenerCount: sql`greatest(${podcastEpisodes.listenerCount}, ${viewerEstimate})` })
				.where(inArray(podcastEpisodes.id, ids))
				.returning({ id: podcastEpisodes.id })
		// a profile's viewers, on its user's row
		case "profile":
			return transaction
				.update(users)
				.set({ profileViewerCount: sql`greatest(${users.profileViewerCount}, ${viewerEstimate})` })
				.where(inArray(users.id, ids))
				.returning({ id: users.id })
		// a team's viewers
		case "team":
			return transaction
				.update(teams)
				.set({ viewerCount: sql`greatest(${teams.viewerCount}, ${viewerEstimate})` })
				.where(inArray(teams.id, ids))
				.returning({ id: teams.id })
		// a Topic Post's viewers
		case "topicPost":
			return transaction
				.update(topicPosts)
				.set({ viewerCount: sql`greatest(${topicPosts.viewerCount}, ${viewerEstimate})` })
				.where(inArray(topicPosts.id, ids))
				.returning({ id: topicPosts.id })
		// a link Topic Post's Link Clicks
		case "topicPostLinkClick":
			return transaction
				.update(topicPosts)
				.set({ linkClickCount: sql`greatest(${topicPosts.linkClickCount}, ${viewerEstimate})` })
				.where(inArray(topicPosts.id, ids))
				.returning({ id: topicPosts.id })
	}
}
