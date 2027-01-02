export { refreshRestoredInspectionTopics } from "@carlnotes/pipeline/restoredInspectionTopics"

import { toChunks } from "@carlnotes/contracts/arrays"
// the nightly Dashboard build's activities: list the Dashboards with daily count rows in the window, build a batch of
// their snapshots and purge their edge cache tags, write Carl's AI summaries, draw the share images, and delete daily
// count rows past the retention
import {
	DAILY_COUNT_RETENTION_DAYS,
	DASHBOARD_WINDOW_DAYS,
	type DashboardAccessLevel,
	type DashboardSeries,
	type DashboardSubject,
	type DashboardSummary,
	dashboardPlayFormats,
	toDefaultDashboardSelection,
	viewItemKinds,
} from "@carlnotes/contracts/dashboards"
import { db } from "@carlnotes/db"
import { toDashboardReadFilter, toStoredDashboardAiSummaries } from "@carlnotes/db/dashboardSnapshotRows"
import { dailyPlayCounts, dailyViewCounts } from "@carlnotes/db/schema/dailyCounts"
import { dashboardSnapshots } from "@carlnotes/db/schema/dashboards"
import {
	clearPendingObjectDeletion,
	recordPendingObjectDeletionBeforeUpload,
	recordPendingObjectDeletions,
	toDashboardShareImageKey,
	toStoredObjectKeys,
	uploadAttachment,
} from "@carlnotes/db/store"
import { clearVisitorDashboardPages } from "@carlnotes/db/visitorPageCaches"
import {
	type DashboardAiSummaryInput,
	takeDashboardAiSummaryAllowance,
	writeDashboardAiSummaries,
} from "@carlnotes/pipeline/dashboardAiSummary"
import { toDashboardShareImagePng } from "@carlnotes/pipeline/dashboardShareImage"
import { purgeEdgeCacheTagsAndWait, toDashboardCacheTag } from "@carlnotes/server/edgePurge"
import { reportError } from "@carlnotes/server/monitoring"
import { and, eq, lt, or, type SQL } from "drizzle-orm"
import { toRangeFirstDay } from "../dashboards/dashboardSeries"
import {
	buildDashboardSnapshots,
	toDashboardAiSummaryCharts,
	toDashboardAiSummaryReuseHashes,
} from "../dashboards/dashboardSnapshots"
import { listDashboardSubjectPage } from "../dashboards/dashboardSubjects"
// one Dashboard with an AI summary to write at an access level
export type ChangedDashboardSummary = DashboardSubject & { accessLevel: DashboardAccessLevel }

// identify the snapshot whose data was read before starting an AI summary or image
type DashboardSnapshotVersion = Pick<typeof dashboardSnapshots.$inferSelect, "id" | "contentHash">

// the last completed day, and the last Dashboard of the page before, absent for the first page
type ListDashboardSubjectPageActivityInput = { lastDay: string; afterSubject?: DashboardSubject }

/**
 * Lists one page of the Dashboards with a daily count row in the window ending on the last completed day.
 */
export function listDashboardSubjectPageActivity({
	lastDay,
	afterSubject,
}: ListDashboardSubjectPageActivityInput): ReturnType<typeof listDashboardSubjectPage> {
	return listDashboardSubjectPage({ firstDay: toRangeFirstDay(lastDay, DASHBOARD_WINDOW_DAYS), afterSubject })
}

/**
 * Lists every Dashboard with a daily count row in the window, for a nightly build that started before the listing was
 * paged.
 */
export async function listDashboardSubjectsActivity(lastDay: string): Promise<DashboardSubject[]> {
	const allSubjects: DashboardSubject[] = []
	let afterSubject: DashboardSubject | undefined
	do {
		// one page, then the page after it
		const { subjects, nextAfterSubject } = await listDashboardSubjectPageActivity({ lastDay, afterSubject })
		allSubjects.push(...subjects)
		afterSubject = nextAfterSubject
	} while (afterSubject)
	return allSubjects
}

// a batch of Dashboards and the last completed day
type BuildDashboardSnapshotsActivityInput = { subjects: DashboardSubject[]; lastDay: string }

