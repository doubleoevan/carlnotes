// Apply the Source changes of one Topic edit in removal then addition order.
import type { AddTopicSourcePayload } from "@carlnotes/contracts/topicPayloads"
import { MAX_TOPIC_SOURCES } from "@carlnotes/contracts/topics"
import { type DbTransaction, db } from "@carlnotes/db"
import { lockPersonalSourcesTopic } from "@carlnotes/db/personalSourcesLocks"
import { sources } from "@carlnotes/db/schema/topics"
import { clearVisitorTopicCaches } from "@carlnotes/db/topicFeedCaches"
import { assertFetchedSourceCapacity } from "@carlnotes/db/topicSourceCapacity"
import { trackEvent } from "@carlnotes/server/analytics"
import { and, eq, inArray, isNull, or } from "drizzle-orm"
import {
	type NewTopicSource,
	startPendingSourceScreens,
	toNewSourceRow,
	toPodcastNames,
	toResolvedTopicSource,
	type YoutubeSourceRejection,
} from "../topic/saveHelpers"
import type { TopicEditSaveBinding } from "./topicEditSaves"
import {
	type AddTopicSourceResult,
	addTopicSource,
	isSameTopicSource,
	loadSourceScanCosts,
	type RemoveTopicSourceResult,
	removeTopicSource,
	toNewTopicSource,
	toTopicSourceCostDelta,
	toTopicSourceLabel,
} from "./topicSourceTools"
import { loadEditableTopic, toToolAnalyticsProperties } from "./topicTools"

type SourceEdit =
	| { toolName: "removeSource"; input: { sourceId: string } }
	| { toolName: "addSource"; input: AddTopicSourcePayload }
type SourceResult =
	| { toolName: "removeSource"; input: { sourceId: string }; result: RemoveTopicSourceResult }
	| { toolName: "addSource"; input: AddTopicSourcePayload; result: AddTopicSourceResult }
// Track a prepared input separately from a stored Source.
type Candidate = NewTopicSource | YoutubeSourceRejection | { status: "invalid" }
type SourceRow = Pick<typeof sources.$inferSelect, "id" | "kind" | "config" | "status">
type AddedSource = SourceRow & { topicId: string }
type SourceChanges = {
	current: Map<string, SourceRow>
	protectedIds: Set<string>
	removed: SourceRow[]
	added: AddedSource[]
}

// Load fetched Sources once under the lock. Also distinguish foreign or protected IDs from rows already gone.
async function readSources(transaction: DbTransaction, topicId: string, removeIds: string[]): Promise<SourceChanges> {
	const fetched = and(eq(sources.topicId, topicId), isNull(sources.personalSourcesIdentity))
	const rows = await transaction
		.select({
			id: sources.id,
			kind: sources.kind,
			config: sources.config,
			status: sources.status,
			topicId: sources.topicId,
			isFetched: isNull(sources.personalSourcesIdentity),
		})
		.from(sources)
		.where(or(fetched, inArray(sources.id, removeIds)))

	// Keep other Topics and private receiving Sources out of capacity and duplicate checks.
	const current = new Map<string, SourceRow>()
	const protectedIds = new Set<string>()
	// Treat a foreign ID as missing and an absent ID as already removed.
	for (const row of rows) {
		if (row.topicId === topicId && row.isFetched) {
			current.set(row.id, row)
		} else {
			protectedIds.add(row.id)
		}
	}
	// Start the batch with no pending writes.
	return { current, protectedIds, removed: [], added: [] }
}

function removeSource(changes: SourceChanges, id: string): RemoveTopicSourceResult {
	// Keep receiving Sources and web search. A repeated removal remains a successful no-op.
	const source = changes.current.get(id)
	if (changes.protectedIds.has(id) || source?.kind === "ai_agent" || source?.kind === "email") {
		return { status: "missing" }
	}
	if (!source) {
		return { status: "saved", topicSourceLabel: null }
	}
	// Web search and the final fetched Source must remain.
	if (source.kind === "search") {
		return { status: "webSearch" }
	}
	if (changes.current.size <= 1) {
		return { status: "lastSource" }
	}

	// Apply the removal to the state seen by the next edit.
	changes.current.delete(id)
	changes.removed.push(source)
	return { status: "saved", topicSourceLabel: toTopicSourceLabel(source.kind, source.config) }
}

type SourcePreparation = {
	topicId: string
	podcastNames: Map<string, string>
	recentScanCostDollars: number[]
	frequency: Parameters<typeof toTopicSourceCostDelta>[0]["frequency"]
}

