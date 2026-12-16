// one Dashboard's nightly snapshots: every selection's series and the summary, at the public level and, if it differs,
// the full level, written with a content hash so an unchanged snapshot keeps its AI summary and share image

import {
	DASHBOARD_WINDOW_DAYS,
	type DashboardAccessLevel,
	type DashboardSelection,
	type DashboardSeries,
	type DashboardSubject,
	type DashboardSummary,
	dashboardPlayFormats,
	viewItemKinds,
} from "@carlnotes/contracts/dashboards"

import { db } from "@carlnotes/db"
import { mergeUniqueViewerCounters } from "@carlnotes/db/dailyCountBuffer"
import {
	lockDashboardSnapshots,
	pickDashboardSnapshotRow,
	readDashboardSnapshotGeneration,
	shouldWriteDashboardAiSummaries,
	toDashboardSnapshotFilter,
	toStoredDashboardAiSummaries,
} from "@carlnotes/db/dashboardSnapshotRows"
import { dashboardSnapshots } from "@carlnotes/db/schema/dashboards"
import { toDashboardAiSummaryLines } from "@carlnotes/pipeline/dashboardAiSummary"
import { inArray } from "drizzle-orm"
import { type DashboardDailyCountRow, loadDailyCountPages } from "./dashboardDailyCountRows"
import { type CountedItem, toCountedItems } from "./dashboardItemCounts"
import { toDashboardSeries, toRangeFirstDay } from "./dashboardSeries"
import { loadDashboardSummaries } from "./dashboardSummaries"

// one snapshot to write: its selection, its access level, and its body
type BuiltSnapshot = {
	selection: DashboardSelection
	accessLevel: DashboardAccessLevel
	body: unknown
	contentHash?: string
	aiSummaryReuseHashes?: ReturnType<typeof toDashboardAiSummaryReuseHashes>
}

/**
 * Builds and writes one Dashboard's snapshots for the window ending on the last completed day, deletes any snapshot
 * it no longer builds, and returns the access levels that need a fresh AI summary. A build whose
 * snapshots were deleted while it loaded writes nothing and returns none.
 */
export async function buildDashboardSnapshots(
	subject: DashboardSubject,
	lastDay: string,
): Promise<DashboardAccessLevel[]> {
	// the snapshot generation before the daily counts load, and the window
	const snapshotGeneration = await readDashboardSnapshotGeneration(subject)
	const firstDay = toRangeFirstDay(lastDay, DASHBOARD_WINDOW_DAYS)
	const loadOptions = { subject, firstDay, lastDay }
	const isDailyPlayCount = subject.dashboardKind === "podcastDashboard"

	// Summarize each view page before releasing the raw daily rows. Keep separate unions for public and private items.
	const builtSnapshots: BuiltSnapshot[] = []
	const playItems: Record<(typeof dashboardPlayFormats)[number], CountedItem[]> = { both: [], audio: [], video: [] }
	const uniqueViewerCounters = new Map<boolean, Uint8Array>()
	if (isDailyPlayCount) {
		await countDashboardPlays(loadOptions, playItems)
		// Build the charts from the same counts used for the summary.
		for (const selection of dashboardPlayFormats) {
			builtSnapshots.push(...toSeriesSnapshots({ selection, countedItems: playItems[selection], lastDay }))
		}
	} else {
		// count items for each selection
		for (const selection of viewItemKinds) {
			const countedItems = await countDashboardViews(selection, loadOptions, uniqueViewerCounters)
			builtSnapshots.push(...toSeriesSnapshots({ selection, countedItems, lastDay }))
		}
	}
	// require the summaries for this dashboard
	const summaries = await loadDashboardSummaries(subject, playItems.both, uniqueViewerCounters)
	if (!summaries) {
		throw new Error(`the ${subject.dashboardKind} ${subject.subjectId} viewer count failed`)
	}
	// include ranked titles and places even when the summary counts match
	const toSummarySnapshot = (accessLevel: DashboardAccessLevel): BuiltSnapshot => {
		// hash the facts visible at this access level
		const summary = summaries[accessLevel]
		const facts = toDashboardAiSummaryCharts(summary, builtSnapshots, accessLevel)
		return {
			selection: "summary" as const,
			accessLevel,
			body: summary,
			contentHash: toDashboardContentHash([summary, facts]),
			aiSummaryReuseHashes: toDashboardAiSummaryReuseHashes(facts),
		}
	}
	// build both summary snapshots
	const publicSummary = toSummarySnapshot("public")
	const fullSummary = toSummarySnapshot("full")
	builtSnapshots.push(publicSummary)
	// include the full version when its content differs
	if (publicSummary.contentHash !== fullSummary.contentHash) {
		builtSnapshots.push(fullSummary)
	}
	return writeDashboardSnapshots({ subject, lastDay, builtSnapshots, snapshotGeneration })
}