/**
 * Builds a batch of Dashboards' snapshots, purges their edge cache tags, and returns the summaries to refresh. A
 * Dashboard whose build fails is reported and skipped. A batch where every build fails throws an error.
 */
export async function buildDashboardSnapshotsActivity({
	subjects,
	lastDay,
}: BuildDashboardSnapshotsActivityInput): Promise<ChangedDashboardSummary[]> {
	// build each Dashboard in turn, and keep going past a failed one
	const changedSummaries: ChangedDashboardSummary[] = []
	const buildErrors: unknown[] = []
	for (const subject of subjects) {
		try {
			const changedLevels = await buildDashboardSnapshots(subject, lastDay)
			changedSummaries.push(...changedLevels.map((accessLevel) => ({ ...subject, accessLevel })))
		} catch (error) {
			// report the failure and keep its error
			reportError(error, "dashboard", subject)
			buildErrors.push(error)
		}
	}

	// throw the first error if every build failed
	if (buildErrors.length > 0 && buildErrors.length === subjects.length) {
		throw buildErrors[0]
	}

	// purge the batch's edge cache tags, then return the changed summaries
	await purgeDashboardCacheTags(subjects)
	return changedSummaries
}

// a batch of changed summaries and the last completed day
type WriteDashboardAiSummariesActivityInput = { changedSummaries: ChangedDashboardSummary[]; lastDay: string }

/**
 * Writes the AI summaries for each eligible summary within the daily allowances and returns the number of summaries saved.
 */
async function writeDashboardAiSummariesActivity({
	changedSummaries,
	lastDay,
}: WriteDashboardAiSummariesActivityInput): Promise<number> {
	let writtenCount = 0
	let isSharedBudgetUnavailable = false
	const writtenPublicSummaries: DashboardSubject[] = []
	// Load at most ten summaries at once and stop before another read if the shared budget ran out.
	batches: for (const batch of toChunks(changedSummaries, 10)) {
		const batchRows = await loadSummarySnapshots(batch, lastDay).catch(() => null)

		// Keep allowance checks and model calls sequential, even for summaries sharing a snapshot.
		for (const changedSummary of batch) {
			try {
				// Retry a failed batch one subject at a time under the same error boundary as its writer.
				const rows = batchRows ?? (await loadSummarySnapshots([changedSummary], lastDay))
				const savedCount = await writeSummarySnapshots(changedSummary, rows, lastDay, async () => {
					const allowance = await takeDashboardAiSummaryAllowance(changedSummary)
					isSharedBudgetUnavailable = allowance === "sharedBudgetUnavailable"
					return typeof allowance === "function" ? allowance : null
				})
				// Purge only the public snapshots that still matched their version.
				writtenCount += savedCount
				if (savedCount > 0 && changedSummary.accessLevel === "public") {
					writtenPublicSummaries.push(changedSummary)
				}
			} catch (error) {
				// report the failed AI summary
				reportError(error, "dashboard", changedSummary)
			}
			if (isSharedBudgetUnavailable) {
				break batches
			}
		}
	}

	// the edge can cache a read between the snapshot build and the AI summary write
	await purgeDashboardCacheTags(writtenPublicSummaries)
	return writtenCount
}

// Write only if the summary still belongs to this day and version.
async function writeSummarySnapshots(
	subject: ChangedDashboardSummary,
	rows: SummarySnapshot[],
	lastDay: string,
	takeAllowance: Parameters<typeof writeDashboardAiSummaries>[1],
): Promise<number> {
	const input = toDashboardAiSummaryInput(subject, rows)
	if (!input) {
		return 0
	}
	// Leave the snapshot untouched if no selection passed validation.
	const generated = await writeDashboardAiSummaries(input, takeAllowance)
	if (!Object.keys(generated).length) {
		return 0
	}

	// Keep notes for unchanged charts and replace only the selections just generated.
	const hashes = toDashboardAiSummaryReuseHashes(input.charts)
	const aiSummary = toStoredDashboardAiSummaries(input.storedAiSummary, hashes, generated)
	// Guard the write with both the version and the day.
	const saved = await db
		.update(dashboardSnapshots)
		.set({ aiSummary })
		.where(and(toDashboardSnapshotVersionFilter(input.snapshotVersion), eq(dashboardSnapshots.day, lastDay)))
		.returning({ id: dashboardSnapshots.id })
	return saved.length
}

