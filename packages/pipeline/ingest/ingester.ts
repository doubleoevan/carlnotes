// schema tables the ingester types are inferred from
import type { resources } from "@carlnotes/db/schema/scans"
import type { sources } from "@carlnotes/db/schema/topics"
import type { FindingPackage } from "../majorReleases/chooseMajorReleases"

// a Source row is an ingester's input, and Resource inserts are its output
export type Source = typeof sources.$inferSelect
export type NewResource = typeof resources.$inferInsert

// a page body an ingester fetched, with the validators a later conditional GET is built from
export type FetchedBody = { markdown: string; etag: string | null; lastModified: string | null }

// the package, the major version and the relevance score of a page of Open Source Releases
// a page of the last Scan stays as it is, because its package can't be read now
export type PackageRelease = FindingPackage & { relevanceScore: number; isFromLastScan?: boolean }

// a Resource an ingester finds, optionally including a body it fetched
export type IngestedResource = NewResource & {
	fetchedBody?: FetchedBody
	isFromPersonalSources?: boolean
	packageRelease?: PackageRelease
}

// a Resource that a Scan found, whether a custom Source found it, and the one Source credited with it
export type DiscoveredResource = NewResource & {
	isFromCustomSource: boolean
	sourceId: string
	isFromPersonalSources?: boolean
	packageRelease?: PackageRelease
}

// what the stages after ingest read of a Resource that a Scan found
// a flag that is false is left out
export type ResourceDiscovery = Pick<
	DiscoveredResource,
	"url" | "sourceId" | "isFromPersonalSources" | "packageRelease"
> & {
	isFromCustomSource?: boolean
}

/**
 * Returns what the stages after ingest read of a Resource that a Scan found, so a Scan's workflow history holds no
 * title, snippet, or body.
 */
export function toResourceDiscovery(discoveredResource: DiscoveredResource): ResourceDiscovery {
	const { url, sourceId, isFromCustomSource, isFromPersonalSources, packageRelease } = discoveredResource
	return {
		url,
		sourceId,
		...(isFromCustomSource ? { isFromCustomSource } : {}),
		...(isFromPersonalSources ? { isFromPersonalSources } : {}),
		...(packageRelease ? { packageRelease } : {}),
	}
}

// Preserve the search window and the single, spread-out retry across an activity boundary.
export type XSourceRetry = { sourceId: string; handle: string; startTime: string; retryAt: number }

// what the Scan gives an ingester beside the Source. the Scan owner's LiteLLM key bills an ingester's model calls, and
// the stop signal aborts when the user stops the Scan
export type IngestContext = {
	deferXRetries?: boolean
	xRetry?: XSourceRetry
	litellmApiKey?: string
	scanId?: string
	stopSignal?: AbortSignal
}

// the ingester for one source kind. it takes a Source and the Scan's ingest context.
// it returns the Resources it fetched plus the cost it incurred
export type SourceIngester = (source: Source, ingestContext?: IngestContext) => Promise<IngestResult>

// ingesters return Resources and the cost spent or 0 for fetches that don't use an API key
export type IngestResult = { resources: IngestedResource[]; costDollars: number; fallbackMode?: string }

/** Keeps a failed paid Source's known spend in the Scan report. */
export class PaidSourceError extends Error {
	constructor(
		message: string,
		readonly costDollars: number,
	) {
		super(message)
	}
}