/** Returns the visible facts for each selection at the requested access level. */
export function toDashboardAiSummaryCharts(
	summary: DashboardSummary,
	rows: { selection: string; accessLevel: DashboardAccessLevel; body: unknown }[],
	accessLevel: DashboardAccessLevel,
): ReturnType<typeof toDashboardAiSummaryLines>[] {
	// use the same selection order for hashing and writing
	const selections = summary.dashboardKind === "podcastDashboard" ? dashboardPlayFormats : viewItemKinds
	return selections.map((selection) => {
		const row = pickDashboardSnapshotRow(rows, selection, accessLevel)
		return toDashboardAiSummaryLines({ summary, selection, series: (row?.body as DashboardSeries | undefined) ?? null })
	})
}

// one selection's counted items and the last completed day
type ToSeriesSnapshotsOptions = { selection: DashboardSelection; countedItems: CountedItem[]; lastDay: string }

// one selection's series for the public items and, if any item is private, for every item
function toSeriesSnapshots({ selection, countedItems, lastDay }: ToSeriesSnapshotsOptions): BuiltSnapshot[] {
	// the series of the items shown at one level
	const toSeries = (shownItems: CountedItem[]): ReturnType<typeof toDashboardSeries> =>
		toDashboardSeries({
			itemCounts: shownItems.map(({ itemCounts }) => itemCounts),
			isFindingSelection: selection === "finding",
			lastCompletedDay: lastDay,
		})

	// the public items, and every item if any is private
	const publicBody = toSeries(countedItems.filter(({ isPublic }) => isPublic))
	const fullBody = countedItems.every(({ isPublic }) => isPublic) ? publicBody : toSeries(countedItems)
	return toLevelSnapshots({ selection, publicBody, fullBody })
}

// a selection and its public and full bodies
type ToLevelSnapshotsOptions = { selection: DashboardSelection; publicBody: unknown; fullBody: unknown }

// the public snapshot, and the full snapshot if its body differs from the public one
function toLevelSnapshots({ selection, publicBody, fullBody }: ToLevelSnapshotsOptions): BuiltSnapshot[] {
	const publicSnapshot: BuiltSnapshot = { selection, accessLevel: "public", body: publicBody }
	if (JSON.stringify(fullBody) === JSON.stringify(publicBody)) {
		return [publicSnapshot]
	}
	return [publicSnapshot, { selection, accessLevel: "full", body: fullBody }]
}

// the subject, the last completed day, the snapshots to write, and the snapshot generation the daily counts loaded in
type WriteDashboardSnapshotsOptions = {
	subject: DashboardSubject
	lastDay: string
	builtSnapshots: BuiltSnapshot[]
	snapshotGeneration: number
}