/**
 * Draws the share image of each Dashboard whose public summary changed, from the public bars of its page's default
 * selection, and saves its key on the summary. The old image's key is recorded for deletion. A failed image is
 * reported, and the summary keeps its last one.
 */
export async function drawDashboardShareImagesActivity(changedSummaries: ChangedDashboardSummary[]): Promise<void> {
	// Share one public snapshot read while keeping each draw and upload in order.
	const publicSummaries = changedSummaries.filter(({ accessLevel }) => accessLevel === "public")
	for (const batch of toChunks(publicSummaries, 50)) {
		const rows = await loadImageSnapshots(batch).catch((error: unknown) => {
			for (const subject of batch) {
				reportError(error, "dashboard", subject)
			}
			return null
		})
		// Continue with the next page after reporting every affected subject.
		if (!rows) {
			continue
		}

		// Separate people and teams even when their IDs coincide.
		const rowsBySubject = Map.groupBy(rows, toDashboardCacheTag)
		for (const subject of batch) {
			try {
				// Keep a failed draw local to this subject.
				await drawDashboardShareImage(subject, rowsBySubject.get(toDashboardCacheTag(subject)) ?? [])
			} catch (error) {
				reportError(error, "dashboard", subject)
			}
		}
	}
}

/**
 * Deletes the daily view and play count rows older than the retention, counted back from the last completed day.
 */
export async function deleteExpiredDailyCountsActivity(lastDay: string): Promise<void> {
	const firstKeptDay = toRangeFirstDay(lastDay, DAILY_COUNT_RETENTION_DAYS)
	await db.delete(dailyViewCounts).where(lt(dailyViewCounts.day, firstKeptDay))
	await db.delete(dailyPlayCounts).where(lt(dailyPlayCounts.day, firstKeptDay))
}

// clear the Dashboards' page copies, then purge their public snapshots from the edge
async function purgeDashboardCacheTags(subjects: DashboardSubject[]): Promise<void> {
	await clearVisitorDashboardPages(...subjects)
	await purgeEdgeCacheTagsAndWait(...subjects.map(toDashboardCacheTag))
}

type ImageSnapshot = Pick<
	typeof dashboardSnapshots.$inferSelect,
	"id" | "selection" | "body" | "contentHash" | "imageKey" | "dashboardKind" | "subjectId"
>

// Read only the public summary and the Dashboard's default bars for each requested subject.
async function loadImageSnapshots(batch: DashboardSubject[]): Promise<ImageSnapshot[]> {
	const filters = batch.map((subject) =>
		toDashboardReadFilter(subject, ["summary", toDefaultDashboardSelection(subject.dashboardKind)], "public"),
	)
	return db
		.select({
			id: dashboardSnapshots.id,
			selection: dashboardSnapshots.selection,
			body: dashboardSnapshots.body,
			contentHash: dashboardSnapshots.contentHash,
			imageKey: dashboardSnapshots.imageKey,
			dashboardKind: dashboardSnapshots.dashboardKind,
			subjectId: dashboardSnapshots.subjectId,
		})
		.from(dashboardSnapshots)
		.where(or(...filters))
}