function addSource(changes: SourceChanges, source: Candidate, preparation: SourcePreparation): AddTopicSourceResult {
	if ("status" in source) {
		return source
	}
	// Include earlier additions when checking duplicates and the cap.
	const current = [...changes.current.values()]
	const existing = current.find((row) => isSameTopicSource(row, source))
	if (existing) {
		return { status: "present", topicSourceLabel: toTopicSourceLabel(existing.kind, existing.config) }
	}
	if (current.length >= MAX_TOPIC_SOURCES) {
		return { status: "limit", limit: MAX_TOPIC_SOURCES }
	}

	// Price the addition using only Sources ready before this step.
	const { topicId, podcastNames, recentScanCostDollars, frequency } = preparation
	const row = toNewSourceRow(topicId, source, podcastNames)
	const added = { ...row, id: crypto.randomUUID(), config: row.config ?? {}, status: row.status ?? "pending" }
	changes.current.set(added.id, added)
	changes.added.push(added)
	const readyTopicSourceCount = current.filter((row) => row.status === "ready").length
	return {
		status: "saved",
		topicSourceId: added.id,
		topicSourceLabel: toTopicSourceLabel(added.kind, added.config),
		topicSourceCostDelta: toTopicSourceCostDelta({
			recentScanCostDollars,
			frequency,
			readyTopicSourceCount,
			sourceKind: added.kind,
		}),
	}
}

async function prepareSource({ sourceOption, value }: AddTopicSourcePayload): Promise<Candidate> {
	const source = toNewTopicSource(sourceOption, value)
	return source ? toResolvedTopicSource(source) : { status: "invalid" }
}

async function writeSourceChanges(transaction: DbTransaction, topicId: string, changes: SourceChanges) {
	// Free capacity before asserting the whole insertion fits.
	if (changes.removed.length) {
		await transaction.delete(sources).where(
			and(
				eq(sources.topicId, topicId),
				inArray(
					sources.id,
					changes.removed.map((row) => row.id),
				),
			),
		)
	}
	if (changes.added.length) {
		await assertFetchedSourceCapacity(transaction, topicId, changes.added.length)
		await transaction.insert(sources).values(changes.added)
	}
}

/** Keep a result per tool while sharing authorization, row reads, writes and cache clears. */
export async function saveTopicSourceEdits(
	binding: TopicEditSaveBinding,
	edits: SourceEdit[],
): Promise<SourceResult[]> {
	const { userId, topicId, origin, analyticsProperties } = binding
	const [only] = edits
	if (!only) {
		return []
	}
	// Keep the individual tool as the only path for a single Source.
	if (edits.length === 1) {
		const options = { userId, topicId, origin, analyticsProperties }
		return [
			only.toolName === "addSource"
				? { ...only, result: await addTopicSource({ ...options, ...only.input }) }
				: { ...only, result: await removeTopicSource({ ...options, ...only.input }) },
		]
	}

	// Run the gate before resolving any external references.
	const access = await loadEditableTopic(userId, topicId, ["sources"])
	if (access.status !== "ok") {
		return edits.map((edit) => ({ ...edit, result: access }))
	}
	// Prepare external references before locking the Topic.
	const removals = edits.filter((edit) => edit.toolName === "removeSource")
	const additions = edits.filter((edit) => edit.toolName === "addSource")
	const candidates = await Promise.all(additions.map((edit) => prepareSource(edit.input)))
	const podcastNames = await toPodcastNames(candidates.flatMap((source) => ("status" in source ? [] : [source])))
	const recentScanCostDollars = additions.length ? await loadSourceScanCosts(topicId) : []

	// Recheck the current Source set after any competing edit has committed.
	const { changes, results } = await db.transaction(async (transaction) => {
		await lockPersonalSourcesTopic(transaction, topicId)
		const changes = await readSources(
			transaction,
			topicId,
			removals.map((edit) => edit.input.sourceId),
		)
		// Resolve duplicates against the evolving list before writing it once.
		const preparation = { topicId, frequency: access.topic.frequency, podcastNames, recentScanCostDollars }
		const removed = removals.map((edit) => ({ ...edit, result: removeSource(changes, edit.input.sourceId) }))
		const added = additions.map((edit, index) => ({
			...edit,
			result: addSource(changes, candidates[index] as Candidate, preparation),
		}))
		// Return results only after all writes succeed.
		await writeSourceChanges(transaction, topicId, changes)
		return { changes, results: [...removed, ...added] }
	})

	// Screen once, clear once and report only committed changes.
	if (changes.added.some((source) => source.kind === "url")) {
		startPendingSourceScreens(topicId)
	}
	if (changes.added.length || changes.removed.length) {
		await clearVisitorTopicCaches({ topicId, visibility: access.topic.visibility })
	}
	// Report removals first, matching the original tool order.
	const properties = { ...toToolAnalyticsProperties(origin, analyticsProperties), topicId, origin }
	for (const row of changes.removed) {
		trackEvent("source_removed", access.userId, { ...properties, sourceType: row.kind })
	}
	// Report accepted additions in the order they were saved.
	for (const row of changes.added) {
		trackEvent("source_added", access.userId, { ...properties, sourceType: row.kind })
	}
	return results
}