// write the changed snapshots in one transaction, move the unchanged ones to the last day, delete the subject's
// snapshots that are no longer built, and return the access levels whose summary hash changed
async function writeDashboardSnapshots({
	subject,
	lastDay,
	builtSnapshots,
	snapshotGeneration,
}: WriteDashboardSnapshotsOptions): Promise<DashboardAccessLevel[]> {
	return db.transaction(async (transaction) => {
		// serialize with deletes and other builds, even before a Dashboard has its first snapshot
		await lockDashboardSnapshots(transaction, subject)
		const currentGeneration = await readDashboardSnapshotGeneration(subject, transaction)
		if (currentGeneration !== snapshotGeneration) {
			return []
		}

		// reject an old rebuild before it can move snapshots back to a day that has already rolled over
		const savedSnapshots = await transaction
			.select({
				id: dashboardSnapshots.id,
				selection: dashboardSnapshots.selection,
				accessLevel: dashboardSnapshots.accessLevel,
				contentHash: dashboardSnapshots.contentHash,
				day: dashboardSnapshots.day,
				aiSummary: dashboardSnapshots.aiSummary,
			})
			.from(dashboardSnapshots)
			.where(toDashboardSnapshotFilter(subject))
			.for("update")
		if (savedSnapshots.some(({ day }) => day > lastDay)) {
			return []
		}

		// sort the built snapshots against the saved ones
		const { changedSnapshots, movedSnapshotIds, staleSnapshotIds, summaryLevelsToRefresh } = toSnapshotChanges({
			builtSnapshots,
			savedSnapshots,
			lastDay,
		})

		// write each changed snapshot over the saved one. an unchanged snapshot keeps its body, AI summary, and share image
		for (const { selection, accessLevel, body, contentHash, aiSummary } of changedSnapshots) {
			await transaction
				.insert(dashboardSnapshots)
				.values({ ...subject, selection, accessLevel, day: lastDay, body, contentHash })
				.onConflictDoUpdate({
					target: [
						dashboardSnapshots.dashboardKind,
						dashboardSnapshots.subjectId,
						dashboardSnapshots.selection,
						dashboardSnapshots.accessLevel,
					],
					set: { day: lastDay, body, contentHash, ...(selection === "summary" ? { aiSummary } : {}) },
				})
		}

		// move the unchanged snapshots to the last day
		if (movedSnapshotIds.length > 0) {
			await transaction
				.update(dashboardSnapshots)
				.set({ day: lastDay })
				.where(inArray(dashboardSnapshots.id, movedSnapshotIds))
		}

		// delete what is no longer built, such as a full snapshot if every item is public
		if (staleSnapshotIds.length > 0) {
			await transaction.delete(dashboardSnapshots).where(inArray(dashboardSnapshots.id, staleSnapshotIds))
		}

		return summaryLevelsToRefresh
	})
}

/** Reuse an AI summary only while every fact the writer could quote still matches. */
export function toDashboardAiSummaryReuseHashes(
	charts: ReturnType<typeof toDashboardAiSummaryCharts>,
): Record<string, string> {
	return Object.fromEntries(charts.map((chart) => [chart.selection, toDashboardContentHash(chart)]))
}

/** Returns a stable hash of the serialized snapshot or AI summary inputs. */
export function toDashboardContentHash(value: unknown): string {
	return new Bun.CryptoHasher("sha256").update(JSON.stringify(value)).digest("hex")
}

// a saved snapshot and whether it already has an AI summary
type SavedSnapshot = Pick<
	typeof dashboardSnapshots.$inferSelect,
	"id" | "selection" | "accessLevel" | "contentHash" | "day" | "aiSummary"
>

// the built snapshots, the subject's saved snapshots, and the last completed day
type ToSnapshotChangesOptions = { builtSnapshots: BuiltSnapshot[]; savedSnapshots: SavedSnapshot[]; lastDay: string }

// the snapshot writes, day moves and deletes, plus the summary levels that need an AI summary
type SnapshotChanges = {
	changedSnapshots: (BuiltSnapshot & { contentHash: string; aiSummary: string | null })[]
	movedSnapshotIds: string[]
	staleSnapshotIds: string[]
	summaryLevelsToRefresh: DashboardAccessLevel[]
}

