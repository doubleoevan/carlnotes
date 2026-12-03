// one Dashboard's nightly snapshots: every selection's series and the summary, at the public level and, if it differs,
// the full level, written with a content hash so an unchanged snapshot keeps its paragraph and share image

import {
	DASHBOARD_WINDOW_DAYS,
	type DashboardAccessLevel,
	type DashboardSelection,
	type DashboardSeries,
	type DashboardSubject,
	toDefaultDashboardSelection,
	viewItemKinds,
} from "@carlnotes/contracts/dashboards"
import { podcastEpisodeFormats } from "@carlnotes/contracts/podcast"
import { db } from "@carlnotes/db"
import {
	lockDashboardSnapshots,
	readDashboardSnapshotGeneration,
	toDashboardSnapshotFilter,
} from "@carlnotes/db/dashboardSnapshotRows"
import { dashboardSnapshots } from "@carlnotes/db/schema/dashboards"
import { toDashboardParagraphLines } from "@carlnotes/pipeline/dashboardParagraph"
import { inArray, sql } from "drizzle-orm"
import { type DashboardDailyCountRow, loadDailyPlayCountRows, loadDailyViewCountRows } from "./dashboardDailyCountRows"
import { type CountedItem, toCountedItems } from "./dashboardItemCounts"
import { toDashboardSeries, toRangeFirstDay } from "./dashboardSeries"
import { loadDashboardSummaries } from "./dashboardSummaries"

// one snapshot to write: its selection, its access level, and its body
type BuiltSnapshot = {
	selection: DashboardSelection
	accessLevel: DashboardAccessLevel
	body: unknown
	contentHash?: string
}

/**
 * Builds and writes one Dashboard's snapshots for the window ending on the last completed day, deletes any snapshot
 * it no longer builds, and returns the access levels that need a fresh paragraph. A build whose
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

	// every selection's rows: the three item kinds' views, or each format's plays and both
	const rowsBySelection = new Map<DashboardSelection, DashboardDailyCountRow[]>()
	if (isDailyPlayCount) {
		const playRows = await loadDailyPlayCountRows("both", loadOptions)
		for (const format of podcastEpisodeFormats) {
			rowsBySelection.set(
				format,
				playRows.filter((playRow) => playRow.format === format),
			)
		}
		rowsBySelection.set("both", playRows)
	} else {
		for (const itemKind of viewItemKinds) {
			rowsBySelection.set(itemKind, await loadDailyViewCountRows(itemKind, loadOptions))
		}
	}

	// each selection's series at both levels
	const builtSnapshots: BuiltSnapshot[] = []
	for (const [selection, dailyCountRows] of rowsBySelection) {
		// count the items, failing the build if Redis fails
		const countedItems = await toCountedItems({ dailyCountRows, isDailyPlayCount })
		if (!countedItems) {
			throw new Error(`the ${subject.dashboardKind} ${subject.subjectId} sketch count failed`)
		}
		builtSnapshots.push(...toSeriesSnapshots({ selection, countedItems, lastDay }))
	}

	// the summary counts every selection's rows once: every view kind, or the plays of both formats
	const summaryRows = isDailyPlayCount ? (rowsBySelection.get("both") ?? []) : [...rowsBySelection.values()].flat()
	const summaries = await loadDashboardSummaries(subject, summaryRows)
	if (!summaries) {
		throw new Error(`the ${subject.dashboardKind} ${subject.subjectId} viewer count failed`)
	}
	// A changed title or place invalidates the paragraph even if the summary counts still match.
	const defaultSeries = builtSnapshots.filter(
		({ selection }) => selection === toDefaultDashboardSelection(subject.dashboardKind),
	)
	const toSummarySnapshot = (accessLevel: DashboardAccessLevel) => {
		const series =
			defaultSeries.find((row) => row.accessLevel === accessLevel) ??
			defaultSeries.find((row) => row.accessLevel === "public")
		const summary = summaries[accessLevel]
		const facts = toDashboardParagraphLines({ summary, series: (series?.body as DashboardSeries | undefined) ?? null })
		return {
			selection: "summary" as const,
			accessLevel,
			body: summary,
			contentHash: toDashboardContentHash([summary, facts]),
		}
	}
	const publicSummary = toSummarySnapshot("public")
	const fullSummary = toSummarySnapshot("full")
	builtSnapshots.push(publicSummary)
	if (publicSummary.contentHash !== fullSummary.contentHash) {
		builtSnapshots.push(fullSummary)
	}
	return writeDashboardSnapshots({ subject, lastDay, builtSnapshots, snapshotGeneration })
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
				hasParagraph: sql<boolean>`${dashboardSnapshots.paragraph} is not null`,
			})
			.from(dashboardSnapshots)
			.where(toDashboardSnapshotFilter(subject))
		if (savedSnapshots.some(({ day }) => day > lastDay)) {
			return []
		}

		// sort the built snapshots against the saved ones
		const { changedSnapshots, movedSnapshotIds, staleSnapshotIds, summaryLevelsToRefresh } = toSnapshotChanges({
			builtSnapshots,
			savedSnapshots,
			lastDay,
		})

		// write each changed snapshot over the saved one. an unchanged snapshot keeps its body, paragraph, and share image
		for (const { selection, accessLevel, body, contentHash } of changedSnapshots) {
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
					set: { day: lastDay, body, contentHash, ...(selection === "summary" ? { paragraph: null } : {}) },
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

export function toDashboardContentHash(value: unknown): string {
	return new Bun.CryptoHasher("sha256").update(JSON.stringify(value)).digest("hex")
}

// a saved snapshot and whether it already has a paragraph
type SavedSnapshot = Pick<
	typeof dashboardSnapshots.$inferSelect,
	"id" | "selection" | "accessLevel" | "contentHash" | "day"
> & {
	hasParagraph: boolean
}

// the built snapshots, the subject's saved snapshots, and the last completed day
type ToSnapshotChangesOptions = { builtSnapshots: BuiltSnapshot[]; savedSnapshots: SavedSnapshot[]; lastDay: string }

// the snapshot writes, day moves and deletes, plus the summary levels that need a paragraph
type SnapshotChanges = {
	changedSnapshots: (BuiltSnapshot & { contentHash: string })[]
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
			snapshotChanges.changedSnapshots.push({ ...builtSnapshot, contentHash })
		} else if (savedSnapshot.day !== lastDay) {
			snapshotChanges.movedSnapshotIds.push(savedSnapshot.id)
		}

		// the daily window and same-day changes can each call for a new paragraph
		if (
			builtSnapshot.selection === "summary" &&
			(!hasSameContent || !savedSnapshot.hasParagraph || savedSnapshot.day < lastDay)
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
