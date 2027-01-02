// the ingest stage: run a topic's Sources through their ingesters, dedupe what they find, credit each Resource to one
// Source, and store it

import { SOURCE_RESULT_REASON_CHARS, type StoredSourceResult } from "@carlnotes/contracts/scanSourceResults"
import { isCustomSourceKind, toSourceResultLabel } from "@carlnotes/contracts/sources"
import { db } from "@carlnotes/db"
import type { scans } from "@carlnotes/db/schema/scans"
import { sources } from "@carlnotes/db/schema/topics"
import { type Budget, charge, chargeLimitExempt } from "@carlnotes/models/scanBudget"
import { traceStage } from "@carlnotes/models/telemetry"
import { runWithConcurrency } from "@carlnotes/server/concurrency"
import { and, asc, eq } from "drizzle-orm"
import { ingestSharedCommentLinks } from "../personalSources/linkQueue"
import type { ScannedSource } from "../review/summarize"
import { aiAgentIngester } from "./aiAgent"
import { blueskyIngester } from "./bluesky"
import { emailIngester } from "./email"
import type {
	DiscoveredResource,
	IngestContext,
	IngestedResource,
	IngestResult,
	Source,
	SourceIngester,
	XSourceRetry,
} from "./ingester"
import { PaidSourceError } from "./ingester"
import { toCanonicalUrl, toFallbackTitle, toLimitedSnippet, toStorableText } from "./normalize"
import { packageRegistriesIngester } from "./packageRegistries"
import { podcastIngester } from "./podcast"
import { redditIngester } from "./reddit"
import { reportIngestFailure } from "./reportIngestFailure"
import { rssIngester } from "./rss"
import { searchOncePerScan } from "./scanSearchResult"
import { searchIngester } from "./search"
import { insertResources, storeFetchedBodies, updateReleasePages } from "./storeResources"
import { urlIngester } from "./url"
import { toSourceHandle, xIngester } from "./x"
import { XReadDeferred } from "./xRequest"
import { youtubeIngester } from "./youtube"

// Leave room for other Scans when one Topic has many Sources.
const SOURCE_INGEST_CONCURRENCY = 5

// the ingester registry maps each source kind to its ingester
const sourceIngesters: Partial<Record<Source["kind"], SourceIngester>> = {
	url: urlIngester,
	rss: rssIngester,
	reddit: redditIngester,
	youtube: youtubeIngester,
	podcast: podcastIngester,
	search: searchIngester,
	bluesky: blueskyIngester,
	x: xIngester,
	package_registries: packageRegistriesIngester,
	ai_agent: aiAgentIngester,
	email: emailIngester,
}

// the stored Scan row, and one entry of what it records per Source that hit a problem
type Scan = typeof scans.$inferSelect
type ProblemSource = Scan["problemSources"][number]

// the fields every Source outcome has: the Source, its label, and how long its ingester ran
type SourceOutcomeFields = { sourceId: string; sourceKind: string; label: string; durationMs: number }

// the outcome of running one Source
export type SourceOutcome =
	| ({ status: "ok" } & SourceOutcomeFields & IngestResult)
	| ({ status: "fallback" } & SourceOutcomeFields & IngestResult)
	| ({ status: "failed"; reason: string; costDollars?: number } & SourceOutcomeFields)
	| ({ status: "skipped"; xRetry?: XSourceRetry } & SourceOutcomeFields)

// a Resource that survived the merge, whether a custom Source found it, and the Source credited with it
type CreditedResource = IngestedResource & Pick<DiscoveredResource, "isFromCustomSource" | "sourceId">

// what the Sources turned up, aggregated across all of them. cost is what they charged, which adds to the Scan's Budget.
// sourceResults has one result per Source, in the order the Sources were read, oldest first
export type ScanSummary = {
	resources: CreditedResource[]
	foundCount: number
	costDollars: number
	status: Scan["status"]
	problemSources: ProblemSource[]
	sourceResults: StoredSourceResult[]
}

// what ingest returns to the Scan. the summary, plus each Source's own outcome for the Scan report
export type IngestOutcome = { xRetries?: XSourceRetry[]; sourceOutcomes: SourceOutcome[]; summary: ScanSummary }

// the topic whose Sources run, the Scan's Budget, and the Scan owner's LiteLLM key that bills an ingester's model calls
type IngestFromTopicSourcesOptions = IngestContext & {
	topicId: string
	budget: Budget
}

