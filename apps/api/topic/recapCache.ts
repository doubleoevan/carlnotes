import { DAY_MS, toUtcDay } from "@carlnotes/contracts/time"
import type { NewsEvent } from "@carlnotes/contracts/topicUpdates"
import type { UpdatesFinding } from "@carlnotes/contracts/updates"
import { cacheJson, readRedisJson, saveRedisJson, saveRedisJsonIfAbsent } from "@carlnotes/db/redis"
import { reportError } from "@carlnotes/server/monitoring"

// reserve the empty string for denials. Older servers accept it and the writer rejects empty output.
export const RECAP_BUDGET_DENIED = ""
const RETRY_AFTER_MS = 60_000
const PREVIOUS_RECAP_TTL_MS = 31 * DAY_MS

export type RecapFinding = Pick<UpdatesFinding, "findingId" | "topicId" | "topicName" | "title">
type RecapSource = RecapFinding | Pick<NewsEvent, "id" | "topicId" | "topicName" | "title">
type SavedRecap = {
	text: string
	writtenAt: number
	sourceDigest: string
	findingIds?: string[]
	cursor?: string
}
type RecapCacheOptions = {
	key: string
	historyKey?: string
	currentSources?: RecapSource[]
	load: () => Promise<{ text: string | null; sources: RecapSource[]; cursor?: string } | null>
	readSources?: (savedRecap: Pick<SavedRecap, "cursor" | "findingIds">) => Promise<RecapSource[] | undefined>
}

/**
 * Shares fresh text and short misses. Checks older text on every budget denial, including cache hits.
 */
export async function loadCachedRecap({
	key,
	historyKey,
	currentSources,
	load,
	readSources,
}: RecapCacheOptions): Promise<string | null> {
	const recap = await cacheJson<string | null>({
		key,
		ttlMs: DAY_MS,
		isStorable: (value) => Boolean(value),
		load: async () => {
			// never let a failed writer replace a successful one in another replica.
			const recapWrite = await load()
			if (!recapWrite?.text) {
				const missMarker = recapWrite?.text ?? null
				await saveRedisJsonIfAbsent({ key, value: missMarker, ttlMs: RETRY_AFTER_MS })
				return missMarker
			}

			// save a digest in place of the original Topic names and titles.
			if (historyKey) {
				const { text, sources, cursor } = recapWrite
				const savedRecap: SavedRecap = {
					text,
					writtenAt: Date.now(),
					sourceDigest: toSourceDigest(sources),
					...(cursor
						? { cursor }
						: { findingIds: sources.flatMap((source) => ("findingId" in source ? [source.findingId] : [])) }),
				}
				await saveRedisJson({ key: historyKey, value: savedRecap, ttlMs: PREVIOUS_RECAP_TTL_MS })
			}
			return recapWrite.text
		},
	})
	// return today's result unless the budget blocked it.
	if (recap !== RECAP_BUDGET_DENIED) {
		return recap
	}
	if (!historyKey || !readSources) {
		return null
	}

	try {
		// check the original date independently of the Redis lifetime.
		const savedRecap = await readRedisJson<SavedRecap>(historyKey)
		if (!savedRecap?.text || !Number.isFinite(savedRecap.writtenAt)) {
			return null
		}
		const recapAgeMs = Date.now() - savedRecap.writtenAt
		if (recapAgeMs < 0 || recapAgeMs >= PREVIOUS_RECAP_TTL_MS) {
			return null
		}
		// reuse the authorized page when it still contains exactly the original subjects.
		if (!currentSources?.length || toSourceDigest(currentSources) !== savedRecap.sourceDigest) {
			const sources = await readSources(savedRecap)
			if (!sources?.length || toSourceDigest(sources) !== savedRecap.sourceDigest) {
				return null
			}
		}
		return `AI recap from ${toUtcDay(new Date(savedRecap.writtenAt))} · ${savedRecap.text}`
	} catch (error) {
		// leave the news readable if the access check fails.
		reportError(error, "updates")
		return null
	}
}

// compare the same set even if the database returns the original Findings in a different order.
function toSourceDigest(sources: RecapSource[]): string {
	const sourceRows = sources.map((source) =>
		JSON.stringify(["id" in source ? source.id : source.findingId, source.topicId, source.topicName, source.title]),
	)
	return new Bun.CryptoHasher("sha256").update(JSON.stringify(sourceRows.sort())).digest("hex")
}
