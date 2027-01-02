export { failScan, finishScan, stopScan } from "./closeTopicScanActivities"

// Keep the workflow activity names stable when registering the Scan stages.

import { WORKER_SHUTDOWN_FAILURE_TYPE } from "@carlnotes/contracts/scanFailure"
import type { StoredScanSourceResults, StoredSourceResult } from "@carlnotes/contracts/scanSourceResults"
import { db } from "@carlnotes/db"
import { findings, scanSearchResults, scans } from "@carlnotes/db/schema/scans"
import { clearStatusReads } from "@carlnotes/db/statusReadCaches"
import { loadOrProvisionUserLiteLLMKey } from "@carlnotes/models/litellm"
import { type Budget, newBudget, toCheckpointBudget, toResumedBudget } from "@carlnotes/models/scanBudget"
import { type IngestOutcome, ingestFromTopicSources, toScannedSource } from "@carlnotes/pipeline/ingest/index"
import { type ResourceDiscovery, toResourceDiscovery, type XSourceRetry } from "@carlnotes/pipeline/ingest/ingester"
import type { ReviewSummary } from "@carlnotes/pipeline/review/index"
import { reviewScan } from "@carlnotes/pipeline/review/index"
import type { ScannedSource } from "@carlnotes/pipeline/review/summarize"
import { REVIEW_MODEL_CALL_WAIT_DEADLINE_MS } from "@carlnotes/pipeline/stageTimeouts"
import { isExplainerTopicPostDue } from "@carlnotes/pipeline/topicPosts/explainerTopicPost"
import { reportError } from "@carlnotes/server/monitoring"
import { propagateAttributes, startActiveObservation } from "@langfuse/tracing"
import { ApplicationFailure, asyncLocalStorage } from "@temporalio/activity"
import { and, count, eq, isNull } from "drizzle-orm"
import { runWithHeartbeat } from "../activityHeartbeat"

import { toRetriedSourceResult, toScanSourceResults } from "./scanSourceResults"

export { toScanSourceResults }

// a persisted Scan row, and the aggregate that ingest hands to review
type Scan = typeof scans.$inferSelect

// what ingest leaves for the stages after it. a payload from a worker before the smaller result holds each
// Resource's title and snippet too, which the stages after ingest never read
export type IngestStageResult = {
	xRetries?: XSourceRetry[]
	resources: ResourceDiscovery[]
	foundCount: number
	status: Scan["status"]
	problemSources: Scan["problemSources"]
	// each Source's outcome as the scan report reads it, and each Source's result. a payload from a worker before
	// source results has none
	sourceOutcomes: ScannedSource[]
	sourceResults?: StoredSourceResult[]
	budget: Budget
	// whether the Topic's explainer Topic Post is missing or out of date. a payload from an earlier worker has no value
	isExplainerTopicPostDue?: boolean
}

// what review leaves for the write that completes the Scan
export type ReviewStageResult = { review: ReviewSummary; budget: Budget }

/**
 * Ingest every Source on the Topic and store what they turned up. Safe to run again: Resources dedupe on canonical url,
 * so a second ingest attempt reaches the same set of resources instead of ingesting again.
 */
export async function ingestForScan(
	scanId: string,
	topicId: string,
	deferXRetries = false,
): Promise<IngestStageResult> {
	// record when a worker first picks up the Scan, and clear the Topic's scan status copy. a retried ingest keeps the
	// first attempt's time
	await db
		.update(scans)
		.set({ pickedUpAt: new Date() })
		.where(and(eq(scans.id, scanId), isNull(scans.pickedUpAt)))
	await clearStatusReads("scan", topicId)

	// run no Source for a Scan that is already marked failed.
	// throw the Scan's own failure reason as a failure that Temporal does not retry
	const scan = await requireScan(scanId)
	if (scan.status === "failed") {
		throw ApplicationFailure.nonRetryable(scan.error ?? "the scan was already marked failed", "ScanAlreadyFailed")
	}

	// create the LiteLLM key of the Scan's owner if the owner has none, before any Source runs.
	// the Scan fails before spending on ingest if the proxy cannot create the key
	const litellmApiKey = await loadOrProvisionUserLiteLLMKey(scan.ownerId)

	// the Budget is made here instead of in the workflow
	const budget = toStageBudget(newBudget())
	return traceScanStage("scan-ingest", scanId, topicId, () =>
		withHeartbeat(budget, async () => {
			// Share the ingestion budget with every later stage.
			const outcome = await ingestFromTopicSources({
				deferXRetries,
				topicId,
				budget,
				litellmApiKey,
				scanId,
				stopSignal: stopSignal(),
			})
			await recordScanProgress(scanId, budget, {
				sources: outcome.summary.sourceResults,
				earlierKeptCount: 0,
				earlierFoundCount: 0,
			})
			return {
				...toIngestStageResult(outcome, budget),
				isExplainerTopicPostDue: await isExplainerTopicPostDueForScan(topicId),
			}
		}),
	)
}