/**
 * Ingests every Source on the topic and stores the deduped Resources, charging what the Sources cost to the Budget.
 */
export async function ingestFromTopicSources({
	topicId,
	budget,
	litellmApiKey,
	scanId,
	stopSignal,
	deferXRetries,
	xRetry,
}: IngestFromTopicSourcesOptions): Promise<IngestOutcome> {
	// read the topic's Sources oldest first, so the merge credits a Resource that two Sources found to the older one
	const topicSources = await db
		.select()
		.from(sources)
		.where(
			and(
				eq(sources.topicId, topicId),
				xRetry ? and(eq(sources.id, xRetry.sourceId), eq(sources.kind, "x")) : undefined,
			),
		)
		.orderBy(asc(sources.createdAt), asc(sources.id))

	// Historical duplicate search Sources share the Scan's search allowance.
	const searchSourceId = topicSources.find((source) => source.kind === "search" && source.status === "ready")?.id

	// Track every Source, including skipped duplicate search Sources.
	const ingestOutcome = await traceStage(
		"ingest",
		budget,
		async () => {
			const ranSourceOutcomes = await runWithConcurrency(topicSources, SOURCE_INGEST_CONCURRENCY, (source) =>
				ingestFromSource(source, { litellmApiKey, scanId, stopSignal, deferXRetries, xRetry }, searchSourceId),
			)
			const sourceOutcomes = xRetry ? ranSourceOutcomes : await relabelSourceOutcomes(topicId, ranSourceOutcomes)
			const summary = toScanSummary(sourceOutcomes)
			// only a paid source like the web search reports a cost
			const searchOutcome = sourceOutcomes.find(
				(outcome) => outcome.sourceKind === "search" && outcome.status !== "skipped",
			)
			const searchSpend = searchOutcome ? toSourceCost(searchOutcome) : 0

			// the X reads count toward the Scan's cost but not its spend limit, which their own read limit bounds
			const xSpend = sourceOutcomes
				.filter((outcome) => outcome.sourceKind === "x")
				.reduce((spend, outcome) => spend + toSourceCost(outcome), 0)
			charge(budget, "ingestion", summary.costDollars - xSpend - Math.min(budget.stageCosts.ingestion, searchSpend))
			chargeLimitExempt(budget, "ingestion", xSpend)
			// Keep the original order for unready and deferred Sources.
			const xRetries = sourceOutcomes.flatMap((outcome) =>
				outcome.status === "skipped" && outcome.xRetry ? [outcome.xRetry] : [],
			)
			return { sourceOutcomes, summary, ...(xRetries.length ? { xRetries } : {}) }
		},
		(result) => ({ sourceCount: topicSources.length, foundCount: result.summary.foundCount }),
	)

	// the links in the topic's shared comments that no Scan reviewed yet join what the Sources found
	if (!xRetry) {
		const foundUrls = new Set(ingestOutcome.summary.resources.map((resource) => resource.url))
		ingestOutcome.summary.resources.push(...(await ingestSharedCommentLinks(topicId, foundUrls)))
	}

	// insert the deduped Resources, then store the bodies the ingesters fetched
	if (ingestOutcome.summary.resources.length > 0) {
		const resourceRows = await insertResources(
			ingestOutcome.summary.resources.map(
				({ fetchedBody, isFromCustomSource, sourceId, isFromPersonalSources, packageRelease, ...resource }) => resource,
			),
		)
		await updateReleasePages(ingestOutcome.summary.resources)
		await storeFetchedBodies(
			ingestOutcome.summary.resources,
			new Map(resourceRows.map((resourceRow) => [resourceRow.url, resourceRow.id])),
		)
	}
	return ingestOutcome
}

// label each outcome from its Source's row as it stands after the ingesters ran. an ingester may save a name, such as
// a YouTube channel's, and a Source deleted during the ingest keeps the label from the row read at the start
async function relabelSourceOutcomes(topicId: string, sourceOutcomes: SourceOutcome[]): Promise<SourceOutcome[]> {
	const topicSourceRows = await db
		.select({ id: sources.id, kind: sources.kind, config: sources.config })
		.from(sources)
		.where(eq(sources.topicId, topicId))
	const labelBySourceId = new Map(
		topicSourceRows.map((topicSourceRow) => [
			topicSourceRow.id,
			toSourceResultLabel(topicSourceRow.kind, topicSourceRow.config),
		]),
	)
	return sourceOutcomes.map((sourceOutcome) => ({
		...sourceOutcome,
		label: labelBySourceId.get(sourceOutcome.sourceId) ?? sourceOutcome.label,
	}))
}