// sort the built snapshots by whether their hash matches the saved snapshot of the same selection and access level
function toSnapshotChanges({ builtSnapshots, savedSnapshots, lastDay }: ToSnapshotChangesOptions): SnapshotChanges {
	const savedSnapshotByKey = new Map(
		savedSnapshots.map((savedSnapshot) => [toSnapshotKey(savedSnapshot), savedSnapshot]),
	)
	const snapshotChanges: SnapshotChanges = {
		changedSnapshots: [],
		movedSnapshotIds: [],
		staleSnapshotIds: [],
		summaryLevelsToRefresh: [],
	}
	for (const builtSnapshot of builtSnapshots) {
		// the built snapshot's hash, and the saved snapshot of its selection and access level
		const contentHash = builtSnapshot.contentHash ?? toDashboardContentHash(builtSnapshot.body)
		const snapshotKey = toSnapshotKey(builtSnapshot)
		const savedSnapshot = savedSnapshotByKey.get(snapshotKey)
		savedSnapshotByKey.delete(snapshotKey)

		// a changed snapshot is written, and an unchanged one moves to the last day if it counts an earlier one
		const hasSameContent = savedSnapshot?.contentHash === contentHash
		if (!hasSameContent) {
			// check only the saved AI summary at the same access level
			const aiSummary = builtSnapshot.aiSummaryReuseHashes
				? toStoredDashboardAiSummaries(savedSnapshot?.aiSummary, builtSnapshot.aiSummaryReuseHashes)
				: null
			snapshotChanges.changedSnapshots.push({ ...builtSnapshot, contentHash, aiSummary })
		} else if (savedSnapshot.day !== lastDay) {
			snapshotChanges.movedSnapshotIds.push(savedSnapshot.id)
		}

		// the daily window and same-day changes can each call for a new AI summary
		if (
			builtSnapshot.selection === "summary" &&
			(!hasSameContent || shouldWriteDashboardAiSummaries(savedSnapshot.aiSummary) || savedSnapshot.day < lastDay)
		) {
			snapshotChanges.summaryLevelsToRefresh.push(builtSnapshot.accessLevel)
		}
	}

	// every saved snapshot left is no longer built
	snapshotChanges.staleSnapshotIds = [...savedSnapshotByKey.values()].map(({ id }) => id)
	return snapshotChanges
}

// a snapshot's selection and access level as one key
function toSnapshotKey({ selection, accessLevel }: { selection: string; accessLevel: string }): string {
	return `${selection}:${accessLevel}`
}

async function countDashboardViews(
	selection: (typeof viewItemKinds)[number],
	loadOptions: { subject: DashboardSubject; firstDay: string; lastDay: string },
	uniqueViewerCounters: Map<boolean, Uint8Array>,
): Promise<CountedItem[]> {
	// collect counts for this subject
	const { subject } = loadOptions
	const countedItems: CountedItem[] = []
	for await (const dailyCountRows of loadDailyCountPages(selection, loadOptions)) {
		// convert each group of daily counts
		const items = await toCountedItems({ dailyCountRows, isDailyPlayCount: false })
		if (!items) {
			throw new Error(`the ${subject.dashboardKind} ${subject.subjectId} sketch count failed`)
		}
		// accumulate items and their unique viewer counters
		countedItems.push(...items)
		await addUniqueViewerCounters(uniqueViewerCounters, dailyCountRows)
	}
	return countedItems
}

async function addUniqueViewerCounters(
	uniqueViewerCounters: Map<boolean, Uint8Array>,
	dailyCountRows: DashboardDailyCountRow[],
): Promise<void> {
	for (const [isPublic, rows] of Map.groupBy(dailyCountRows, (row) => row.isPublic)) {
		// combine page counters with any prior counter
		const pageViewerCounters = rows.flatMap((row) => (row.sketch ? [row.sketch] : []))
		const prior = uniqueViewerCounters.get(isPublic)
		if (prior) {
			pageViewerCounters.push(prior)
		}
		// store the merged counter for this audience
		const merged = await mergeUniqueViewerCounters(pageViewerCounters)
		if (merged) {
			uniqueViewerCounters.set(isPublic, merged)
		}
	}
}

async function countDashboardPlays(
	loadOptions: { subject: DashboardSubject; firstDay: string; lastDay: string },
	playItems: Record<(typeof dashboardPlayFormats)[number], CountedItem[]>,
): Promise<void> {
	// Fold all three selections while the page is resident. A page contains only complete items.
	for await (const page of loadDailyCountPages("both", loadOptions)) {
		for (const selection of dashboardPlayFormats) {
			// select the relevant rows and count their plays
			const dailyCountRows = selection === "both" ? page : page.filter((row) => row.format === selection)
			const countedItems = await toCountedItems({ dailyCountRows, isDailyPlayCount: true })
			if (!countedItems) {
				throw new Error("Could not count Dashboard plays")
			}
			// append the results to this selection
			playItems[selection].push(...countedItems)
		}
	}
}
