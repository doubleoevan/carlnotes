// starts the url Source screen for Sources that are waiting on one

import { db, isSourcePending } from "@carlnotes/db"
import { sources } from "@carlnotes/db/schema/topics"
import { runWithConcurrency } from "@carlnotes/server/concurrency"
import { reportError } from "@carlnotes/server/monitoring"
import { and, asc, count, eq, inArray, isNull, lte, or, sql } from "drizzle-orm"
import { SCREEN_ATTEMPT_TIMEOUT_MS, SCREEN_ATTEMPTS } from "./stageTimeouts"
import { isTemporalTransportFailure, startSourceScreenWorkflow } from "./temporalClient"

// how long a Topic's first Scan can wait for its Sources to finish their screen, and how often it looks
const SCREEN_WAIT_MS = 30_000
const SCREEN_POLL_MS = 500

// how many pending Sources one sweep across every Topic starts
const SWEEP_SCREEN_START_LIMIT = 100

// how many screens start at once, and how long after a Source's last start a sweep leaves its running screen alone
const SCREEN_START_CONCURRENCY = 8
const SCREEN_RUN_MS = SCREEN_ATTEMPTS * SCREEN_ATTEMPT_TIMEOUT_MS

/**
 * Starts the url Source screen workflow for every Source of a Topic still waiting on one, or for the
 * `SWEEP_SCREEN_START_LIMIT` such Sources across all Topics whose screen started longest ago, never started ones first,
 * leaving out the ones whose screen may still be running.
 * Safe to repeat: a Source whose check is already running is rejected by its workflow id, so this starts a freshly saved
 * Source or picks up one whose start never happened.
 */
export async function screenPendingSources(topicId?: string): Promise<void> {
	// the pending Sources, of one Topic if a Topic is given
	const latestEndedScreenStartedAt = new Date(Date.now() - SCREEN_RUN_MS)
	const pendingSourcesQuery = db
		.select({ id: sources.id })
		.from(sources)
		.where(
			and(
				isSourcePending,
				topicId
					? eq(sources.topicId, topicId)
					: or(isNull(sources.screenStartedAt), lte(sources.screenStartedAt, latestEndedScreenStartedAt)),
			),
		)
		.$dynamic()

	// every pending Source of a Topic, or the sweep's least recently started, so no pending Source waits forever
	const pendingSources = topicId
		? await pendingSourcesQuery
		: await pendingSourcesQuery
				.orderBy(sql`${sources.screenStartedAt} asc nulls first`, asc(sources.id))
				.limit(SWEEP_SCREEN_START_LIMIT)

	// one Source that cannot be started never stops the others
	const attemptedSourceIds: string[] = []
	let isTemporalUnreachable = false
	await runWithConcurrency(pendingSources, SCREEN_START_CONCURRENCY, async (pendingSource) => {
		// a Temporal server that cannot be reached fails every later start the same way, so they are left pending
		if (isTemporalUnreachable) {
			return
		}
		try {
			await startSourceScreenWorkflow(pendingSource.id)
		} catch (error) {
			// a later sweep attempts this Source again
			console.error(`could not start the screen for source ${pendingSource.id}`, error)
			reportError(error, "source-screen", { sourceId: pendingSource.id })
			if (isTemporalTransportFailure(error)) {
				isTemporalUnreachable = true
				return
			}
		}
		// a start that reached Temporal counts as an attempt, whether it started the screen or not
		attemptedSourceIds.push(pendingSource.id)
	})

	// record the attempted starts, which puts their Sources behind the others in the next sweep
	if (attemptedSourceIds.length > 0) {
		await db.update(sources).set({ screenStartedAt: sql`now()` }).where(inArray(sources.id, attemptedSourceIds))
	}
}

/**
 * Starts this Topic's pending url Source screens and wait for them to settle, up to a bound.
 * A check that outlasts the bound leaves its unfinished Sources pending, and the next Scan picks them up.
 */
export async function screenTopicSources(topicId: string): Promise<void> {
	await screenPendingSources(topicId)

	// poll the rows instead of the workflows, whose status is what ingest reads
	const waitUntil = Date.now() + SCREEN_WAIT_MS
	while (Date.now() < waitUntil) {
		const [pendingRow] = await db
			.select({ count: count() })
			.from(sources)
			.where(and(eq(sources.topicId, topicId), isSourcePending))

		// every Source reached a verdict, so the Scan can read them
		if ((pendingRow?.count ?? 0) === 0) {
			return
		}
		await Bun.sleep(SCREEN_POLL_MS)
	}
}