/**
 * Pure aggregation over Source outcomes. Dedupes Resources by canonical url, credits each to the first Source that
 * returned it, sums cost, decides the status, and returns each Source's result.
 */
export function toScanSummary(outcomes: SourceOutcome[]): ScanSummary {
	// dedupe the found Resources across Sources by canonical url
	const resourceByUrl = new Map<string, CreditedResource>()
	const problemSources: ProblemSource[] = []
	let costDollars = 0
	for (const outcome of outcomes) {
		// a Source that fell back, failed, or was skipped is traced on the Scan
		const problemSource = toProblemSource(outcome)
		if (problemSource) {
			problemSources.push(problemSource)
		}

		// A failed paid Source can still have incurred model costs.
		costDollars += toSourceCost(outcome)
		if (outcome.status !== "ok" && outcome.status !== "fallback") {
			continue
		}

		// a custom Source is a Source that a person added
		const isCustomSource = isCustomSourceKind(outcome.sourceKind)

		// merge its Resources, keeping the first one seen per canonical url and crediting it to this Source, and mark a
		// Resource that any custom Source found
		for (const resource of outcome.resources) {
			const canonicalUrl = toCanonicalUrl(resource.url)
			const seenResource = resourceByUrl.get(canonicalUrl)
			if (seenResource) {
				seenResource.isFromCustomSource ||= isCustomSource
				seenResource.isFromPersonalSources = Boolean(
					seenResource.isFromPersonalSources && resource.isFromPersonalSources,
				)
				continue
			}

			// a Resource with no title would render as a bare host, so derive a title from its snippet or url
			// store no null characters, and no more of the snippet than its limit
			const storableSnippet = toStorableText(resource.snippet)
			const title = toStorableText(resource.title)?.trim() || toFallbackTitle(canonicalUrl, storableSnippet)
			resourceByUrl.set(canonicalUrl, {
				...resource,
				url: canonicalUrl,
				title,
				snippet: toLimitedSnippet(storableSnippet),
				isFromCustomSource: isCustomSource,
				sourceId: outcome.sourceId,
			})
		}
	}

	// a Scan fails only when a Source errored and none ran clean
	const hasFailureWithoutSuccess =
		outcomes.some((outcome) => outcome.status === "failed") &&
		!outcomes.some((outcome) => outcome.status === "ok" || outcome.status === "fallback")

	// collect the deduped Resources, the status that the Scan row includes, and each Source's result
	const ingestedResources = [...resourceByUrl.values()]
	const status: Scan["status"] = hasFailureWithoutSuccess ? "failed" : "succeeded"
	return {
		resources: ingestedResources,
		foundCount: ingestedResources.length,
		costDollars,
		status,
		problemSources,
		sourceResults: toSourceResults(outcomes, ingestedResources),
	}
}

// each Source's result in the order the Sources were read, oldest first. its found count is the number of Resources credited to it
function toSourceResults(outcomes: SourceOutcome[], creditedResources: CreditedResource[]): StoredSourceResult[] {
	// count the Resources credited to each Source
	const foundCountBySourceId = new Map<string, number>()
	for (const creditedResource of creditedResources) {
		foundCountBySourceId.set(creditedResource.sourceId, (foundCountBySourceId.get(creditedResource.sourceId) ?? 0) + 1)
	}
	return outcomes.map((outcome) => toStoredSourceResult(outcome, foundCountBySourceId.get(outcome.sourceId) ?? 0))
}

// Even a failed Source can have completed a paid request.
function toSourceCost(outcome: SourceOutcome): number {
	return "costDollars" in outcome ? (outcome.costDollars ?? 0) : 0
}

// each Source reports its known spend even if it failed after a paid request
function toStoredSourceResult(sourceOutcome: SourceOutcome, foundCount: number): StoredSourceResult {
	const costDollars = toSourceCost(sourceOutcome)
	const sourceResultFields = {
		sourceId: sourceOutcome.sourceId,
		sourceKind: sourceOutcome.sourceKind,
		label: sourceOutcome.label,
		foundCount,
		keptCount: 0,
		costDollars,
		durationMs: sourceOutcome.durationMs,
	}

	// the status and its detail are the problem the Source hit, or ok if it hit none
	const problemSource = toProblemSource(sourceOutcome)
	return problemSource ? { ...sourceResultFields, ...problemSource } : { ...sourceResultFields, status: "ok" }
}