// Draw one public share image and attach it to the version that supplied its bars.
async function drawDashboardShareImage(subject: DashboardSubject, publicSnapshotRows: ImageSnapshot[]): Promise<void> {
	const { dashboardKind } = subject
	const summaryRow = publicSnapshotRows.find(({ selection }) => selection === "summary")
	const seriesRow = publicSnapshotRows.find(({ selection }) => selection !== "summary")
	if (!summaryRow) {
		return
	}

	// include the snapshot id so an upload from before an access change cannot overwrite its replacement's image
	const bars = (seriesRow?.body as DashboardSeries | undefined)?.bars ?? []
	const imageVersion = `${summaryRow.id}-${summaryRow.contentHash}`
	const imageKey = bars.length > 0 ? toDashboardShareImageKey(subject, imageVersion) : null
	if (imageKey === summaryRow.imageKey) {
		return
	}

	// upload the png, recorded first so an upload whose row never saves is deleted after the grace period
	const imagePng = await toDashboardShareImagePng({ dashboardKind, bars })
	if (imageKey && imagePng) {
		await recordPendingObjectDeletionBeforeUpload(imageKey)
		await uploadAttachment(imageKey, imagePng, "image/png")
	}

	// attach only to the snapshot that supplied the image and let a stale upload expire
	await db.transaction(async (transaction) => {
		const updatedSnapshots = await transaction
			.update(dashboardSnapshots)
			.set({ imageKey })
			.where(toDashboardSnapshotVersionFilter(summaryRow))
			.returning({ id: dashboardSnapshots.id })

		// no snapshot of the version that supplied the image is left, so the upload stays unattached
		if (updatedSnapshots.length === 0) {
			return
		}

		// retain the attached image and queue the previous one for deletion
		if (imageKey) {
			await clearPendingObjectDeletion(imageKey, transaction)
		}
		await recordPendingObjectDeletions({
			handle: transaction,
			objectKeys: toStoredObjectKeys([{ objectKey: summaryRow.imageKey }]),
		})
	})
}

type SummarySnapshot = Pick<
	typeof dashboardSnapshots.$inferSelect,
	"id" | "contentHash" | "selection" | "accessLevel" | "body" | "dashboardKind" | "subjectId"
> & { storedAiSummary: string | null }

// Combine only the predicates of subjects in this batch for the requested day.
async function loadSummarySnapshots(batch: ChangedDashboardSummary[], lastDay: string): Promise<SummarySnapshot[]> {
	const filters = batch.map((subject) => {
		const selections = subject.dashboardKind === "podcastDashboard" ? dashboardPlayFormats : viewItemKinds
		return toDashboardReadFilter(subject, ["summary", ...selections], subject.accessLevel)
	})
	return db
		.select({
			id: dashboardSnapshots.id,
			contentHash: dashboardSnapshots.contentHash,
			selection: dashboardSnapshots.selection,
			accessLevel: dashboardSnapshots.accessLevel,
			body: dashboardSnapshots.body,
			storedAiSummary: dashboardSnapshots.aiSummary,
			dashboardKind: dashboardSnapshots.dashboardKind,
			subjectId: dashboardSnapshots.subjectId,
		})
		.from(dashboardSnapshots)
		.where(and(or(...filters), eq(dashboardSnapshots.day, lastDay)))
}

function toDashboardAiSummaryInput(
	changedSummary: ChangedDashboardSummary,
	rows: SummarySnapshot[],
): (DashboardAiSummaryInput & { snapshotVersion: DashboardSnapshotVersion; storedAiSummary: string | null }) | null {
	// Limit the input to this Dashboard and level before picking shared public charts.
	const { dashboardKind, subjectId, accessLevel } = changedSummary
	const snapshotRows = rows.filter(
		(row) =>
			row.dashboardKind === dashboardKind &&
			row.subjectId === subjectId &&
			(row.accessLevel === "public" || row.accessLevel === accessLevel),
	)

	// the summary at its access level, or nothing to write about if the build left it out
	const summaryRow = snapshotRows.find(
		(snapshotRow) => snapshotRow.selection === "summary" && snapshotRow.accessLevel === accessLevel,
	)
	if (!summaryRow) {
		return null
	}

	// build the AI summary inputs in the same order as the summary hash
	const summary = summaryRow.body as DashboardSummary
	return {
		snapshotVersion: { id: summaryRow.id, contentHash: summaryRow.contentHash },
		storedAiSummary: summaryRow.storedAiSummary,
		summary,
		charts: toDashboardAiSummaryCharts(summary, snapshotRows, accessLevel),
	}
}

// match the row and its content as read before starting the AI summary or image
function toDashboardSnapshotVersionFilter({ id, contentHash }: DashboardSnapshotVersion): SQL {
	return and(eq(dashboardSnapshots.id, id), eq(dashboardSnapshots.contentHash, contentHash)) as SQL
}

export {
	buildPlatformDashboardActivity,
	writePlatformDashboardAiSummaryActivity as writePlatformDashboardParagraphActivity,
} from "../dashboards/platformDashboard"
// retain the activity names recorded in running Temporal workflows
export { writeDashboardAiSummariesActivity as writeDashboardParagraphsActivity }