// Keep titles, bodies and authentication out of workflow history.
function toIngestStageResult({ summary, sourceOutcomes, xRetries }: IngestOutcome, budget: Budget): IngestStageResult {
	return {
		resources: summary.resources.map(toResourceDiscovery),
		foundCount: summary.foundCount,
		status: summary.status,
		problemSources: summary.problemSources,
		sourceOutcomes: sourceOutcomes.map(toScannedSource),
		sourceResults: summary.sourceResults,
		budget,
		...(xRetries ? { xRetries } : {}),
	}
}

/** Read only the rate-limited X Source. Other Sources have already been charged. */
export async function retryXSourceForScan(
	scanId: string,
	topicId: string,
	xRetry: XSourceRetry,
	budget: Budget,
	priorResults?: StoredSourceResult[],
): Promise<IngestStageResult> {
	return traceScanStage("scan-x-retry", scanId, topicId, () =>
		withHeartbeat(budget, async () => {
			// Persist the cumulative cost even when cancellation interrupts the next paid page.
			let retryResult: StoredSourceResult | undefined
			try {
				const outcome = await ingestFromTopicSources({ scanId, topicId, xRetry, budget, stopSignal: stopSignal() })
				retryResult = outcome.summary.sourceResults[0]
				return toIngestStageResult(outcome, budget)
			} finally {
				// An older workflow may have queued this activity without the original results.
				if (priorResults) {
					const sources = priorResults.map((source) =>
						retryResult && source.sourceId === xRetry.sourceId ? toRetriedSourceResult(source, retryResult) : source,
					)
					await recordScanProgress(scanId, budget, { sources, earlierKeptCount: 0, earlierFoundCount: 0 })
				}
			}
		}),
	)
}

// return whether the Topic's explainer Topic Post is missing or out of date, or false if the read fails
async function isExplainerTopicPostDueForScan(topicId: string): Promise<boolean> {
	return isExplainerTopicPostDue(topicId).catch((error: unknown) => {
		reportError(error, "database", { topicId, operation: "read-explainer-topic-post" })
		return false
	})
}

/**
 * Review what ingest found, paying for the fetches and the model calls it needs.
 * A later attempt skips every Resource an earlier one already scored, and resumes with what it spent.
 * A review that a person's stop cancelled returns what it scored, and one that its worker's shutdown cancelled throws,
 * so Temporal starts it again on a worker that is staying up.
 */
export async function reviewForScan(
	scanId: string,
	topicId: string,
	ownerId: string,
	ingestResult: IngestStageResult,
	budget: Budget,
): Promise<ReviewStageResult> {
	// what the last attempt had spent when it died, or what ingestion handed over on the first attempt, with this
	// attempt's own wait deadline
	const stageBudget = toModelCallWaitDeadlineBudget(toStageBudget(budget))
	return traceScanStage("scan-review", scanId, topicId, () =>
		withHeartbeat(stageBudget, async () => {
			// the Scan row and the owner's LiteLLM proxy key
			const scan = await requireScan(scanId)
			const litellmApiKey = await loadOrProvisionUserLiteLLMKey(ownerId)

			// Replace temporary skips with the X results before review can stop.
			if (ingestResult.xRetries?.length && ingestResult.sourceResults) {
				await recordScanProgress(scanId, stageBudget, {
					sources: ingestResult.sourceResults,
					earlierKeptCount: 0,
					earlierFoundCount: 0,
				})
			}

			// Temporal now holds the ingest result. Keep only the Scan's reservation in Postgres.
			if (ingestResult.sourceOutcomes?.some((outcome) => outcome.sourceKind === "search")) {
				await db
					.update(scanSearchResults)
					.set({ result: null })
					.where(eq(scanSearchResults.scanId, scanId))
					.catch((error: unknown) => reportError(error, "database", { scanId, operation: "clear-search-result" }))
			}

			const review = await reviewScan(
				scan,
				topicId,
				ingestResult.resources,
				ingestResult.sourceOutcomes,
				stageBudget,
				litellmApiKey,
				stopSignal(),
			)
			await recordScanProgress(scanId, stageBudget)
			throwIfWorkerShutDown(stageBudget)
			return { review, budget: stageBudget }
		}),
	)
}

// fail the review attempt if the worker's shutdown is what cancelled it. a shutdown aborts the same signal that a
// person's stop does, so the review has returned with part of its pages scored and no recap, and returning that would
// save the Scan as succeeded. the failure is one that Temporal retries
function throwIfWorkerShutDown(stageBudget: Budget): void {
	const activityContext = asyncLocalStorage.getStore()
	if (!activityContext?.cancellationDetails?.workerShutdown) {
		return
	}

	// checkpoint what this attempt spent, so the next attempt resumes from it
	activityContext.heartbeat(toCheckpointBudget(stageBudget))
	throw ApplicationFailure.retryable("the worker shut down during the review", WORKER_SHUTDOWN_FAILURE_TYPE)
}