// the problem a Source hit, or null if it delivered normally
function toProblemSource(sourceOutcome: SourceOutcome): ProblemSource | null {
	// a failed Source is traced with the reason it gave
	if (sourceOutcome.status === "failed") {
		return { sourceId: sourceOutcome.sourceId, status: "failed", reason: sourceOutcome.reason }
	}

	// a skipped source is recorded on the scan row
	if (sourceOutcome.status === "skipped") {
		return { sourceId: sourceOutcome.sourceId, status: "skipped" }
	}

	// a source that ran its primary path hit no problem
	if (!sourceOutcome.fallbackMode) {
		return null
	}
	return { sourceId: sourceOutcome.sourceId, status: "fallback", fallbackMode: sourceOutcome.fallbackMode }
}

/**
 * Returns the four fields of a Source's outcome that the scan report reads, with none of its Resources or page bodies.
 */
export function toScannedSource(sourceOutcome: SourceOutcome): ScannedSource {
	// a failed Source includes its reason
	const { sourceKind, status } = sourceOutcome
	if (status === "failed") {
		return { sourceKind, status, reason: sourceOutcome.reason }
	}

	// a Source fell back only if it reported a fallback mode, and one that found nothing without a mode ran normally
	if (status !== "skipped" && sourceOutcome.fallbackMode) {
		return { sourceKind, status: "fallback", fallbackMode: sourceOutcome.fallbackMode }
	}
	return { sourceKind, status: status === "skipped" ? "skipped" : "ok" }
}

// Skip duplicate searches and any X handle that changed during the wait.
function canIngestSource(source: Source, context: IngestContext, searchSourceId?: string): boolean {
	if (context.xRetry && toSourceHandle(source.config) !== context.xRetry.handle) {
		return false
	}
	return source.status === "ready" && (source.kind !== "search" || source.id === searchSourceId)
}

// run a Source through its registered ingester, turning any failure into an isolated outcome
async function ingestFromSource(
	source: Source,
	ingestContext: IngestContext,
	searchSourceId?: string,
): Promise<SourceOutcome> {
	// the fields every outcome of this Source has, labeled from the row read at the start
	const sourceOutcomeFields = {
		sourceId: source.id,
		sourceKind: source.kind,
		label: toSourceResultLabel(source.kind, source.config),
	}

	// Skip unsupported or unavailable Sources without failing the Scan.
	const ingester = sourceIngesters[source.kind]
	if (!ingester || !canIngestSource(source, ingestContext, searchSourceId)) {
		return { status: "skipped", ...sourceOutcomeFields, durationMs: 0 }
	}

	// run and time the ingester. an error stops only this Source, so the Scan keeps whatever the other sources found
	const startedAt = performance.now()
	try {
		const ingestResult =
			source.kind === "search" && ingestContext.scanId
				? await searchOncePerScan(ingestContext.scanId, () => ingester(source, ingestContext))
				: await ingester(source, ingestContext)
		const durationMs = Math.round(performance.now() - startedAt)
		// a Source that found nothing is reported as a fallback
		const status = ingestResult.resources.length === 0 ? "fallback" : "ok"
		return { status, ...sourceOutcomeFields, durationMs, ...ingestResult }
	} catch (error) {
		// time the failed run, log every failure, and only report the failures our code could be at fault for
		const durationMs = Math.round(performance.now() - startedAt)
		if (error instanceof XReadDeferred) {
			const xRetry = { sourceId: source.id, retryAt: error.retryAt, ...error.search }
			return { status: "skipped", ...sourceOutcomeFields, durationMs, xRetry }
		}
		// Report only terminal failures.
		reportIngestFailure({
			failureMessage: `source ${source.id} (${source.kind}) failed`,
			error,
			failureDetails: {
				sourceId: source.id,
				sourceKind: source.kind,
			},
		})

		// return the failure with its message, cut to the length a source result keeps
		const reason = (error instanceof Error ? error.message : String(error)).slice(0, SOURCE_RESULT_REASON_CHARS)
		return {
			status: "failed",
			...sourceOutcomeFields,
			durationMs,
			reason,
			...(error instanceof PaidSourceError ? { costDollars: error.costDollars } : {}),
		}
	}
}
