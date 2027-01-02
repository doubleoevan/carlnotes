import type { StoredSourceResult } from "@carlnotes/contracts/scanSourceResults"
import type { ResourceDiscovery } from "@carlnotes/pipeline/ingest/ingester"
import { HEARTBEAT_TIMEOUT_MS, INGEST_TIMEOUT_MS } from "@carlnotes/pipeline/stageTimeouts"
import { isCancellation, log, proxyActivities, sleep } from "@temporalio/workflow"
import type * as scanActivities from "./runTopicScanActivities"
import type { IngestStageResult } from "./runTopicScanActivities"
import { toRetriedSourceResult } from "./scanSourceResults"

/** Wait without a worker slot, reusing the original queued stage deadline. */
export async function retryRateLimitedSources(
	scanId: string,
	topicId: string,
	ingest: IngestStageResult,
	ingestDeadlineMs: number,
): Promise<void> {
	// Read the first Source whose window opens. Keep the original Source order in the report.
	const retries = ingest.xRetries?.toSorted((firstRetry, secondRetry) => firstRetry.retryAt - secondRetry.retryAt) ?? []
	for (const retry of retries) {
		const waitMs = Math.min(retry.retryAt, ingestDeadlineMs) - Date.now()
		if (waitMs > 0) {
			await sleep(waitMs)
		}
		const remainingIngestMs = ingestDeadlineMs - Date.now()
		try {
			// A lost response must never start another paid read.
			if (remainingIngestMs <= 0) {
				throw Error("Ingest deadline reached")
			}
			const { retryXSourceForScan } = proxyActivities<typeof scanActivities>({
				startToCloseTimeout: Math.min(remainingIngestMs, INGEST_TIMEOUT_MS),
				scheduleToCloseTimeout: remainingIngestMs,
				heartbeatTimeout: HEARTBEAT_TIMEOUT_MS,
				retry: { maximumAttempts: 1 },
			})
			const retryIngestResult = await retryXSourceForScan(scanId, topicId, retry, ingest.budget, ingest.sourceResults)
			mergeXRead(ingest, retry.sourceId, retryIngestResult)
		} catch (error) {
			// Let the other Sources reach review after an activity failure.
			if (isCancellation(error)) {
				throw error
			}
			log.warn("X retry did not finish", { scanId, sourceId: retry.sourceId })
			mergeXRead(ingest, retry.sourceId)
		}
	}
}

/** Apply one retry to the original Source position. A removed Source stays skipped. */
export function mergeXRead(ingest: IngestStageResult, sourceId: string, retry?: IngestStageResult): void {
	const sourceResults = ingest.sourceResults
	const index = sourceResults?.findIndex((row) => row.sourceId === sourceId) ?? -1
	const originalSourceResult = sourceResults?.[index]
	if (!sourceResults || !originalSourceResult) {
		return
	}
	// Keep an existing skip when the Source was deleted during the wait.
	const retriedSourceResult = retry?.sourceResults?.[0]
	if (retry && !retriedSourceResult) {
		return
	}

	// A terminal failure replaces the temporary skip just like a successful read does.
	const reason = "X retry did not finish"
	sourceResults[index] = retriedSourceResult
		? toRetriedSourceResult(originalSourceResult, retriedSourceResult)
		: { ...originalSourceResult, status: "failed", reason }
	ingest.sourceOutcomes[index] = retry?.sourceOutcomes[0] ?? { sourceKind: "x", status: "failed", reason }
	ingest.budget = retry?.budget ?? ingest.budget
	// Drop the temporary skip when a retry succeeds.
	const sourceProblem = retry ? retry.problemSources[0] : { sourceId, status: "failed" as const, reason }
	ingest.problemSources = ingest.problemSources.flatMap((row) =>
		row.sourceId === sourceId ? (sourceProblem ? [sourceProblem] : []) : [row],
	)

	// Fail the Scan only when a Source failed and none delivered a result.
	const hasSuccess = sourceResults.some((row) => row.status === "ok" || row.status === "fallback")
	ingest.status = !hasSuccess && sourceResults.some((row) => row.status === "failed") ? "failed" : "succeeded"
	if (retry?.resources.length) {
		mergeDiscoveries(ingest, sourceResults, retry.resources)
	}
}

// Reproduce the oldest-first merge, leaving shared comment links last and outside Source counts.
function mergeDiscoveries(
	ingest: IngestStageResult,
	sourceResults: StoredSourceResult[],
	retriedDiscoveries: ResourceDiscovery[],
): void {
	const sourceOrder = new Map(sourceResults.map((row, index) => [row.sourceId, index]))
	const getSourceIndex = (row: ResourceDiscovery) => sourceOrder.get(row.sourceId) ?? sourceResults.length
	const discoveriesByUrl = new Map<string, ResourceDiscovery>()
	// Preserve the first occurrence and combine the discovery flags.
	for (const row of [...ingest.resources, ...retriedDiscoveries].sort(
		(firstDiscovery, secondDiscovery) => getSourceIndex(firstDiscovery) - getSourceIndex(secondDiscovery),
	)) {
		const previousDiscovery = discoveriesByUrl.get(row.url)
		if (!previousDiscovery) {
			discoveriesByUrl.set(row.url, row)
			continue
		}
		// A public Source can share a link with Personal sources.
		previousDiscovery.isFromCustomSource ||= row.isFromCustomSource
		previousDiscovery.isFromPersonalSources = Boolean(
			previousDiscovery.isFromPersonalSources && row.isFromPersonalSources,
		)
	}
	// Recount credit even if a retry displaced an earlier result with the same URL.
	ingest.resources = [...discoveriesByUrl.values()]
	ingest.foundCount = 0
	for (const sourceResult of sourceResults) {
		sourceResult.foundCount = 0
	}
	// Count only URLs now credited to an actual Source.
	for (const row of ingest.resources) {
		const creditedSourceResult = sourceResults[getSourceIndex(row)]
		if (creditedSourceResult) {
			creditedSourceResult.foundCount++
			ingest.foundCount++
		}
	}
}