/**
 * Record what a stage spent and what the Scan has kept, as that stage ends. A Scan that runs to the end overwrites
 * this with its final totals, but a Scan the user stops never gets that far: the workflow drops its cancelled stage's
 * return value, and saves the row before the stage has finished. Saving from inside the stage is what
 * gets the real spend and the real kept count onto a stopped Scan. Ingest also saves each Source's results in
 * ingestSourceResults.
 */
async function recordScanProgress(
	scanId: string,
	budget: Budget,
	ingestSourceResults?: StoredScanSourceResults,
): Promise<void> {
	// the Findings are the count, the same source a Scan that runs to the end counts from
	const [keptRow] = await db.select({ count: count() }).from(findings).where(eq(findings.scanId, scanId))
	const [progressScan] = await db
		.update(scans)
		.set({
			keptCount: keptRow?.count ?? 0,
			stageCosts: budget.stageCosts,
			cost: budget.spentDollars.toString(),
			reused: budget.fetchCounts.reusedCount,
			revalidated: budget.fetchCounts.revalidatedCount,
			fetched: budget.fetchCounts.fetchedCount,
			ingestSourceResults,
		})
		.where(eq(scans.id, scanId))
		.returning({ topicId: scans.topicId })

	// the Topic's scan status copy goes, so a poll reads the new kept count
	if (progressScan?.topicId) {
		await clearStatusReads("scan", progressScan.topicId)
	}
}

/**
 * Reports a Scan whose email workflow could not be started. The Scan is already complete, so nothing else changes.
 * @public Temporal runs it by name through the proxyActivities in runTopicScan.ts.
 */
export async function reportScanEmailNotStarted(scanId: string, reason: string): Promise<void> {
	console.error(`the email workflow for scan ${scanId} could not be started: ${reason}`)
	reportError(new Error("a scan email workflow could not be started"), "email", { scanId, reason })
}

/**
 * Reports a Scan whose push workflow could not be started. The Scan and its email are unaffected.
 * @public Temporal runs it by name through the proxyActivities in runTopicScan.ts.
 */
export async function reportScanPushNotStarted(scanId: string, reason: string): Promise<void> {
	console.error(`the push workflow for scan ${scanId} could not be started: ${reason}`)
	reportError(new Error("a scan push workflow could not be started"), "push", { scanId, reason })
}

/**
 * Reports a Scan whose topic memory workflow could not be started. The Scan is already complete, so nothing else
 * changes.
 * @public Temporal runs it by name through the proxyActivities in runTopicScan.ts.
 */
export async function reportTopicMemoriesNotStarted(scanId: string, reason: string): Promise<void> {
	console.error(`the topic memory workflow for scan ${scanId} could not be started: ${reason}`)
	reportError(new Error("a topic memory workflow could not be started"), "worker", { scanId, reason })
}

/**
 * Reports a Scan whose podcast episode workflow could not be started.
 * The Scan is already complete, so nothing else changes.
 * @public Temporal runs it by name through the proxyActivities in runTopicScan.ts.
 */
export async function reportPodcastEpisodeRecordingNotStarted(scanId: string, reason: string): Promise<void> {
	console.error(`the episode workflow for scan ${scanId} could not be started: ${reason}`)
	reportError(new Error("an episode workflow could not be started"), "podcast-episode", { scanId, reason })
}

// report that this worker is alive for as long as the stage runs, and checkpoint the Budget's settled spend as what it
// reports
function withHeartbeat<Result>(budget: Budget, runStage: () => Promise<Result>): Promise<Result> {
	return runWithHeartbeat(runStage, { toHeartbeatDetails: () => toCheckpointBudget(budget) })
}

// the signal that aborts when the user stops the Scan
function stopSignal(): AbortSignal | undefined {
	return asyncLocalStorage.getStore()?.cancellationSignal
}

/**
 * Returns the review attempt's Budget with the moment after which its model calls stop waiting to try again.
 */
export function toModelCallWaitDeadlineBudget(stageBudget: Budget): Budget {
	return { ...stageBudget, modelCallWaitDeadlineAt: Date.now() + REVIEW_MODEL_CALL_WAIT_DEADLINE_MS }
}

// the Budget this attempt runs against
function toStageBudget(passedBudget: Budget): Budget {
	return toResumedBudget(asyncLocalStorage.getStore()?.info.heartbeatDetails, passedBudget)
}

// one llm trace per stage
function traceScanStage<Result>(
	stage: string,
	scanId: string,
	topicId: string,
	runStage: () => Promise<Result>,
): Promise<Result> {
	return propagateAttributes({ traceName: stage, metadata: { topicId, scanId } }, () =>
		startActiveObservation(stage, runStage),
	)
}

// the Scan row this workflow is running, read fresh instead of being passed across a stage
async function requireScan(scanId: string): Promise<Scan> {
	const [scan] = await db.select().from(scans).where(eq(scans.id, scanId))
	if (!scan) {
		throw new Error(`scan ${scanId} no longer exists`)
	}
	return scan
}
